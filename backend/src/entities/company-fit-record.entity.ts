import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity({ name: 'company_fit_records' })
@Index(['domain'], { unique: true })
@Index(['fitBand'])
@Index(['fitScore'])
@Index(['enrichedAt'])
export class CompanyFitRecord {
  @PrimaryGeneratedColumn('uuid')
  companyId: string;

  @Column({ type: 'text' })
  domain: string;

  @Column({ type: 'text' })
  companyName: string;

  @Column({ type: 'float', default: 0 })
  fitScore: number;

  @Column({ type: 'text' })
  fitBand: string;

  @Column({ type: 'float', default: 0 })
  productAlignmentScore: number;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  productAlignmentEvidence: string[];

  @Column({ type: 'float', default: 0 })
  sizeScore: number;

  @Column({ type: 'text', default: 'unknown' })
  headcountBand: string;

  @Column({ type: 'float', default: 0 })
  verticalScore: number;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  verticalMatched: string[];

  @Column({ type: 'float', default: 0 })
  wholesalePostureScore: number;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  wholesaleSignals: Array<{ signal: string; confidence: number }>;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  techStack: Array<{
    name: string;
    category: string;
    is_competitor: boolean;
    is_compatible: boolean;
  }>;

  @Column({ type: 'text', default: 'Unknown' })
  fundingStage: string;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  contactsFromCompany: Array<Record<string, unknown>>;

  @Column({ type: 'int', default: 0 })
  contactCount: number;

  @Column({
    type: 'jsonb',
    default: () => '\'{"executive":0,"director":0,"manager":0,"IC":0}\'::jsonb',
  })
  seniorityMix: {
    executive: number;
    director: number;
    manager: number;
    IC: number;
  };

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  intentSignalsAggregate: string[];

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  scoreReasoning: string[];

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  scoreDetractors: string[];

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  evidenceSnippets: Array<{
    snippet: string;
    source: string;
    url?: string;
    timestamp?: string;
  }>;

  @Column({ type: 'text' })
  icpVersion: string;

  @Column({ type: 'timestamptz' })
  enrichedAt: Date;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  sourcesUsed: string[];

  @Column({ type: 'float', default: 0 })
  confidence: number;

  @Column({ type: 'boolean', default: false })
  requiresReview: boolean;

  @Column({ type: 'text', default: 'on_demand' })
  lastTriggerMode: string;

  @Column({ type: 'boolean', default: false })
  lastCacheHit: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
