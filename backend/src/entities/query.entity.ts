import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { QuerySourceOrigin, QuerySourceType } from './enums';

@Entity({ name: 'queries' })
@Index(['querySetId', 'sourceType'])
@Index(['personaId', 'enabled'])
@Index(['scrapeJobId'])
export class Query {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  personaId: string;

  @Column({ type: 'uuid' })
  querySetId: string;

  @Column({ type: 'text' })
  text: string;

  @Column({ type: 'enum', enum: QuerySourceType })
  sourceType: QuerySourceType;

  @Column({ default: true })
  enabled: boolean;

  @Column({
    type: 'enum',
    enum: QuerySourceOrigin,
    default: QuerySourceOrigin.AI_GENERATED,
  })
  source: QuerySourceOrigin;

  @Column({ type: 'uuid', nullable: true })
  scrapeJobId: string | null;

  @Column({ type: 'int', default: 0 })
  sortOrder: number;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
