import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { EmailEngineJobMode, EmailEngineJobStatus } from './enums';

@Entity({ name: 'email_engine_jobs' })
@Index(['status', 'createdAt'])
export class EmailEngineJob {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'enum', enum: EmailEngineJobMode })
  mode: EmailEngineJobMode;

  @Column({
    type: 'enum',
    enum: EmailEngineJobStatus,
    default: EmailEngineJobStatus.QUEUED,
  })
  status: EmailEngineJobStatus;

  @Column({ type: 'jsonb' })
  config: Record<string, unknown>;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  sources: Array<Record<string, unknown>>;

  @Column({ type: 'int', default: 0 })
  totalDiscovered: number;

  @Column({ type: 'int', default: 0 })
  totalQueued: number;

  @Column({ type: 'int', default: 0 })
  completed: number;

  @Column({ type: 'int', default: 0 })
  skipped: number;

  @Column({ type: 'int', default: 0 })
  failed: number;

  @Column({ type: 'int', default: 0 })
  creditsUsed: number;

  @Column({ type: 'timestamptz', nullable: true })
  startedAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  completedAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  estimatedCompletion: Date | null;

  @Column({ type: 'text', nullable: true })
  errorLog: string | null;

  @Column({ type: 'jsonb', nullable: true })
  data: Record<string, unknown> | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
