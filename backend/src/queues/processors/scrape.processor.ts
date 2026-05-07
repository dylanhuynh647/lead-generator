import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Queue } from 'bullmq';
import { ScrapeJob } from '../../entities/scrape-job.entity';
import { ScrapeJobStatus } from '../../entities/enums';
import { Lead } from '../../entities/lead.entity';
import { ProductProfile } from '../../entities/product-profile.entity';
import { QUEUE_SCRAPE, ScrapeJobPayload } from '../queue.constants';
import { ScrapeRunnerService } from '../../scraper/scrape-runner.service';

const parsePositiveInt = (
  value: string | undefined,
  fallback: number,
): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
};

const SCRAPE_WORKER_CONCURRENCY = Math.max(
  1,
    Math.min(
    4,
    parsePositiveInt(process.env.SCRAPE_WORKER_CONCURRENCY, 3),
  ),
);
const SCRAPE_WORKER_LOCK_DURATION_MS = parsePositiveInt(
  process.env.SCRAPE_WORKER_LOCK_DURATION_MS,
  10 * 60 * 1000,
);
const SCRAPE_WORKER_LOCK_RENEW_MS = Math.min(
  parsePositiveInt(
    process.env.SCRAPE_WORKER_LOCK_RENEW_MS,
    Math.max(30_000, Math.floor(SCRAPE_WORKER_LOCK_DURATION_MS / 2)),
  ),
  Math.max(1_000, Math.floor(SCRAPE_WORKER_LOCK_DURATION_MS / 2)),
);
const SCRAPE_WORKER_STALLED_INTERVAL_MS = parsePositiveInt(
  process.env.SCRAPE_WORKER_STALLED_INTERVAL_MS,
  60_000,
);
const SCRAPE_WORKER_MAX_STALLED_COUNT = Math.max(
  0,
  Math.min(
    5,
    parsePositiveInt(process.env.SCRAPE_WORKER_MAX_STALLED_COUNT, 2),
  ),
);

@Processor(QUEUE_SCRAPE, {
  concurrency: SCRAPE_WORKER_CONCURRENCY,
  lockDuration: SCRAPE_WORKER_LOCK_DURATION_MS,
  lockRenewTime: SCRAPE_WORKER_LOCK_RENEW_MS,
  stalledInterval: SCRAPE_WORKER_STALLED_INTERVAL_MS,
  maxStalledCount: SCRAPE_WORKER_MAX_STALLED_COUNT,
})
export class ScrapeProcessor extends WorkerHost {
  private readonly logger = new Logger(ScrapeProcessor.name);
  private readonly refinementThreshold = 50;
  private readonly maxRefinementJobsPerSource = 24;

  constructor(
    @InjectRepository(ScrapeJob)
    private readonly scrapeJobs: Repository<ScrapeJob>,
    @InjectRepository(Lead)
    private readonly leads: Repository<Lead>,
    @InjectRepository(ProductProfile)
    private readonly profiles: Repository<ProductProfile>,
    @InjectQueue(QUEUE_SCRAPE)
    private readonly scrapeQueue: Queue,
    private readonly scrapeRunner: ScrapeRunnerService,
  ) {
    super();
  }

  private buildRefinedQueries(
    baseQuery: string,
    profile: ProductProfile | null,
  ): string[] {
    const root = baseQuery.trim();
    if (!root) return [];

    const hints = [
      `${root} wholesale buyers`,
      `${root} B2B procurement teams`,
      `${root} distributors and resellers`,
      `${root} bulk purchasing managers`,
    ];

    if (profile?.fitKeywords?.length) {
      const keyword = profile.fitKeywords
        .map((k) => k.trim())
        .find((k) => k.length > 0);
      if (keyword) hints.push(`${root} ${keyword} buyers`);
    }

    if (profile?.targetIndustries?.length) {
      const industry = profile.targetIndustries
        .map((i) => i.trim())
        .find((i) => i.length > 0);
      if (industry) hints.push(`${industry} procurement teams ${root}`);
    }

    const deduped = Array.from(
      new Set(hints.map((q) => q.trim()).filter(Boolean)),
    );
    return deduped.slice(0, 2);
  }

  private async hasHighScoreLead(): Promise<boolean> {
    const existing = await this.leads
      .createQueryBuilder('l')
      .select('l.id', 'id')
      .where('l.score >= :threshold', { threshold: this.refinementThreshold })
      .limit(1)
      .getRawOne();
    return !!existing;
  }

  private async queueRefinementIfNeeded(
    row: ScrapeJob,
    maxScore: number,
  ): Promise<void> {
    if (String(process.env.SCRAPER_AUTO_REFINE_ENABLED ?? 'false') !== 'true') {
      return;
    }
    if (row.sourceType === 'website') return;
    if (maxScore >= this.refinementThreshold) return;
    if (await this.hasHighScoreLead()) return;

    const [profile] = await this.profiles.find({
      order: { updatedAt: 'DESC' },
      take: 1,
    });
    const candidates = this.buildRefinedQueries(row.query, profile);
    if (!candidates.length) return;

    const existingJobs = await this.scrapeJobs.find({
      where: { sourceType: row.sourceType },
      order: { createdAt: 'DESC' },
      take: 200,
    });

    const completedOrRunning = existingJobs.filter(
      (j) =>
        j.status === ScrapeJobStatus.QUEUED ||
        j.status === ScrapeJobStatus.RUNNING ||
        j.status === ScrapeJobStatus.COMPLETED,
    );
    if (completedOrRunning.length >= this.maxRefinementJobsPerSource) {
      this.logger.warn(
        `Skipping refinement for ${row.id}: reached cap (${completedOrRunning.length}) for source ${row.sourceType}`,
      );
      return;
    }

    const existingQueries = new Set(
      existingJobs.map((j) => j.query.trim().toLowerCase()),
    );

    for (const query of candidates) {
      const normalized = query.toLowerCase();
      if (existingQueries.has(normalized)) continue;

      const next = this.scrapeJobs.create({
        sourceType: row.sourceType,
        query,
        status: ScrapeJobStatus.QUEUED,
        leadsFound: 0,
        tier1SuccessCount: 0,
        tier2SuccessCount: 0,
        tier2SkipCount: 0,
      });
      const saved = await this.scrapeJobs.save(next);
      await this.scrapeQueue.add(
        'run-scrape',
        { scrapeJobId: saved.id },
        { jobId: `scrape-${saved.id}` },
      );
      this.logger.log(
        `Queued refinement scrape job ${saved.id} for query: ${query}`,
      );
    }
  }

  async process(job: Job<ScrapeJobPayload, unknown, string>): Promise<void> {
    const { scrapeJobId } = job.data;
    const row = await this.scrapeJobs.findOne({ where: { id: scrapeJobId } });
    if (!row) {
      this.logger.warn(`Scrape job ${scrapeJobId} not found`);
      return;
    }

    if (row.status === ScrapeJobStatus.COMPLETED) {
      this.logger.log(`Scrape job ${scrapeJobId} already completed; skipping`);
      return;
    }

    row.status = ScrapeJobStatus.RUNNING;
    row.startedAt = new Date();
    row.errorLog = null;
    await this.scrapeJobs.save(row);

    try {
      const result = await this.scrapeRunner.execute(row);
      row.leadsFound = result.leadsFound;
      row.tier1SuccessCount = result.tier1SuccessCount;
      row.tier2SuccessCount = result.tier2SuccessCount;
      row.tier2SkipCount = result.tier2SkipCount;
      row.status = ScrapeJobStatus.COMPLETED;
      row.completedAt = new Date();
      await this.scrapeJobs.save(row);
      this.logger.log(
        `Scrape job ${scrapeJobId} completed — leads=${result.leadsFound}, tier1=${result.tier1SuccessCount}, tier2=${result.tier2SuccessCount}, tier2_skips=${result.tier2SkipCount}, maxScore=${result.maxScore}`,
      );
      await this.queueRefinementIfNeeded(row, result.maxScore);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      row.status = ScrapeJobStatus.FAILED;
      row.errorLog = message;
      row.completedAt = new Date();
      await this.scrapeJobs.save(row);
      throw err;
    }
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, err: Error): void {
    this.logger.error(`Job ${job?.id} failed after retries: ${err.message}`);
  }

  @OnWorkerEvent('stalled')
  onStalled(jobId: string): void {
    this.logger.warn(`Scrape job ${jobId} stalled and will be retried`);
  }
}
