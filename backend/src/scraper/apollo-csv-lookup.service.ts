import { createReadStream } from 'fs';
import { promises as fs } from 'fs';
import * as path from 'path';
import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { parse } from 'csv-parse';
import { Repository } from 'typeorm';
import { ApolloCompany } from '../entities/apollo-company.entity';
import { clampInt } from './rate-limiter.util';

export type ApolloLookupResult = {
  id: string;
  companyName: string;
  domain: string | null;
  website: string | null;
  employeeCount?: number;
  industry?: string;
  location?: string;
  sourceFile: string;
};

export type ApolloCsvIngestSummary = {
  processedFiles: number;
  importedRows: number;
  skippedRows: number;
  failedFiles: string[];
};

export type ApolloCsvUpload = {
  originalname: string;
  mimetype?: string;
  size: number;
  buffer: Buffer;
};

@Injectable()
export class ApolloCsvLookupService implements OnModuleInit {
  private readonly logger = new Logger(ApolloCsvLookupService.name);
  private readonly inboxDir: string;
  private readonly processedDir: string;
  private readonly failedDir: string;
  private readonly syncIntervalMs: number;
  private readonly defaultLookupLimit: number;
  private readonly insertBatchSize: number;

  private lastSyncAt = 0;
  private inFlightSync: Promise<ApolloCsvIngestSummary> | null = null;

  constructor(
    private readonly config: ConfigService,
    @InjectRepository(ApolloCompany)
    private readonly apolloRepo: Repository<ApolloCompany>,
  ) {
    const baseDir =
      (
        this.config.get<string>('APOLLO_CSV_BASE_DIR') ??
        path.join(process.cwd(), 'data', 'apollo_csv')
      ).trim() || path.join(process.cwd(), 'data', 'apollo_csv');

    this.inboxDir = path.resolve(baseDir, 'inbox');
    this.processedDir = path.resolve(baseDir, 'processed');
    this.failedDir = path.resolve(baseDir, 'failed');
    this.syncIntervalMs = clampInt(
      this.config.get('APOLLO_CSV_SYNC_INTERVAL_MS'),
      30_000,
      3_000,
      900_000,
    );
    this.defaultLookupLimit = clampInt(
      this.config.get('APOLLO_LOOKUP_MAX_RESULTS'),
      10,
      1,
      200,
    );
    this.insertBatchSize = clampInt(
      this.config.get('APOLLO_CSV_IMPORT_BATCH_SIZE'),
      500,
      50,
      2_000,
    );
  }

  async onModuleInit(): Promise<void> {
    await this.ensureFolders();
    await this.syncCsvFolder(true);
  }

  getInboxDir(): string {
    return this.inboxDir;
  }

  async lookup(query: string, limit?: number): Promise<ApolloLookupResult[]> {
    const normalizedQuery = normalizeText(query);
    if (!normalizedQuery) return [];

    await this.syncCsvFolder(false);

    const cappedLimit = Math.max(
      1,
      Math.min(200, limit ?? this.defaultLookupLimit),
    );
    const qb = this.apolloRepo.createQueryBuilder('apollo').take(cappedLimit);

    const asDomain = normalizeDomain(query);
    if (asDomain) {
      qb.where('LOWER(apollo.domain) = :domain', { domain: asDomain }).orWhere(
        'LOWER(apollo.website) LIKE :domainLike',
        {
          domainLike: `%://${asDomain}/%`,
        },
      );
    } else {
      qb.where('apollo.normalizedName ILIKE :phrase', {
        phrase: `%${normalizedQuery}%`,
      });

      const terms = normalizedQuery
        .split(' ')
        .filter((term) => term.length >= 3)
        .slice(0, 4);
      for (const [idx, term] of terms.entries()) {
        qb.orWhere(`apollo.normalizedName ILIKE :nameTerm${idx}`, {
          [`nameTerm${idx}`]: `%${term}%`,
        })
          .orWhere(`apollo.industry ILIKE :industryTerm${idx}`, {
            [`industryTerm${idx}`]: `%${term}%`,
          })
          .orWhere(`apollo.location ILIKE :locationTerm${idx}`, {
            [`locationTerm${idx}`]: `%${term}%`,
          });
      }
    }

    qb.orderBy('apollo.updatedAt', 'DESC');
    const rows = await qb.getMany();

    const dedup = new Set<string>();
    const out: ApolloLookupResult[] = [];
    for (const row of rows) {
      const key = `${row.domain ?? ''}|${normalizeText(row.companyName)}`;
      if (dedup.has(key)) continue;
      dedup.add(key);
      out.push({
        id: row.id,
        companyName: row.companyName,
        domain: row.domain,
        website: this.resolveWebsite(row.website, row.domain),
        employeeCount: Number.isFinite(row.employeeCount)
          ? Number(row.employeeCount)
          : undefined,
        industry: row.industry ?? undefined,
        location: row.location ?? undefined,
        sourceFile: row.sourceFile,
      });
      if (out.length >= cappedLimit) break;
    }

    return out;
  }

  async ingestUploadedFile(
    file: ApolloCsvUpload | undefined,
  ): Promise<ApolloCsvIngestSummary & { fileName: string }> {
    if (!file) {
      throw new BadRequestException('Upload a CSV file.');
    }

    const originalName = sanitizeCsvFileName(file.originalname);
    if (!originalName.toLowerCase().endsWith('.csv')) {
      throw new BadRequestException('Apollo upload must be a .csv file.');
    }

    if (!file.buffer?.length) {
      throw new BadRequestException('Uploaded CSV is empty.');
    }

    await this.ensureFolders();
    const fileName = await this.resolveInboxFileName(originalName);
    await fs.writeFile(path.join(this.inboxDir, fileName), file.buffer, {
      flag: 'wx',
    });

    const summary = await this.syncCsvFolder(true);
    return { ...summary, fileName };
  }

  async syncCsvFolder(force: boolean): Promise<ApolloCsvIngestSummary> {
    if (!force && Date.now() - this.lastSyncAt < this.syncIntervalMs) {
      return {
        processedFiles: 0,
        importedRows: 0,
        skippedRows: 0,
        failedFiles: [],
      };
    }

    if (this.inFlightSync) {
      if (!force) return this.inFlightSync;
      await this.inFlightSync;
    }

    this.inFlightSync = this.ingestPendingFiles()
      .then((summary) => {
        this.lastSyncAt = Date.now();
        return summary;
      })
      .finally(() => {
        this.inFlightSync = null;
      });

    return this.inFlightSync;
  }

  private async ingestPendingFiles(): Promise<ApolloCsvIngestSummary> {
    await this.ensureFolders();

    const entries = await fs.readdir(this.inboxDir, { withFileTypes: true });
    const csvFiles = entries
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name)
      .filter((name) => name.toLowerCase().endsWith('.csv'));

    const summary: ApolloCsvIngestSummary = {
      processedFiles: 0,
      importedRows: 0,
      skippedRows: 0,
      failedFiles: [],
    };

    for (const fileName of csvFiles) {
      const fullPath = path.join(this.inboxDir, fileName);
      try {
        const counts = await this.ingestSingleFile(fullPath, fileName);
        summary.processedFiles += 1;
        summary.importedRows += counts.importedRows;
        summary.skippedRows += counts.skippedRows;
        await this.moveFile(fullPath, this.processedDir, fileName);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.logger.warn(
          `Apollo CSV ingest failed for ${fileName}: ${message}`,
        );
        summary.failedFiles.push(fileName);
        await this.moveFile(fullPath, this.failedDir, fileName).catch(
          () => undefined,
        );
      }
    }

    if (summary.processedFiles > 0 || summary.failedFiles.length > 0) {
      this.logger.log(
        `Apollo CSV sync complete: files=${summary.processedFiles}, importedRows=${summary.importedRows}, skippedRows=${summary.skippedRows}, failed=${summary.failedFiles.length}`,
      );
    }

    return summary;
  }

  private async ingestSingleFile(
    fullPath: string,
    fileName: string,
  ): Promise<{ importedRows: number; skippedRows: number }> {
    const parser = createReadStream(fullPath).pipe(
      parse({
        bom: true,
        columns: true,
        skip_empty_lines: true,
        trim: true,
        relax_column_count: true,
      }),
    );

    const batch: Array<Partial<ApolloCompany>> = [];
    let importedRows = 0;
    let skippedRows = 0;
    let rowNumber = 1;

    for await (const row of parser as AsyncIterable<Record<string, unknown>>) {
      const normalized = this.normalizeCsvRow(row, fileName, rowNumber);
      rowNumber += 1;
      if (!normalized) {
        skippedRows += 1;
        continue;
      }

      batch.push(normalized);
      if (batch.length >= this.insertBatchSize) {
        importedRows += await this.upsertBatch(batch);
        batch.length = 0;
      }
    }

    if (batch.length > 0) {
      importedRows += await this.upsertBatch(batch);
    }

    return { importedRows, skippedRows };
  }

  private async upsertBatch(
    batch: Array<Partial<ApolloCompany>>,
  ): Promise<number> {
    if (!batch.length) return 0;

    await this.apolloRepo
      .createQueryBuilder()
      .insert()
      .into(ApolloCompany)
      .values(batch)
      .orUpdate(
        [
          'companyName',
          'normalizedName',
          'domain',
          'website',
          'industry',
          'location',
          'employeeCount',
          'raw',
        ],
        ['sourceFile', 'rowNumber'],
      )
      .execute();

    return batch.length;
  }

  private normalizeCsvRow(
    sourceRow: Record<string, unknown>,
    sourceFile: string,
    rowNumber: number,
  ): Partial<ApolloCompany> | null {
    const row = this.toNormalizedRecord(sourceRow);

    const companyName = pickFirst(row, [
      'company_name',
      'company',
      'name',
      'organization_name',
      'organization',
      'account_name',
    ]);
    if (!companyName) return null;

    const websiteValue = pickFirst(row, [
      'website',
      'website_url',
      'company_website',
      'url',
      'homepage',
    ]);
    const domainValue =
      pickFirst(row, [
        'domain',
        'company_domain',
        'website_domain',
        'apollo_domain',
      ]) ?? websiteValue;
    const domain = normalizeDomain(domainValue);
    const website = this.resolveWebsite(websiteValue, domain);

    const industry =
      pickFirst(row, [
        'industry',
        'industries',
        'primary_industry',
        'category',
      ]) ?? null;
    const location =
      pickFirst(row, [
        'location',
        'headquarters',
        'city_state_country',
        'hq_location',
      ]) ??
      this.composeLocation(row) ??
      null;

    const employeeCount = parseEmployeeCount(
      pickFirst(row, [
        'employee_count',
        'employees',
        'num_employees',
        'employee_size',
      ]) ?? null,
    );

    return {
      sourceFile,
      rowNumber,
      companyName,
      normalizedName: normalizeText(companyName),
      domain,
      website,
      industry,
      location,
      employeeCount,
      raw: row,
    };
  }

  private toNormalizedRecord(
    sourceRow: Record<string, unknown>,
  ): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(sourceRow)) {
      const normalizedKey = normalizeHeader(key);
      if (!normalizedKey) continue;
      out[normalizedKey] = String(value ?? '').trim();
    }
    return out;
  }

  private composeLocation(row: Record<string, string>): string | null {
    const parts = [
      pickFirst(row, ['city']),
      pickFirst(row, ['state', 'province', 'region']),
      pickFirst(row, ['country']),
    ].filter((part): part is string => !!part);
    if (!parts.length) return null;
    return parts.join(', ');
  }

  private resolveWebsite(
    rawWebsite: string | null,
    domain: string | null,
  ): string | null {
    const cleaned = (rawWebsite ?? '').trim();
    if (cleaned) {
      try {
        if (/^https?:\/\//i.test(cleaned)) {
          return new URL(cleaned).href;
        }
        const normalizedDomain = normalizeDomain(cleaned);
        if (normalizedDomain) return `https://${normalizedDomain}/`;
      } catch {
        // Keep searching for fallback values.
      }
    }

    if (domain) {
      return `https://${domain}/`;
    }

    return null;
  }

  private async ensureFolders(): Promise<void> {
    await fs.mkdir(this.inboxDir, { recursive: true });
    await fs.mkdir(this.processedDir, { recursive: true });
    await fs.mkdir(this.failedDir, { recursive: true });
  }

  private async moveFile(
    sourcePath: string,
    targetDir: string,
    originalName: string,
  ): Promise<void> {
    const ext = path.extname(originalName);
    const base = path.basename(originalName, ext);
    const stamp = new Date().toISOString().replace(/[.:]/g, '-');
    const targetPath = path.join(targetDir, `${base}-${stamp}${ext}`);
    await fs.rename(sourcePath, targetPath);
  }

  private async resolveInboxFileName(originalName: string): Promise<string> {
    const ext = path.extname(originalName);
    const base = path.basename(originalName, ext);
    const stamp = new Date().toISOString().replace(/[.:]/g, '-');
    let candidate = `${base}-${stamp}${ext}`;
    let counter = 1;

    while (true) {
      try {
        await fs.access(path.join(this.inboxDir, candidate));
      } catch {
        return candidate;
      }
      candidate = `${base}-${stamp}-${counter}${ext}`;
      counter += 1;
    }
  }
}

function normalizeHeader(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function normalizeText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function normalizeDomain(value: string | null | undefined): string | null {
  if (!value) return null;
  const raw = String(value).trim().toLowerCase();
  if (!raw) return null;

  try {
    const withProtocol = raw.includes('://') ? raw : `https://${raw}`;
    const host = new URL(withProtocol).hostname
      .toLowerCase()
      .replace(/^www\./, '');
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host)) return null;
    return host;
  } catch {
    return null;
  }
}

function pickFirst(
  record: Record<string, string>,
  keys: string[],
): string | null {
  for (const key of keys) {
    const value = record[key];
    if (!value) continue;
    const cleaned = value.trim();
    if (cleaned) return cleaned;
  }
  return null;
}

function parseEmployeeCount(value: string | null): number | null {
  if (!value) return null;
  const digits = value.replace(/[^0-9]/g, ' ').trim();
  if (!digits) return null;

  const numbers = digits
    .split(/\s+/)
    .map((part) => Number(part))
    .filter((num) => Number.isFinite(num) && num > 0);
  if (!numbers.length) return null;

  return Math.max(...numbers);
}

function sanitizeCsvFileName(value: string): string {
  const ext = path.extname(value).toLowerCase();
  const base =
    path
      .basename(value, ext)
      .replace(/[^a-z0-9._-]+/gi, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 120) || 'apollo-upload';
  return `${base}${ext || '.csv'}`;
}
