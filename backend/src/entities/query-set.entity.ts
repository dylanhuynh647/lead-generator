import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { QuerySetStatus } from './enums';

@Entity({ name: 'query_sets' })
@Index(['productProfileId', 'createdAt'])
@Index(['status'])
export class QuerySet {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  productProfileId: string;

  @Column({ type: 'text' })
  region: string;

  @Column({ type: 'enum', enum: QuerySetStatus, default: QuerySetStatus.DRAFT })
  status: QuerySetStatus;

  @Column({ type: 'int', default: 0 })
  totalQueries: number;

  @Column({ type: 'int', default: 0 })
  totalPersonas: number;

  @Column({ type: 'timestamptz', nullable: true })
  approvedAt: Date | null;

  @Column({ type: 'jsonb', nullable: true })
  apolloFilters: Record<string, unknown> | null;

  @Column({ type: 'jsonb', nullable: true })
  icpScoringRubric: Array<Record<string, unknown>> | null;

  @Column({ type: 'text', nullable: true })
  coldEmailTemplate: string | null;

  @Column({ type: 'text', nullable: true })
  coldEmailPersona: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
