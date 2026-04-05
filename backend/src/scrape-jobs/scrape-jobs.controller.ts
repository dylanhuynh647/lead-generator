import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ScrapeJobsService } from './scrape-jobs.service';
import { CreateScrapeJobDto } from './dto/create-scrape-job.dto';

@Controller('scrape-jobs')
export class ScrapeJobsController {
  constructor(private readonly service: ScrapeJobsService) {}

  @Get()
  list() {
    return this.service.findAll();
  }

  @Get(':id/agent-runs')
  agentRuns(@Param('id') id: string) {
    return this.service.findAgentRuns(id);
  }

  @Get(':id')
  async getOne(@Param('id') id: string) {
    const job = await this.service.findOne(id);
    if (!job) return { error: 'not_found' };
    return job;
  }

  @Post()
  create(@Body() dto: CreateScrapeJobDto) {
    return this.service.create(dto);
  }
}
