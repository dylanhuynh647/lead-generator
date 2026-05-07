import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

@Entity({ name: 'apollo_companies' })
@Index(['domain'])
@Index(['normalizedName'])
@Index(['industry'])
@Index(['location'])
@Unique('UQ_apollo_company_source_row', ['sourceFile', 'rowNumber'])
export class ApolloCompany {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'text' })
  sourceFile: string;

  @Column({ type: 'int' })
  rowNumber: number;

  @Column({ type: 'text' })
  companyName: string;

  @Column({ type: 'text' })
  normalizedName: string;

  @Column({ type: 'text', nullable: true })
  domain: string | null;

  @Column({ type: 'text', nullable: true })
  website: string | null;

  @Column({ type: 'text', nullable: true })
  industry: string | null;

  @Column({ type: 'text', nullable: true })
  location: string | null;

  @Column({ type: 'int', nullable: true })
  employeeCount: number | null;

  @Column({ type: 'jsonb', nullable: true })
  raw: Record<string, string> | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
