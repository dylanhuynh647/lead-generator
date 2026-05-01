import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import IORedis from 'ioredis';
import { LoggerModule } from 'nestjs-pino';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AiModule } from './ai/ai.module';
import { validateEnv } from './config/env.validation';
import { DatabaseModule } from './database/database.module';
import { LeadsModule } from './leads/leads.module';
import { ProductProfileModule } from './product-profile/product-profile.module';
import { QueuesModule } from './queues/queues.module';
import { RegisteredQueuesModule } from './queues/registered-queues.module';
import { EmailEngineModule } from './email-engine/email-engine.module';
import { ScrapeJobsModule } from './scrape-jobs/scrape-jobs.module';
import { SettingsModule } from './settings/settings.module';
import { SuppressionModule } from './suppression/suppression.module';
import { CompanyFitModule } from './company-fit/company-fit.module';
import { ListsModule } from './lists/lists.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnv,
    }),
    LoggerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const isProd = config.get('NODE_ENV') === 'production';
        return {
          pinoHttp: {
            level: isProd ? 'info' : 'debug',
            autoLogging: true,
            serializers: {
              req: (req: { id?: string; method?: string; url?: string }) => ({
                id: req.id,
                method: req.method,
                url: req.url,
              }),
            },
          },
        };
      },
    }),
    ThrottlerModule.forRoot([
      {
        ttl: 60_000,
        limit: 100,
      },
    ]),
    BullModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const url = config.getOrThrow<string>('REDIS_URL');
        return {
          connection: new IORedis(url, { maxRetriesPerRequest: null }),
        };
      },
    }),
    RegisteredQueuesModule,
    AiModule,
    DatabaseModule,
    QueuesModule,
    SettingsModule,
    ProductProfileModule,
    EmailEngineModule,
    CompanyFitModule,
    ScrapeJobsModule,
    SuppressionModule,
    LeadsModule,
    ListsModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule {}
