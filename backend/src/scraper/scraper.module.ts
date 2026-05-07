import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ApolloCsvModule } from '../apollo-csv/apollo-csv.module';
import { AgentRunLog } from '../entities/agent-run-log.entity';
import { ComplianceDecision } from '../entities/compliance-decision.entity';
import { Lead } from '../entities/lead.entity';
import { PlatformSettings } from '../entities/platform-settings.entity';
import { ProductProfile } from '../entities/product-profile.entity';
import { QuerySet } from '../entities/query-set.entity';
import { AiModule } from '../ai/ai.module';
import { LeadsModule } from '../leads/leads.module';
import { DirectoryAdapter } from './directory.adapter';
import { GoogleSearchAdapter } from './google-search.adapter';
import { ProspectFitVerifierService } from './prospect-fit-verifier.service';
import { ScrapeRunnerService } from './scrape-runner.service';
import { ScraperService } from './scraper.service';
import { Tier2AgentService } from './tier2-agent.service';
import { WebsiteAdapter } from './website.adapter';

@Module({
  imports: [
    LeadsModule,
    AiModule,
    ApolloCsvModule,
    TypeOrmModule.forFeature([
      ProductProfile,
      QuerySet,
      ComplianceDecision,
      PlatformSettings,
      Lead,
      AgentRunLog,
    ]),
  ],
  providers: [
    ScraperService,
    WebsiteAdapter,
    GoogleSearchAdapter,
    DirectoryAdapter,
    ProspectFitVerifierService,
    Tier2AgentService,
    ScrapeRunnerService,
  ],
  exports: [ScraperService, ScrapeRunnerService],
})
export class ScraperModule {}
