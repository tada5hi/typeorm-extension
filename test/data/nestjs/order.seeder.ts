import type { DataSource } from 'typeorm';
import type { Seeder } from 'typeorm-extension';
import { Order } from './order.entity';

export class OrderSeeder implements Seeder {
    async run(dataSource: DataSource) {
        await dataSource.getRepository(Order).insert({ reference: 'seeded' });
    }
}
