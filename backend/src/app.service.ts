import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AiService } from './ai/ai.service';

@Injectable()
export class AppService {
  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly ai: AiService,
  ) {}

  health() {
    return { status: 'ok' };
  }

  processHealth() {
    return {
      status: 'ok',
      timestamp: new Date().toISOString(),
      ai: this.ai.getRuntimeHealth(),
    };
  }

  async clearDatabase(): Promise<{ cleared: boolean }> {
    await this.dataSource.query(`
      TRUNCATE TABLE
        leads,
        scrape_jobs,
        product_profiles,
        suppression_list,
        compliance_decisions
      RESTART IDENTITY CASCADE
    `);

    return { cleared: true };
  }
}
