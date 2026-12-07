import {
    Column,
    Entity,
    JoinColumn,
    ManyToOne,
    PrimaryGeneratedColumn,
} from 'typeorm';
import { CascadeRoot } from './cascade-root';

/**
 * Fixture for removeEntityDependents: a tree (self reference) below the root.
 */
@Entity({ name: 'cascade_nodes' })
export class CascadeNode {
    @PrimaryGeneratedColumn()
    id: number;

    @Column({ type: 'int' })
    rootId: number;

    @ManyToOne(() => CascadeRoot, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'rootId' })
    root?: CascadeRoot;

    @Column({ type: 'int', nullable: true })
    parentId: number | null;

    @ManyToOne(() => CascadeNode, { onDelete: 'CASCADE', nullable: true })
    @JoinColumn({ name: 'parentId' })
    parent?: CascadeNode | null;
}
