import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Lead } from '../entities/lead.entity';
import { ProductProfile } from '../entities/product-profile.entity';
import { Query } from '../entities/query.entity';
import { QuerySet } from '../entities/query-set.entity';
import { ScrapeJob } from '../entities/scrape-job.entity';
import { SuppressionListEntry } from '../entities/suppression-list.entity';
import { PlatformSettings } from '../entities/platform-settings.entity';
import { ComplianceDecision } from '../entities/compliance-decision.entity';
import { AgentRunLog } from '../entities/agent-run-log.entity';
import { Persona } from '../entities/persona.entity';

@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        url: config.get<string>('DATABASE_URL'),
        entities: [
          Lead,
          ProductProfile,
          QuerySet,
          Persona,
          Query,
          ScrapeJob,
          SuppressionListEntry,
          PlatformSettings,
          ComplianceDecision,
          AgentRunLog,
        ],
        synchronize: config.get('NODE_ENV') !== 'production',
        logging: config.get('NODE_ENV') === 'development' ? ['error', 'warn'] : false,
      }),
    }),
  ],
})
export class DatabaseModule {}
