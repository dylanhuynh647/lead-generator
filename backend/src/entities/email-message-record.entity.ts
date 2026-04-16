import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity({ name: 'email_message_records' })
@Index(['sourceAccount', 'messageId'], { unique: true })
@Index(['threadId'])
@Index(['timestampReceived'])
export class EmailMessageRecord {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'text' })
  messageId: string;

  @Column({ type: 'text' })
  threadId: string;

  @Column({ type: 'text' })
  sourceAccount: string;

  @Column({ type: 'text' })
  sourceType: string;

  @Column({ type: 'text', nullable: true })
  folderPath: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  timestampSent: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  timestampReceived: Date | null;

  @Column({ type: 'jsonb' })
  sender: Record<string, unknown>;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  recipients: Array<Record<string, unknown>>;

  @Column({ type: 'text' })
  subject: string;

  @Column({ type: 'text', nullable: true })
  bodyText: string | null;

  @Column({ type: 'text', nullable: true })
  bodyMarkdown: string | null;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  links: Array<Record<string, unknown>>;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  attachments: Array<Record<string, unknown>>;

  @Column({ type: 'text', array: true, default: () => "'{}'" })
  intentLabels: string[];

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  entities: Record<string, unknown>;

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  customFields: Record<string, unknown>;

  @Column({ type: 'boolean', default: false })
  isAutomated: boolean;

  @Column({ type: 'text', default: 'und' })
  language: string;

  @Column({ type: 'int', default: 200 })
  statusCode: number;

  @Column({ type: 'text', nullable: true })
  providerMessageKey: string | null;

  @Column({ type: 'text', nullable: true })
  contentHash: string | null;

  @Column({ type: 'text', nullable: true })
  providerChangeToken: string | null;

  @Column({ type: 'timestamptz' })
  expiresAt: Date;

  @CreateDateColumn({ type: 'timestamptz' })
  cachedAt: Date;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
