import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { List } from './list.entity';
import { Lead } from './lead.entity';

@Entity({ name: 'list_items' })
@Index(['listId', 'leadId'], { unique: true })
@Index(['listId'])
@Index(['leadId'])
export class ListItem {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  listId: string;

  @Column()
  leadId: string;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @CreateDateColumn()
  addedAt: Date;

  @ManyToOne(() => List, (list) => list.items, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'listId' })
  list: List;

  @ManyToOne(() => Lead, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'leadId' })
  lead: Lead;
}
