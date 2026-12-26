import type { DataSourceOptions } from 'typeorm';
import { createIntegrationDataSourceOptions } from '../typeorm/integration';
import { CreateShop1700000000000 } from './migration';
import { Order } from './order.entity';
import { Payment } from './payment.entity';

export function buildDatabaseOptions(): DataSourceOptions {
    return createIntegrationDataSourceOptions([Order, Payment], {
        migrations: [CreateShop1700000000000],
        migrationsTableName: 'shop_migrations',
        // Nest would hide a failed start behind its next attempt
        retryAttempts: 1,
    });
}
