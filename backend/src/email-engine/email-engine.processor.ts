import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import {
  QUEUE_EMAIL_ENGINE,
  EmailEngineQueuePayload,
} from './email-engine.queue';
import { EmailEngineService } from './email-engine.service';

const EMAIL_ENGINE_WORKER_CONCURRENCY = Math.max(
  1,
  Math.min(8, Number(process.env.EMAIL_ENGINE_WORKER_CONCURRENCY ?? 2) || 2),
);

@Processor(QUEUE_EMAIL_ENGINE, {
  concurrency: EMAIL_ENGINE_WORKER_CONCURRENCY,
})
export class EmailEngineProcessor extends WorkerHost {
  private readonly logger = new Logger(EmailEngineProcessor.name);

  constructor(private readonly emailEngineService: EmailEngineService) {
    super();
  }

  async process(
    job: Job<EmailEngineQueuePayload, unknown, string>,
  ): Promise<void> {
    await this.emailEngineService.executeQueuedJob(job.data.emailJobId);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, err: Error): void {
    this.logger.error(`Email engine job ${job?.id} failed: ${err.message}`);
  }
}
