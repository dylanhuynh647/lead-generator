import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ScraperService } from '../scraper/scraper.service';
import { SettingsService } from './settings.service';
import { SetCrawlAllowlistDto } from './dto/set-crawl-allowlist.dto';

@Controller('settings')
export class SettingsController {
  constructor(
    private readonly settings: SettingsService,
    private readonly scraper: ScraperService,
  ) {}

  @Get()
  async get() {
    const settings = await this.settings.get();
    return {
      ...settings,
      compliancePolicy: this.scraper.getCompliancePolicy(),
    };
  }

  @Post('directory-tos')
  acknowledgeDirectoryTos() {
    return this.settings.acknowledgeDirectoryTos();
  }

  @Post('crawl-allowlist')
  setCrawlAllowlist(@Body() dto: SetCrawlAllowlistDto) {
    return this.settings.setCrawlAllowlist(dto.domains ?? []);
  }

  @Get('compliance-decisions')
  listComplianceDecisions(@Query('limit') limit?: number) {
    return this.scraper.listComplianceDecisions(limit);
  }
}
