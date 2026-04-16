import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity({ name: 'icp_configs' })
@Index(['version'], { unique: true })
@Index(['isActive'])
export class IcpConfig {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'text' })
  version: string;

  @Column({ type: 'text' })
  productName: string;

  @Column('text', { array: true, default: '{}' })
  targetCategories: string[];

  @Column('text', { array: true, default: '{}' })
  useCaseKeywords: string[];

  @Column('text', { array: true, default: '{}' })
  targetVerticals: string[];

  @Column({ type: 'int' })
  headcountMin: number;

  @Column({ type: 'int' })
  headcountMax: number;

  @Column({ type: 'int' })
  headcountIdealMin: number;

  @Column({ type: 'int' })
  headcountIdealMax: number;

  @Column('text', { array: true, default: '{}' })
  competitorTools: string[];

  @Column('text', { array: true, default: '{}' })
  compatibleTools: string[];

  @Column('text', { array: true, default: '{}' })
  wholesaleIndicators: string[];

  @Column('text', { array: true, default: '{}' })
  excludedDomains: string[];

  @Column({ type: 'jsonb' })
  weights: {
    product_alignment: number;
    size: number;
    vertical: number;
    wholesale_posture: number;
  };

  @Column({ type: 'boolean', default: true })
  isActive: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
