import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { TargetCompanySize } from './enums';

@Entity({ name: 'product_profiles' })
export class ProductProfile {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  productName: string;

  @Column({ type: 'text', nullable: true })
  productCategory: string | null;

  @Column({ type: 'text' })
  description: string;

  @Column('text', { array: true, default: '{}' })
  targetIndustries: string[];

  @Column('text', { array: true, default: '{}' })
  targetRegions: string[];

  @Column({ type: 'enum', enum: TargetCompanySize, nullable: true })
  targetCompanySize: TargetCompanySize | null;

  @Column('text', { array: true, default: '{}' })
  fitKeywords: string[];

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
