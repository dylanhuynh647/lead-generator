import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { QUEUE_ENRICH, QUEUE_SCRAPE } from './queue.constants';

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
    ),
  ],
  exports: [BullModule],
})
export class RegisteredQueuesModule {}
