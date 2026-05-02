import { createHash } from 'crypto';
import { promises as fs } from 'fs';
import { basename, dirname, extname, join, relative, resolve } from 'path';
import { AddressObject, simpleParser } from 'mailparser';
import { Injectable } from '@nestjs/common';
import {
  AdapterFetchInput,
  AdapterMapInput,
  EmailSourceAdapter,
  RawEmailMessage,
} from './source-adapter.interface';
import { EmailMapRecord } from '../email-engine.types';
import { EmailSourceType } from '../../entities/enums';

@Injectable()
export class EmlDirectoryAdapter implements EmailSourceAdapter {
  readonly type = EmailSourceType.EML_DIRECTORY;

  async map(input: AdapterMapInput): Promise<EmailMapRecord[]> {
    const rootPath = this.resolvePath(input.source.connection.path);
    const files = await this.listEmlFiles(rootPath);

    const out: EmailMapRecord[] = [];
    for (const filePath of files) {
      const stat = await fs.stat(filePath);
      const raw = await fs.readFile(filePath, 'utf8');
      const parsed = await simpleParser(raw, {
        skipHtmlToText: true,
        skipTextToHtml: true,
      });
      const messageId =
        this.normalizeMessageId(parsed.messageId) ??
        this.syntheticMessageId(filePath, stat.mtimeMs);
      const threadId = this.computeThreadId(
        parsed.subject ?? '',
        parsed.references ?? [],
        parsed.inReplyTo ?? null,
      );
      const sender =
        parsed.from?.value?.[0]?.address ?? 'unknown@unknown.local';
      const recipients = [
        ...this.toAddressList(parsed.to),
        ...this.toAddressList(parsed.cc),
        ...this.toAddressList(parsed.bcc),
      ];
      const depth = Array.isArray(parsed.references)
        ? parsed.references.length
        : 0;
      const timestamp = parsed.date ?? stat.mtime;
      const priority = this.priorityScore(
        timestamp,
        depth,
        parsed.subject ?? '',
      );

      out.push({
        message_id: messageId,
        thread_id: threadId,
        source_account: String(input.source.id),
        source_type: EmailSourceType.EML_DIRECTORY,
        folder_path: this.folderPath(rootPath, filePath),
        timestamp: timestamp.toISOString(),
        sender,
        recipients,
        subject: parsed.subject ?? basename(filePath),
        size: stat.size,
        provider_message_key: filePath,
        thread_depth: depth,
        priority_score: priority,
      });
    }

    return out;
  }

  async fetchRawMessage(input: AdapterFetchInput): Promise<RawEmailMessage> {
    const filePath = String(input.providerMessageKey);
    const stat = await fs.stat(filePath);
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = await simpleParser(raw, {
      skipHtmlToText: true,
      skipTextToHtml: true,
    });

    const messageId =
      this.normalizeMessageId(parsed.messageId) ??
      this.syntheticMessageId(filePath, stat.mtimeMs);
    const threadId = this.computeThreadId(
      parsed.subject ?? '',
      parsed.references ?? [],
      parsed.inReplyTo ?? null,
    );
    const sourceRoot = this.resolvePath(input.source.connection.path);

    return {
      sourceAccount: String(input.source.id),
      sourceType: EmailSourceType.EML_DIRECTORY,
      folderPath: this.folderPath(sourceRoot, filePath),
      providerMessageKey: filePath,
      messageId,
      threadId,
      raw,
      receivedAt: parsed.date ?? stat.mtime,
      sentAt: parsed.date ?? null,
    };
  }

  private resolvePath(raw: unknown): string {
    const p = String(raw ?? '').trim();
    if (!p) {
      throw new Error('EML directory source requires connection.path');
    }
    return resolve(p);
  }

  private async listEmlFiles(rootPath: string): Promise<string[]> {
    const stat = await fs.stat(rootPath).catch(() => null);
    if (!stat || !stat.isDirectory()) {
      throw new Error(`EML directory not found: ${rootPath}`);
    }

    const out: string[] = [];
    const queue = [rootPath];
    while (queue.length > 0) {
      const current = queue.shift() as string;
      const entries = await fs.readdir(current, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = join(current, entry.name);
        if (entry.isDirectory()) {
          queue.push(fullPath);
          continue;
        }
        if (entry.isFile() && extname(entry.name).toLowerCase() === '.eml') {
          out.push(fullPath);
        }
      }
    }

    return out;
  }

  private folderPath(rootPath: string, filePath: string): string {
    const rel = relative(rootPath, dirname(filePath));
    return rel.length > 0 ? rel.replace(/\\/g, '/') : 'INBOX';
  }

  private syntheticMessageId(filePath: string, mtimeMs: number): string {
    const digest = createHash('sha1')
      .update(`${filePath}:${mtimeMs}`)
      .digest('hex');
    return `<eml-${digest}@local>`;
  }

  private normalizeMessageId(raw: unknown): string | null {
    const value = String(raw ?? '').trim();
    if (!value) return null;
    if (value.startsWith('<') && value.endsWith('>')) return value;
    return `<${value}>`;
  }

  private computeThreadId(
    subject: string,
    references: unknown,
    inReplyTo: unknown,
  ): string {
    const normalizedSubject = subject
      .toLowerCase()
      .replace(/^(re|fwd?):\s*/gi, '')
      .trim();

    const refs = Array.isArray(references)
      ? references.map((v) => String(v))
      : [];
    const base = refs[0] || String(inReplyTo ?? '') || normalizedSubject;
    const digest = createHash('sha1').update(base).digest('hex');
    return `thread_${digest}`;
  }

  private toAddressList(
    raw: AddressObject | AddressObject[] | undefined,
  ): string[] {
    if (!raw) return [];
    const groups = Array.isArray(raw) ? raw : [raw];
    const out: string[] = [];
    for (const group of groups) {
      for (const entry of group.value) {
        if (entry.address) {
          out.push(entry.address);
        }
      }
    }
    return out;
  }

  private priorityScore(
    timestamp: Date,
    depth: number,
    subject: string,
  ): number {
    const recencyBoost = Math.max(
      0,
      Math.floor((Date.now() - timestamp.getTime()) / -3_600_000),
    );
    const importanceBoost =
      /urgent|meeting|pricing|proposal|intro|follow up/i.test(subject) ? 20 : 0;
    return recencyBoost + Math.min(depth, 10) * 3 + importanceBoost;
  }
}
