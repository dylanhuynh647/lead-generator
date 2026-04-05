import { Column, Entity, PrimaryColumn } from 'typeorm';

@Entity({ name: 'platform_settings' })
export class PlatformSettings {
  @PrimaryColumn({ type: 'int' })
  id: number;

  @Column({ type: 'timestamptz', nullable: true })
  directoryTosAcceptedAt: Date | null;

  @Column({ type: 'int', default: 12 })
  dataRetentionMonths: number;

  @Column('text', { array: true, default: '{}' })
  crawlAllowlistDomains: string[];
}
