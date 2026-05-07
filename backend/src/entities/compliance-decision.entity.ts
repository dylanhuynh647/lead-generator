import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

@Entity({ name: 'compliance_decisions' })
@Index(['host', 'createdAt'])
export class ComplianceDecision {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'text' })
  host: string;

  @Column({ type: 'text' })
  url: string;

  @Column({ type: 'boolean' })
  allowed: boolean;

  @Column({ type: 'text' })
  reason: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
