import {
    Column,
    Entity,
    JoinColumn,
    ManyToOne,
    PrimaryColumn,
} from 'typeorm';
import { ConstraintParent } from './constraint-parent';

@Entity({ name: 'constraint_restrict_child' })
export class ConstraintRestrictChild {
    @PrimaryColumn({ type: 'int' })
    id: number;

    @Column({ type: 'int' })
    parentId: number;

    @ManyToOne(() => ConstraintParent, {
        nullable: false,
        onDelete: 'RESTRICT',
        onUpdate: 'RESTRICT',
    })
    @JoinColumn({ name: 'parentId' })
    parent: ConstraintParent;
}
