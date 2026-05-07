import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EmailEngineController } from './email-engine.controller';
import { EmailEngineService } from './email-engine.service';
import { EmailAdapterFactory } from './adapters/adapter.factory';
import { EmlDirectoryAdapter } from './adapters/eml-directory.adapter';
import { EmailEngineJob } from '../entities/email-engine-job.entity';
import { EmailMessageRecord } from '../entities/email-message-record.entity';
import { RegisteredQueuesModule } from '../queues/registered-queues.module';
import { EmailEngineProcessor } from './email-engine.processor';

@Module({
  imports: [
    RegisteredQueuesModule,
    TypeOrmModule.forFeature([EmailEngineJob, EmailMessageRecord]),
  ],
  controllers: [EmailEngineController],
  providers: [
    EmailEngineService,
    EmailAdapterFactory,
    EmlDirectoryAdapter,
    EmailEngineProcessor,
  ],
  exports: [EmailEngineService],
})
export class EmailEngineModule {}
