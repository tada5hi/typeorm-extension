import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity('shop_order')
export class Order {
    @PrimaryGeneratedColumn()
    id: number;

    @Column({
        type: 'varchar', 
        length: 64, 
        unique: true, 
    })
    reference: string;
}
