import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { QUEUE_ENRICH, QUEUE_SCRAPE } from './queue.constants';
import { QUEUE_EMAIL_ENGINE } from '../email-engine/email-engine.queue';
import { QUEUE_COMPANY_FIT } from '../company-fit/company-fit.queue';

@Module({
  imports: [
    BullModule.registerQueue(
      {
        name: QUEUE_SCRAPE,
        defaultJobOptions: {
          attempts: 3,
          backoff: { type: 'exponential', delay: 10_000 },
          removeOnComplete: 100,
          removeOnFail: 50,
        },
      },
      {
        name: QUEUE_ENRICH,
        defaultJobOptions: {
          attempts: 3,
          backoff: { type: 'exponential', delay: 5000 },
          removeOnComplete: 500,
          removeOnFail: 100,
        },
      },
      {
        name: QUEUE_EMAIL_ENGINE,
        defaultJobOptions: {
          attempts: 5,
          backoff: { type: 'exponential', delay: 2000 },
          removeOnComplete: 500,
          removeOnFail: 200,
        },
      },
      {
        name: QUEUE_COMPANY_FIT,
        defaultJobOptions: {
          attempts: 5,
          backoff: { type: 'exponential', delay: 1000 },
          removeOnComplete: 500,
          removeOnFail: 200,
        },
      },
    ),
  ],
  exports: [BullModule],
})
export class RegisteredQueuesModule {}
