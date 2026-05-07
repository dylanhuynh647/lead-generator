import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { EmailEngineService } from './email-engine.service';
import { EmailBatchScrapeDto } from './dto/email-batch-scrape.dto';
import { EmailCrawlDto } from './dto/email-crawl.dto';
import { EmailMapDto } from './dto/email-map.dto';
import { EmailRecordQueryDto } from './dto/email-record-query.dto';

@Controller('email-engine')
export class EmailEngineController {
  constructor(private readonly emailEngineService: EmailEngineService) {}

  @Post('map')
  async map(@Body() dto: EmailMapDto): Promise<Record<string, unknown>> {
    return this.emailEngineService.map(dto);
  }

  @Post('crawl')
  async crawl(@Body() dto: EmailCrawlDto): Promise<Record<string, unknown>> {
    return this.emailEngineService.createCrawlJob(dto);
  }

  @Post('batch-scrape')
  async batchScrape(
    @Body() dto: EmailBatchScrapeDto,
  ): Promise<Record<string, unknown>> {
    return this.emailEngineService.batchScrape(dto);
  }

  @Get('jobs/:id')
  async getJob(@Param('id') id: string): Promise<Record<string, unknown>> {
    return this.emailEngineService.getJob(id);
  }

  @Post('jobs/:id/pause')
  async pauseJob(@Param('id') id: string): Promise<Record<string, unknown>> {
    return this.emailEngineService.pauseJob(id);
  }

  @Post('jobs/:id/resume')
  async resumeJob(@Param('id') id: string): Promise<Record<string, unknown>> {
    return this.emailEngineService.resumeJob(id);
  }

  @Post('jobs/:id/cancel')
  async cancelJob(@Param('id') id: string): Promise<Record<string, unknown>> {
    return this.emailEngineService.cancelJob(id);
  }

  @Get('records')
  async records(
    @Query() query: EmailRecordQueryDto,
  ): Promise<Record<string, unknown>> {
    return this.emailEngineService.listRecords(query);
  }
}
