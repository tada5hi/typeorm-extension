import type { DataSource } from 'typeorm';
import { DataSource as TypeORMDataSource } from 'typeorm';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
} from 'vitest';
import { listUserTableNames } from '../../../src/database/schema/migration/tables';
import {
    createIntegrationDataSourceOptions,
    supportsSchemaMetadata,
    supportsSchemaOwnerOption,
    useIntegrationDriver,
} from '../../data/typeorm/integration';

const driver = useIntegrationDriver();

const TABLE = 'tex_tables_probe';
const OTHER_TABLE = 'tex_tables_foreign';
// oracle stores unquoted names upper case, and the schema option names the owner as stored
const OTHER_SCHEMA = driver === 'oracle' ? 'TEX_TABLES_OTHER' : 'tex_tables_other';

const lower = (names: string[]) => names.map((name) => name.toLowerCase());

describe.runIf(supportsSchemaMetadata(driver))(`src/database/schema/migration/tables (${driver})`, () => {
    const created : DataSource[] = [];

    async function open(override: Record<string, any> = {}) : Promise<DataSource> {
        const dataSource = new TypeORMDataSource(createIntegrationDataSourceOptions([], override));

        await dataSource.initialize();
        created.push(dataSource);

        return dataSource;
    }

    async function list(dataSource: DataSource) : Promise<string[]> {
        const queryRunner = dataSource.createQueryRunner();

        try {
            return lower(await listUserTableNames(queryRunner));
        } finally {
            await queryRunner.release();
        }
    }

    async function dropOtherSchema(dataSource: DataSource) {
        if (driver === 'oracle') {
            const rows = await dataSource.query('SELECT username FROM all_users WHERE username = :0', [OTHER_SCHEMA]);

            if (rows.length > 0) {
                await dataSource.query(`DROP USER ${OTHER_SCHEMA} CASCADE`);
            }

            return;
        }

        await dataSource.query(`DROP SCHEMA IF EXISTS ${OTHER_SCHEMA} CASCADE`);
    }

    async function cleanup() {
        const dataSource = await open();
        const queryRunner = dataSource.createQueryRunner();

        try {
            // typeorm looks the name up as given, oracle stores it upper case
            await queryRunner.dropTable(driver === 'oracle' ? TABLE.toUpperCase() : TABLE, true);

            if (supportsSchemaOwnerOption(driver)) {
                await dropOtherSchema(dataSource);
            }
        } finally {
            await queryRunner.release();
        }
    }

    beforeEach(async () => {
        await cleanup();
    });

    afterEach(async () => {
        try {
            await cleanup();
        } finally {
            for (const item of created.splice(0)) {
                if (item.isInitialized) {
                    await item.destroy();
                }
            }
        }
    });

    it('lists a created table and forgets a dropped one', async () => {
        const dataSource = await open();

        await dataSource.query(`CREATE TABLE ${TABLE} (id INTEGER PRIMARY KEY)`);

        expect(await list(dataSource)).toContain(TABLE);

        // without PURGE, oracle moves the table to the recycle bin, where the catalogue still lists it
        await dataSource.query(`DROP TABLE ${TABLE}`);

        const listed = await list(dataSource);

        expect(listed).not.toContain(TABLE);
        expect(listed.filter((name) => name.startsWith('bin$'))).toEqual([]);
    });

    it.runIf(supportsSchemaOwnerOption(driver))('reads the configured schema, not the connecting one', async () => {
        const dataSource = await open();

        await dropOtherSchema(dataSource);

        if (driver === 'oracle') {
            await dataSource.query(`CREATE USER ${OTHER_SCHEMA} IDENTIFIED BY "Other12345" QUOTA UNLIMITED ON USERS`);
        } else {
            await dataSource.query(`CREATE SCHEMA ${OTHER_SCHEMA}`);
        }

        await dataSource.query(`CREATE TABLE ${OTHER_SCHEMA}.${OTHER_TABLE} (id INTEGER PRIMARY KEY)`);
        await dataSource.query(`CREATE TABLE ${TABLE} (id INTEGER PRIMARY KEY)`);

        expect(await list(dataSource)).not.toContain(OTHER_TABLE);

        const other = await open({ schema: OTHER_SCHEMA });
        const listed = await list(other);

        expect(listed).toEqual([OTHER_TABLE]);
    });
});
