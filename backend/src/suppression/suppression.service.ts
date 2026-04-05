import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SuppressionListEntry } from '../entities/suppression-list.entity';
import { AddSuppressionDto } from './dto/add-suppression.dto';

@Injectable()
export class SuppressionService {
  constructor(
    @InjectRepository(SuppressionListEntry)
    private readonly repo: Repository<SuppressionListEntry>,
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
}
