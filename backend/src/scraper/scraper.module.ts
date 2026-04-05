import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentRunLog } from '../entities/agent-run-log.entity';
import { ComplianceDecision } from '../entities/compliance-decision.entity';
import { Lead } from '../entities/lead.entity';
import { PlatformSettings } from '../entities/platform-settings.entity';
import { ProductProfile } from '../entities/product-profile.entity';
import { QwenModule } from '../qwen/qwen.module';
import { LeadsModule } from '../leads/leads.module';
import { DirectoryAdapter } from './directory.adapter';
import { MapsAdapter } from './maps.adapter';
import { ScrapeRunnerService } from './scrape-runner.service';
import { ScraperService } from './scraper.service';
import { Tier2AgentService } from './tier2-agent.service';
import { WebsiteAdapter } from './website.adapter';

@Module({
  imports: [
    LeadsModule,
    QwenModule,
    TypeOrmModule.forFeature([ProductProfile, ComplianceDecision, PlatformSettings, Lead, AgentRunLog]),
  ],
  providers: [ScraperService, WebsiteAdapter, MapsAdapter, DirectoryAdapter, Tier2AgentService, ScrapeRunnerService],
  exports: [ScraperService, ScrapeRunnerService],
})
export class ScraperModule {}
