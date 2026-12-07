import {
    Column,
    Entity,
    PrimaryGeneratedColumn,
} from 'typeorm';

/**
 * Fixture for removeEntityDependents: the parent every cascade starts from.
 */
@Entity({ name: 'cascade_roots' })
export class CascadeRoot {
    @PrimaryGeneratedColumn()
    id: number;

    @Column({
        type: 'varchar',
        length: 64,
        unique: true,
    })
    code: string;
}
