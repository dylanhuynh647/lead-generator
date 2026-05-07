import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AiModule } from '../ai/ai.module';
import { ApolloCsvModule } from '../apollo-csv/apollo-csv.module';
import { AgentRunLog } from '../entities/agent-run-log.entity';
import { Lead } from '../entities/lead.entity';
import { ProductProfile } from '../entities/product-profile.entity';
import { RegisteredQueuesModule } from '../queues/registered-queues.module';
import { SuppressionModule } from '../suppression/suppression.module';
import { LeadsController } from './leads.controller';
import { LeadsService } from './leads.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Lead, AgentRunLog, ProductProfile]),
    RegisteredQueuesModule,
    SuppressionModule,
    AiModule,
    ApolloCsvModule,
  ],
  controllers: [LeadsController],
  providers: [LeadsService],
  exports: [LeadsService],
})
export class LeadsModule {}
