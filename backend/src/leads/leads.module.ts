import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentRunLog } from '../entities/agent-run-log.entity';
import { Lead } from '../entities/lead.entity';
import { RegisteredQueuesModule } from '../queues/registered-queues.module';
import { SuppressionModule } from '../suppression/suppression.module';
import { LeadsController } from './leads.controller';
import { LeadsService } from './leads.service';

@Module({
  imports: [TypeOrmModule.forFeature([Lead, AgentRunLog]), RegisteredQueuesModule, SuppressionModule],
  controllers: [LeadsController],
  providers: [LeadsService],
  exports: [LeadsService],
})
export class LeadsModule {}
