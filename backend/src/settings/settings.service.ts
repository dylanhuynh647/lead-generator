import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { PlatformSettings } from '../entities/platform-settings.entity';

const SETTINGS_ROW_ID = 1;

@Injectable()
export class SettingsService implements OnModuleInit {
  constructor(
    @InjectRepository(PlatformSettings)
    private readonly repo: Repository<PlatformSettings>,
  ) {}

  async onModuleInit(): Promise<void> {
    const existing = await this.repo.findOne({
      where: { id: SETTINGS_ROW_ID },
    });
    if (!existing) {
      await this.repo.save(
        this.repo.create({
          id: SETTINGS_ROW_ID,
          directoryTosAcceptedAt: null,
          dataRetentionMonths: 12,
          crawlAllowlistDomains: [],
        }),
      );
    }
  }

  async get(): Promise<PlatformSettings> {
    const row = await this.repo.findOneOrFail({
      where: { id: SETTINGS_ROW_ID },
    });
    return row;
  }

  async acknowledgeDirectoryTos(): Promise<PlatformSettings> {
    let row = await this.repo.findOne({ where: { id: SETTINGS_ROW_ID } });
    if (!row) {
      row = this.repo.create({
        id: SETTINGS_ROW_ID,
        dataRetentionMonths: 12,
        crawlAllowlistDomains: [],
      });
    }
    row.directoryTosAcceptedAt = new Date();
    return this.repo.save(row);
  }

  async setCrawlAllowlist(domains: string[]): Promise<PlatformSettings> {
    let row = await this.repo.findOne({ where: { id: SETTINGS_ROW_ID } });
    if (!row) {
      row = this.repo.create({
        id: SETTINGS_ROW_ID,
        dataRetentionMonths: 12,
        directoryTosAcceptedAt: null,
        crawlAllowlistDomains: [],
      });
    }

    const normalized = Array.from(
      new Set(
        domains
          .map((d) => d.trim().toLowerCase())
          .filter((d) => d.length > 0)
          .map((d) =>
            d
              .replace(/^https?:\/\//, '')
              .replace(/^www\./, '')
              .replace(/\/$/, ''),
          ),
      ),
    );

    row.crawlAllowlistDomains = normalized;
    return this.repo.save(row);
  }
}
