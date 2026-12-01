/* eslint-disable max-classes-per-file */
import process from 'node:process';
import type { MigrationInterface, QueryRunner } from 'typeorm';
import {
    DataSource, 
    Table, 
    TableColumn, 
    TableIndex,
} from 'typeorm';
import {
    afterAll,
    beforeAll,
    describe,
    expect,
    it,
} from 'vitest';
import type { SchemaSnapshot } from '../../../src';
import {
    MigrationBaseline,
    SchemaSnapshotError,
    assertSchemaSnapshotsEqual,
    compareSchemaSnapshots,
    getSchemaSnapshot,
    runDatabaseMigrations,
} from '../../../src';
import {
    createIntegrationDataSourceOptions,
    supportsSchemaSnapshot,
    useIntegrationDriver,
} from '../../data/typeorm/integration';

const driver = useIntegrationDriver();

const DATABASES = ['snapshot_a', 'snapshot_b', 'snapshot_c'];

const NAME_INDEX = 'IDX_snapshot_widget_name';

async function createWidget(queryRunner: QueryRunner, withColor: boolean): Promise<void> {
    await queryRunner.createTable(new Table({
        name: 'widget',
        columns: [
            {
                name: 'id', 
                type: 'integer', 
                isPrimary: true, 
            },
            {
                name: 'name', 
                type: 'varchar', 
                length: '100', 
            },
            ...(withColor ? [{
                name: 'color', 
                type: 'varchar', 
                length: '20', 
                isNullable: true, 
            }] : []),
        ],
    }));
}

async function createNameIndex(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.createIndex('widget', new TableIndex({ name: NAME_INDEX, columnNames: ['name'] }));
}

class CreateWidget1720000000001 implements MigrationInterface {
    async up(queryRunner: QueryRunner): Promise<void> {
        await createWidget(queryRunner, false);
    }

    async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.dropTable('widget');
    }
}

class ExtendWidget1720000000002 implements MigrationInterface {
    async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.addColumn('widget', new TableColumn({
            name: 'color',
            type: 'varchar',
            length: '20',
            isNullable: true,
        }));
        await createNameIndex(queryRunner);
    }

    async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.dropIndex('widget', NAME_INDEX);
        await queryRunner.dropColumn('widget', 'color');
    }
}

const CHAIN = [CreateWidget1720000000001, ExtendWidget1720000000002];

class Baseline1720000000003 extends MigrationBaseline {
    static override legacy = [CreateWidget1720000000001, ExtendWidget1720000000002];

    async up(queryRunner: QueryRunner): Promise<void> {
        await createWidget(queryRunner, true);
        await createNameIndex(queryRunner);
    }
}

// a faulty squash: the color column is forgotten
class BaselineWithoutColor1720000000003 extends MigrationBaseline {
    static override legacy = [CreateWidget1720000000001, ExtendWidget1720000000002];

    async up(queryRunner: QueryRunner): Promise<void> {
        await createWidget(queryRunner, false);
        await createNameIndex(queryRunner);
    }
}

function pgDumpCommand(): string[] | undefined {
    const value = process.env.PG_DUMP_COMMAND;

    return value ? value.split(' ').filter(Boolean) : undefined;
}

describe.runIf(supportsSchemaSnapshot(driver))(`src/database/schema/snapshot (${driver})`, () => {
    async function admin(statements: string[], tolerant: boolean) {
        const dataSource = new DataSource(createIntegrationDataSourceOptions());

        await dataSource.initialize();

        try {
            for (const statement of statements) {
                try {
                    await dataSource.query(statement);
                } catch (error) {
                    if (!tolerant) {
                        throw error;
                    }
                }
            }
        } finally {
            await dataSource.destroy();
        }
    }

    function dropStatement(name: string) {
        if (driver === 'postgres') {
            return `DROP DATABASE IF EXISTS ${name} WITH (FORCE)`;
        }

        return driver === 'cockroachdb' ? `DROP DATABASE IF EXISTS ${name} CASCADE` : `DROP DATABASE IF EXISTS ${name}`;
    }

    const drop = () => admin(DATABASES.map(dropStatement), true);

    async function reset() {
        await drop();
        await admin(DATABASES.map((name) => `CREATE DATABASE ${name}`), false);
    }

    async function open(database: string, migrations: any[]) {
        const dataSource = new DataSource(createIntegrationDataSourceOptions([], { database, migrations }));

        await dataSource.initialize();

        return dataSource;
    }

    async function snapshot(dataSource: DataSource, ignoreTables?: string[]): Promise<SchemaSnapshot> {
        return getSchemaSnapshot(dataSource, { command: pgDumpCommand(), ignoreTables });
    }

    async function using<T>(database: string, migrations: any[], fn: (dataSource: DataSource) => Promise<T>) {
        const dataSource = await open(database, migrations);

        try {
            return await fn(dataSource);
        } finally {
            await dataSource.destroy();
        }
    }

    // database A rebuilt from scratch with the legacy chain, so no test depends on another
    async function chainSnapshot(): Promise<SchemaSnapshot> {
        await admin([dropStatement('snapshot_a')], true);
        await admin(['CREATE DATABASE snapshot_a'], false);

        return using('snapshot_a', CHAIN, async (dataSource) => {
            await dataSource.runMigrations();

            return snapshot(dataSource);
        });
    }

    beforeAll(reset, 120_000);

    afterAll(async () => {
        await drop();
    }, 120_000);

    it('chain, baseline and adopted baseline produce equal snapshots', async () => {
        // A: the legacy chain
        const expected = await chainSnapshot();

        expect(expected.objects.some((object) => object.kind.toLowerCase() === 'table' && object.name.endsWith('widget'))).toBe(true);

        // B: a fresh install from the baseline
        const installed = await using('snapshot_b', [Baseline1720000000003], async (dataSource) => {
            await runDatabaseMigrations(dataSource);

            return snapshot(dataSource);
        });

        // C: the chain, then the runner adopts the baseline
        await using('snapshot_c', CHAIN, (dataSource) => dataSource.runMigrations());

        const adopted = await using('snapshot_c', [Baseline1720000000003], async (dataSource) => {
            await runDatabaseMigrations(dataSource);

            return snapshot(dataSource);
        });

        expect(compareSchemaSnapshots(expected, installed)).toEqual([]);
        expect(compareSchemaSnapshots(expected, adopted)).toEqual([]);
        expect(() => assertSchemaSnapshotsEqual(expected, installed)).not.toThrow();
    }, 240_000);

    it('names the table of a baseline which lacks a column', async () => {
        const expected = await chainSnapshot();

        await admin([dropStatement('snapshot_b')], true);
        await admin(['CREATE DATABASE snapshot_b'], false);

        const actual = await using('snapshot_b', [BaselineWithoutColor1720000000003], async (dataSource) => {
            await runDatabaseMigrations(dataSource);

            return snapshot(dataSource);
        });

        const differences = compareSchemaSnapshots(expected, actual);

        expect(differences).toHaveLength(1);
        expect(differences[0].kind.toLowerCase()).toBe('table');
        expect(differences[0]).toMatchObject({ type: 'changed' });
        expect(differences[0].name.endsWith('widget')).toBe(true);
        expect(differences[0].expected).toContain('color');
        expect(differences[0].actual).not.toContain('color');
        expect(() => assertSchemaSnapshotsEqual(expected, actual)).toThrow(SchemaSnapshotError);
    }, 240_000);

    it('leaves an ignored table and its index out', async () => {
        await chainSnapshot();

        await using('snapshot_a', [], async (dataSource) => {
            const queryRunner = dataSource.createQueryRunner();

            try {
                await queryRunner.createTable(new Table({
                    name: 'audit_log',
                    columns: [
                        {
                            name: 'id', 
                            type: 'integer', 
                            isPrimary: true, 
                        },
                        {
                            name: 'label', 
                            type: 'varchar', 
                            length: '50', 
                        },
                    ],
                }));
                await queryRunner.createIndex('audit_log', new TableIndex({ name: 'audit_log_label_idx', columnNames: ['label'] }));
            } finally {
                await queryRunner.release();
            }

            const all = await snapshot(dataSource);
            const filtered = await snapshot(dataSource, ['audit_log']);

            expect(JSON.stringify(all.objects)).toContain('audit_log_label_idx');
            expect(JSON.stringify(filtered.objects)).not.toContain('audit_log');
            expect(filtered.objects.some((object) => object.name.endsWith('widget'))).toBe(true);
        });
    }, 120_000);

    it.runIf(driver === 'postgres')('throws a SchemaSnapshotError for a missing pg_dump binary', async () => {
        await using('snapshot_a', [], async (dataSource) => {
            await expect(getSchemaSnapshot(dataSource, { command: ['/nonexistent/pg_dump'] }))
                .rejects.toBeInstanceOf(SchemaSnapshotError);
        });
    });
});
