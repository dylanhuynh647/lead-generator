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

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
