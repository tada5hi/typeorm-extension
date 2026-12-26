// #region example
import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { runInTransaction } from 'typeorm-extension';
import { Order } from './order.entity';
import { PaymentsService } from './payments.service';

@Injectable()
export class OrdersService {
    constructor(
        private readonly dataSource: DataSource,
        private readonly payments: PaymentsService,
    ) {}

    async place(reference: string, price: number): Promise<Order> {
        return runInTransaction(this.dataSource, async (manager) => {
            const order = await manager.save(manager.create(Order, { reference }));

            await this.payments.charge(manager, order.id, price);

            return order;
        });
    }
}
// #endregion example
