import type { MigrationInterface, QueryRunner } from 'typeorm';
import { Table } from 'typeorm';

const id = {
    name: 'id',
    type: 'int',
    isPrimary: true,
    isGenerated: true,
    generationStrategy: 'increment',
} as const;

export class CreateShop1700000000000 implements MigrationInterface {
    async up(queryRunner: QueryRunner) {
        await queryRunner.createTable(new Table({
            name: 'shop_order',
            columns: [
                id, 
                {
                    name: 'reference', 
                    type: 'varchar', 
                    length: '64', 
                    isUnique: true, 
                },
            ],
        }));
        await queryRunner.createTable(new Table({
            name: 'shop_payment',
            columns: [id, { name: 'orderId', type: 'int' }, { name: 'price', type: 'int' }],
        }));
    }

    async down(queryRunner: QueryRunner) {
        await queryRunner.dropTable('shop_payment');
        await queryRunner.dropTable('shop_order');
    }
}
