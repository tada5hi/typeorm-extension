import {
    Entity,
    JoinColumn,
    ManyToOne,
    PrimaryColumn,
} from 'typeorm';
import { CascadeRoot } from './cascade-root';

/**
 * Fixture for removeEntityDependents: a composite primary key, part of which
 * is the foreign key to the root.
 */
@Entity({ name: 'cascade_items' })
export class CascadeItem {
    @PrimaryColumn({ type: 'int' })
    rootId: number;

    @PrimaryColumn({ type: 'varchar', length: 64 })
    key: string;

    @ManyToOne(() => CascadeRoot, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'rootId' })
    root?: CascadeRoot;
}
