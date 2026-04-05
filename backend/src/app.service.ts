import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

@Injectable()
export class AppService {
  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  health() {
    return { status: 'ok' };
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
