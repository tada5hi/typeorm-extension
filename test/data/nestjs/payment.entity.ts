import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity('shop_payment')
export class Payment {
    @PrimaryGeneratedColumn()
    id: number;

    @Column({ type: 'int' })
    orderId: number;

    @Column({ type: 'int' })
    price: number;
}
