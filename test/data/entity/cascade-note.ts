import {
    Column,
    Entity,
    JoinColumn,
    OneToOne,
    PrimaryGeneratedColumn,
} from 'typeorm';
import { CascadeRoot } from './cascade-root';

/**
 * Fixture for removeEntityDependents: an owning one-to-one relation.
 */
@Entity({ name: 'cascade_notes' })
export class CascadeNote {
    @PrimaryGeneratedColumn()
    id: number;

    @Column({ type: 'int' })
    rootId: number;

    @OneToOne(() => CascadeRoot, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'rootId' })
    root?: CascadeRoot;
}
