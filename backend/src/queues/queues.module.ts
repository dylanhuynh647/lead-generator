import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Lead } from '../entities/lead.entity';
import { ProductProfile } from '../entities/product-profile.entity';
import { ScrapeJob } from '../entities/scrape-job.entity';
import { QwenModule } from '../qwen/qwen.module';
import { ScraperModule } from '../scraper/scraper.module';
import { EnrichProcessor } from './processors/enrich.processor';
import { ScrapeProcessor } from './processors/scrape.processor';
import { RegisteredQueuesModule } from './registered-queues.module';

@Module({
  imports: [
    RegisteredQueuesModule,
    TypeOrmModule.forFeature([ScrapeJob, Lead, ProductProfile]),
    QwenModule,
    ScraperModule,
  ],
  providers: [ScrapeProcessor, EnrichProcessor],
})
export class QueuesModule {}
