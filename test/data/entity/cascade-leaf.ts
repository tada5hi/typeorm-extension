import {
    Column,
    Entity,
    JoinColumn,
    ManyToOne,
    PrimaryGeneratedColumn,
} from 'typeorm';
import { CascadeItem } from './cascade-item';

/**
 * Fixture for removeEntityDependents: a composite foreign key to an entity
 * with a composite primary key.
 */
@Entity({ name: 'cascade_leaves' })
export class CascadeLeaf {
    @PrimaryGeneratedColumn()
    id: number;

    @Column({ type: 'int' })
    itemRootId: number;

    @Column({ type: 'varchar', length: 64 })
    itemKey: string;

    @ManyToOne(() => CascadeItem, { onDelete: 'CASCADE' })
    @JoinColumn([
        { name: 'itemRootId', referencedColumnName: 'rootId' },
        { name: 'itemKey', referencedColumnName: 'key' },
    ])
    item?: CascadeItem;
}
