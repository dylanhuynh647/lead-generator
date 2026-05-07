import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CompanyFitController } from './company-fit.controller';
import { CompanyFitService } from './company-fit.service';
import { CompanyFitRecord } from '../entities/company-fit-record.entity';
import { CompanyFitRunLog } from '../entities/company-fit-run-log.entity';
import { IcpConfig } from '../entities/icp-config.entity';
import { EmailMessageRecord } from '../entities/email-message-record.entity';
import { QuerySet } from '../entities/query-set.entity';
import { ScrapeJob } from '../entities/scrape-job.entity';
import { RegisteredQueuesModule } from '../queues/registered-queues.module';
import { CompanyFitProcessor } from './company-fit.processor';
import { EmailMetadataCollector } from './collectors/email-metadata.collector';
import { EmailContentCollector } from './collectors/email-content.collector';
import { LinkIntelCollector } from './collectors/link-intel.collector';

@Module({
  imports: [
    RegisteredQueuesModule,
    TypeOrmModule.forFeature([
      CompanyFitRecord,
      CompanyFitRunLog,
      IcpConfig,
      EmailMessageRecord,
      QuerySet,
      ScrapeJob,
    ]),
  ],
  controllers: [CompanyFitController],
  providers: [
    CompanyFitService,
    CompanyFitProcessor,
    EmailMetadataCollector,
    EmailContentCollector,
    LinkIntelCollector,
  ],
  exports: [CompanyFitService],
})
export class CompanyFitModule {}
