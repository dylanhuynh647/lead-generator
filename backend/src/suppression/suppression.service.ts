import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SuppressionListEntry } from '../entities/suppression-list.entity';
import { SuppressionReason } from '../entities/enums';
import { Lead } from '../entities/lead.entity';
import { AddSuppressionDto } from './dto/add-suppression.dto';

@Injectable()
export class SuppressionService {
  constructor(
    @InjectRepository(SuppressionListEntry)
    private readonly repo: Repository<SuppressionListEntry>,
    @InjectRepository(Lead)
    private readonly leads: Repository<Lead>,
  ) {}

  findAll(): Promise<SuppressionListEntry[]> {
    return this.repo.find({ order: { addedAt: 'DESC' } });
  }

  async add(dto: AddSuppressionDto): Promise<SuppressionListEntry> {
    const normalized = dto.email.trim().toLowerCase();
    const existing = await this.repo.findOne({ where: { email: normalized } });
    if (existing) return existing;
    const row = this.repo.create({ email: normalized, reason: dto.reason });
    return this.repo.save(row);
  }

  addEmail(
    email: string,
    reason: SuppressionReason = SuppressionReason.OPTED_OUT,
  ): Promise<SuppressionListEntry> {
    return this.add({ email, reason });
  }

  async isSuppressed(email: string): Promise<boolean> {
    const normalized = email.trim().toLowerCase();
    const hit = await this.repo.findOne({ where: { email: normalized } });
    return !!hit;
  }

  /** Emails that must be excluded from exports */
  async suppressedEmailSet(): Promise<Set<string>> {
    const rows = await this.repo.find({ select: ['email'] });
    return new Set(rows.map((r) => r.email));
  }

  async filterAllowedEmails(emails: string[]): Promise<string[]> {
    const suppressed = await this.suppressedEmailSet();
    return emails.filter((email) => !suppressed.has(email.trim().toLowerCase()));
  }

  async unsubscribeEmail(email: string): Promise<SuppressionListEntry> {
    const normalized = email.trim().toLowerCase();
    const entry = await this.addEmail(normalized, SuppressionReason.OPTED_OUT);
    const affectedLeads = await this.leads
      .createQueryBuilder('lead')
      .where(':email = ANY(lead.emails)', { email: normalized })
      .getMany();

    for (const lead of affectedLeads) {
      lead.emails = lead.emails.filter(
        (item) => item.trim().toLowerCase() !== normalized,
      );
      await this.leads.save(lead);
    }

    return entry;
  }
}
