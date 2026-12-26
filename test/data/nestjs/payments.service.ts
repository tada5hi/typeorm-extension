// #region example
import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { Payment } from './payment.entity';

@Injectable()
export class PaymentsService {
    async charge(manager: EntityManager, orderId: number, price: number) {
        await manager.insert(Payment, { orderId, price });

        if (price > 1000) {
            throw new HttpException('Card declined', HttpStatus.PAYMENT_REQUIRED);
        }
    }
}
// #endregion example
