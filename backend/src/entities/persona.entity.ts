import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { PersonaSource } from './enums';

@Entity({ name: 'personas' })
@Index(['querySetId', 'createdAt'])
@Index(['querySetId', 'enabled'])
export class Persona {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  querySetId: string;

  @Column({ type: 'text' })
  modelPersonaId: string;

  @Column({ type: 'text' })
  name: string;

  @Column({ type: 'text' })
  businessType: string;

  @Column({ type: 'text' })
  reasoning: string;

  @Column({ default: true })
  enabled: boolean;

  @Column({
    type: 'enum',
    enum: PersonaSource,
    default: PersonaSource.AI_GENERATED,
  })
  source: PersonaSource;

  @Column({ type: 'int', default: 0 })
  sortOrder: number;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
