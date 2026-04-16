import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

@Entity({ name: 'company_fit_run_logs' })
@Index(['domain', 'createdAt'])
@Index(['triggerMode', 'createdAt'])
export class CompanyFitRunLog {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'text' })
  domain: string;

  @Column({ type: 'text' })
  triggerMode: string;

  @Column({ type: 'text', nullable: true })
  icpVersion: string | null;

  @Column({ type: 'text' })
  status: 'completed' | 'failed' | 'skipped';

  @Column({ type: 'boolean', default: false })
  cacheHit: boolean;

  @Column({ type: 'float', default: 0 })
  confidence: number;

  @Column({ type: 'float', default: 0 })
  costUnits: number;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  sourcesConsulted: string[];

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  providerErrors: Array<{ provider: string; error: string; attempts: number }>;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  conflicts: string[];

  @Column({ type: 'jsonb', nullable: true })
  scoreOutput: Record<string, unknown> | null;

  @Column({ type: 'text', nullable: true })
  errorMessage: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
