import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Jurisdiction, LeadSourceType, LeadStatus } from './enums';

@Entity({ name: 'leads' })
@Index(['domain'])
@Index(['status', 'score'])
export class Lead {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  companyName: string;

  @Column({ type: 'text', nullable: true })
  productName: string | null;

  @Column({ type: 'text', nullable: true })
  domain: string | null;

  @Column({ type: 'text', nullable: true })
  industry: string | null;

  @Column({ type: 'text', nullable: true })
  location: string | null;

  @Column()
  sourceUrl: string;

  @Column({ type: 'enum', enum: LeadSourceType })
  sourceType: LeadSourceType;

  @Column('text', { array: true, default: '{}' })
  emails: string[];

  @Column({ type: 'text', nullable: true })
  consentBasisUrl: string | null;

  @Column({ type: 'text', nullable: true })
  contactUrl: string | null;

  @Column({
    type: 'enum',
    enum: LeadStatus,
    default: LeadStatus.PENDING_REVIEW,
  })
  status: LeadStatus;

  @Column({ type: 'int', nullable: true })
  score: number | null;

  @Column({ type: 'text', nullable: true })
  summary: string | null;

  @Column({ type: 'timestamptz' })
  scrapedAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  enrichedAt: Date | null;

  @Column('text', { array: true, default: '{}' })
  tags: string[];

  @Column({ type: 'enum', enum: Jurisdiction, nullable: true })
  jurisdiction: Jurisdiction | null;

  @Column({ type: 'jsonb', nullable: true })
  poorFitSignals: string[] | null;

  @Column({ default: false })
  isDuplicate: boolean;

  @Column({ type: 'uuid', nullable: true })
  mergeCandidateOfId: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
