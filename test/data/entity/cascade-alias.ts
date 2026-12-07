import {
    Column,
    Entity,
    JoinColumn,
    ManyToOne,
    PrimaryGeneratedColumn,
} from 'typeorm';
import { CascadeRoot } from './cascade-root';

/**
 * Fixture for removeEntityDependents: a foreign key to a unique column
 * which is not the primary key.
 */
@Entity({ name: 'cascade_aliases' })
export class CascadeAlias {
    @PrimaryGeneratedColumn()
    id: number;

    @Column({ type: 'varchar', length: 64 })
    rootCode: string;

    @ManyToOne(() => CascadeRoot, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'rootCode', referencedColumnName: 'code' })
    root?: CascadeRoot;
}
