import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentRunLog } from '../entities/agent-run-log.entity';
import { ScrapeJob } from '../entities/scrape-job.entity';
import { RegisteredQueuesModule } from '../queues/registered-queues.module';
import { ScrapeJobsController } from './scrape-jobs.controller';
import { ScrapeJobsService } from './scrape-jobs.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([ScrapeJob, AgentRunLog]),
    RegisteredQueuesModule,
  ],
  controllers: [ScrapeJobsController],
  providers: [ScrapeJobsService],
  exports: [ScrapeJobsService],
})
export class ScrapeJobsModule {}
