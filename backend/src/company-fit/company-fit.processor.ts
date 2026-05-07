import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { CompanyFitQueuePayload, QUEUE_COMPANY_FIT } from './company-fit.queue';
import { CompanyFitService } from './company-fit.service';

const COMPANY_FIT_CONCURRENCY = Math.max(
  1,
  Math.min(8, Number(process.env.COMPANY_FIT_WORKER_CONCURRENCY ?? 2) || 2),
);

@Processor(QUEUE_COMPANY_FIT, {
  concurrency: COMPANY_FIT_CONCURRENCY,
})
export class CompanyFitProcessor extends WorkerHost {
  private readonly logger = new Logger(CompanyFitProcessor.name);

  constructor(private readonly companyFitService: CompanyFitService) {
    super();
  }

  async process(
    job: Job<CompanyFitQueuePayload, unknown, string>,
  ): Promise<void> {
    await this.companyFitService.processQueuePayload(job.data);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, err: Error): void {
    this.logger.error(`Company fit job ${job?.id} failed: ${err.message}`);
  }
}
