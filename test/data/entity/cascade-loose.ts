import {
    Column,
    Entity,
    JoinColumn,
    ManyToOne,
    PrimaryGeneratedColumn,
} from 'typeorm';
import { CascadeRoot } from './cascade-root';

/**
 * Fixture for removeEntityDependents: a relation the database nulls instead
 * of cascading, which is never walked.
 */
@Entity({ name: 'cascade_looses' })
export class CascadeLoose {
    @PrimaryGeneratedColumn()
    id: number;

    @Column({ type: 'int', nullable: true })
    rootId: number | null;

    @ManyToOne(() => CascadeRoot, { onDelete: 'SET NULL', nullable: true })
    @JoinColumn({ name: 'rootId' })
    root?: CascadeRoot | null;
}
