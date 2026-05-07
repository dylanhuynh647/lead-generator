import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { AgentRunOutcome } from './enums';

export type AgentRunStep = {
  tool: string;
  input: Record<string, unknown>;
  output: Record<string, unknown>;
};

@Entity({ name: 'agent_run_logs' })
export class AgentRunLog {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  scrapeJobId: string;

  @Column({ type: 'uuid', nullable: true })
  leadId: string | null;

  @Column({ type: 'text' })
  companyUrl: string;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  steps: AgentRunStep[];

  @Column({ type: 'enum', enum: AgentRunOutcome })
  outcome: AgentRunOutcome;

  @Column({ type: 'int', default: 0 })
  toolCallsUsed: number;

  @Column({ type: 'int', default: 0 })
  durationMs: number;

  @Column({ type: 'int', nullable: true })
  tokensUsed: number | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
