import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { SuppressionReason } from './enums';

@Entity({ name: 'suppression_list' })
@Index(['email'], { unique: true })
export class SuppressionListEntry {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  email: string;

  @Column({ type: 'enum', enum: SuppressionReason })
  reason: SuppressionReason;

  @CreateDateColumn({ type: 'timestamptz' })
  addedAt: Date;
}
