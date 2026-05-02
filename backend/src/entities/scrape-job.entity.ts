import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { LeadSourceType, ScrapeJobStatus } from './enums';

@Entity({ name: 'scrape_jobs' })
export class ScrapeJob {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid', nullable: true })
  queryId: string | null;

  @Column({ type: 'uuid', nullable: true })
  querySetId: string | null;

  @Column({ type: 'enum', enum: LeadSourceType })
  sourceType: LeadSourceType;

  @Column({ type: 'text' })
  query: string;

  @Column({
    type: 'enum',
    enum: ScrapeJobStatus,
    default: ScrapeJobStatus.QUEUED,
  })
  status: ScrapeJobStatus;

  @Column({ type: 'int', default: 0 })
  leadsFound: number;

  @Column({ type: 'int', default: 0 })
  tier1SuccessCount: number;

  @Column({ type: 'int', default: 0 })
  tier2SuccessCount: number;

  @Column({ type: 'int', default: 0 })
  tier2SkipCount: number;

  @Column({ type: 'timestamptz', nullable: true })
  startedAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  completedAt: Date | null;

  @Column({ type: 'text', nullable: true })
  errorLog: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
