import { Body, Controller, Post } from '@nestjs/common';
import { OrdersService } from './orders.service';

@Controller('orders')
export class OrdersController {
    constructor(private readonly orders: OrdersService) {}

    @Post()
    async place(@Body() body: { reference: string, price: number }) {
        return this.orders.place(body.reference, body.price);
    }
}
