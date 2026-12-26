import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { runSeeders } from 'typeorm-extension';
import {
    afterEach, 
    beforeEach, 
    describe, 
    expect, 
    it,
} from 'vitest';
import { AppModule } from '../data/nestjs/app.module';
import { createDataSource } from '../data/nestjs/create-data-source';
import { buildDatabaseOptions } from '../data/nestjs/options';
import { Order } from '../data/nestjs/order.entity';
import { OrderSeeder } from '../data/nestjs/order.seeder';
import { Payment } from '../data/nestjs/payment.entity';
import { supportsDatabaseLock, useIntegrationDriver } from '../data/typeorm/integration';

const driver = useIntegrationDriver();

// The app docs/guide/recipes/nestjs.md shows.
describe.runIf(supportsDatabaseLock(driver))(`docs/guide/recipes/nestjs (${driver})`, () => {
    let apps : INestApplication[] = [];

    async function start() : Promise<INestApplication> {
        const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
        const app = module.createNestApplication({ logger: false });

        apps.push(app);
        await app.listen(0, '127.0.0.1');

        return app;
    }

    async function placeOrder(app: INestApplication, reference: string, price: number) {
        const response = await fetch(`${await app.getUrl()}/orders`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ reference, price }),
        });

        return response.status;
    }

    async function dropTables() {
        const dataSource = await new DataSource(buildDatabaseOptions()).initialize();
        const queryRunner = dataSource.createQueryRunner();

        try {
            for (const table of ['shop_payment', 'shop_order', 'shop_migrations']) {
                await queryRunner.dropTable(table, true);
            }
        } finally {
            await queryRunner.release();
            await dataSource.destroy();
        }
    }

    beforeEach(dropTables);

    afterEach(async () => {
        await Promise.all(apps.map((app) => app.close()));
        apps = [];
        await dropTables();
    });

    it('should migrate once when several replicas start at the same time', async () => {
        // wait for all of them, so that the teardown closes each
        const results = await Promise.allSettled([start(), start(), start()]);

        expect(results.filter((result) => result.status === 'rejected')).toEqual([]);

        const rows = await apps[0].get(DataSource).query('SELECT name FROM shop_migrations');

        expect(rows).toEqual([{ name: 'CreateShop1700000000000' }]);
    });

    it('should not drop the schema another replica uses', async () => {
        const app = await start();

        expect(await placeOrder(app, 'first', 50)).toBe(201);

        const dataSource = await createDataSource({ ...buildDatabaseOptions(), dropSchema: true });
        const count = await dataSource.getRepository(Order).count();

        await dataSource.destroy();

        expect(count).toBe(1);
    });

    it('should store the order and the payment together, or neither', async () => {
        const app = await start();
        const dataSource = app.get(DataSource);

        expect(await placeOrder(app, 'declined', 5000)).toBe(402);
        expect(await dataSource.getRepository(Order).count()).toBe(0);
        expect(await dataSource.getRepository(Payment).count()).toBe(0);

        expect(await placeOrder(app, 'paid', 50)).toBe(201);
        expect(await dataSource.getRepository(Order).count()).toBe(1);
        expect(await dataSource.getRepository(Payment).count()).toBe(1);
    });

    it('should answer a duplicate with a conflict, and seed a started app', async () => {
        const app = await start();

        await runSeeders(app.get(DataSource), { seeds: [OrderSeeder] });

        expect(await placeOrder(app, 'seeded', 50)).toBe(409);
        expect(await placeOrder(app, 'other', 50)).toBe(201);
    });
});
