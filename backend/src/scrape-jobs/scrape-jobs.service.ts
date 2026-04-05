import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AgentRunLog } from '../entities/agent-run-log.entity';
import { ScrapeJob } from '../entities/scrape-job.entity';
import { LeadSourceType, ScrapeJobStatus } from '../entities/enums';
import { CreateScrapeJobDto } from './dto/create-scrape-job.dto';
import { QUEUE_SCRAPE } from '../queues/queue.constants';
import { SettingsService } from '../settings/settings.service';

@Injectable()
export class ScrapeJobsService {
  constructor(
    @InjectRepository(ScrapeJob)
    private readonly repo: Repository<ScrapeJob>,
    @InjectRepository(AgentRunLog)
    private readonly agentRuns: Repository<AgentRunLog>,
    @InjectQueue(QUEUE_SCRAPE)
    private readonly scrapeQueue: Queue,
    private readonly settings: SettingsService,
    private readonly config: ConfigService,
  ) {}

  async create(dto: CreateScrapeJobDto): Promise<ScrapeJob> {
    if (dto.sourceType === LeadSourceType.GOOGLE_MAPS) {
      const mapsAllowed = String(this.config.get('SCRAPER_ALLOW_GOOGLE_MAPS_AUTOMATION') ?? 'true') === 'true';
      if (!mapsAllowed) {
        throw new BadRequestException(
          'Google Maps automation is disabled by environment policy. Set SCRAPER_ALLOW_GOOGLE_MAPS_AUTOMATION=true to enable it.',
        );
      }
    }

    if (dto.sourceType === LeadSourceType.DIRECTORY) {
      const s = await this.settings.get();
      if (!s.directoryTosAcceptedAt) {
        throw new BadRequestException(
          'Directory source requires ToS acknowledgement. POST /settings/directory-tos first.',
        );
      }
    }

    const row = this.repo.create({
      queryId: dto.queryId ?? null,
      querySetId: dto.querySetId ?? null,
      sourceType: dto.sourceType,
      query: dto.query,
      status: ScrapeJobStatus.QUEUED,
      leadsFound: 0,
      tier1SuccessCount: 0,
      tier2SuccessCount: 0,
      tier2SkipCount: 0,
    });
    const saved = await this.repo.save(row);
    await this.scrapeQueue.add('run-scrape', { scrapeJobId: saved.id }, { jobId: `scrape-${saved.id}` });
    return saved;
  }

  findAll(): Promise<ScrapeJob[]> {
    return this.repo.find({ order: { createdAt: 'DESC' } });
  }

  findOne(id: string): Promise<ScrapeJob | null> {
    return this.repo.findOne({ where: { id } });
  }

  async findAgentRuns(scrapeJobId: string, limit = 25): Promise<AgentRunLog[]> {
    const capped = Math.max(1, Math.min(200, Number(limit) || 25));
    return this.agentRuns.find({
      where: { scrapeJobId },
      order: { createdAt: 'DESC' },
      take: capped,
    });
  }
}
