import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import type { DataSourceOptions } from 'typeorm';
import {
    afterAll,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
} from 'vitest';
import {
    checkDatabase,
    createDatabase,
    dropDatabase,
    hasDatabase,
} from '../../../src';
import { MySQLConnectionFactory } from '../../../src/database/adapters';
import { buildConnectionParams } from '../../../src/database/core';
import { Role } from '../../data/entity/role';
import { User } from '../../data/entity/user';
import {
    createIntegrationDataSourceOptions,
    supportsDatabaseCharset,
    supportsDatabaseDrop,
    supportsDatabaseExistenceCheck,
    supportsSchemaMetadata,
    useIntegrationDriver,
} from '../../data/typeorm/integration';

const driver = useIntegrationDriver();

/**
 * Exercises src/database/adapters against a real server — the native client
 * glue is the one part of the create/drop path the default suite can only fake.
 */
describe.runIf(driver && supportsDatabaseDrop(driver))(`src/database/methods (${driver})`, () => {
    // vitest evaluates the body of a skipped suite, so the options have to be built
    // in a hook. createIntegrationDataSourceOptions throws without a configured driver.
    let options : DataSourceOptions;

    beforeAll(() => {
        // mongodb has no relational schema, so the fixtures do not apply to it
        const entities = supportsSchemaMetadata(driver) ? [User, Role] : [];

        options = createIntegrationDataSourceOptions(entities, { database: 'typeorm_extension_integration' });
    });

    afterAll(async () => {
        await dropDatabase({
            options,
            ifExist: true,
        });
    });

    it('should create and drop a database', async () => {
        await dropDatabase({
            options,
            ifExist: true,
        });

        await createDatabase({
            options,
            ifNotExist: true,
            synchronize: supportsSchemaMetadata(driver),
        });

        expect(await checkDatabase({ options })).toMatchObject({
            exists: true,
            schema: true,
        });
        expect(await hasDatabase({ options })).toBe(true);

        await dropDatabase({
            options,
            ifExist: true,
        });

        if (!supportsDatabaseExistenceCheck(driver)) {
            return;
        }

        expect(await checkDatabase({ options })).toMatchObject({ exists: false });
        expect(await hasDatabase({ options })).toBe(false);
    });

    it('should be idempotent', async () => {
        await createDatabase({
            options,
            ifNotExist: true,
            synchronize: false,
        });

        await createDatabase({
            options,
            ifNotExist: true,
            synchronize: false,
        });

        await dropDatabase({
            options,
            ifExist: true,
        });

        await dropDatabase({
            options,
            ifExist: true,
        });
    });

    it.runIf(supportsDatabaseCharset(driver))('should create a database with a plain character set name', async () => {
        const database = 'typeorm_extension_integration_charset';
        const charsetOptions = createIntegrationDataSourceOptions([], { database, charset: 'utf8mb4' });

        await dropDatabase({ options: charsetOptions, ifExist: true });

        try {
            await createDatabase({
                options: charsetOptions,
                ifNotExist: true,
                synchronize: false,
            });

            const dataSource = new DataSource(charsetOptions);

            await dataSource.initialize();

            try {
                const rows = await dataSource.query(
                    'SELECT DEFAULT_CHARACTER_SET_NAME AS `value` FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?',
                    [database],
                );

                expect(rows[0].value).toEqual('utf8mb4');
            } finally {
                await dataSource.destroy();
            }
        } finally {
            await dropDatabase({ options: charsetOptions, ifExist: true });
        }
    });
});

/**
 * A new account has no entry in the server's caching_sha2_password cache, so
 * its first login needs the full exchange: over plain TCP mysql2 (3.26+) then
 * refuses to fetch the server's RSA key and closes the connection.
 * mariadb has no caching_sha2_password.
 */
describe.runIf(driver === 'mysql')('src/database/methods authentication (mysql)', () => {
    const username = 'typeorm_extension_auth';
    const database = 'typeorm_extension_auth';
    const password = randomUUID();

    let dataSource : DataSource;

    beforeAll(async () => {
        dataSource = new DataSource(createIntegrationDataSourceOptions());
        await dataSource.initialize();
    });

    beforeEach(async () => {
        await dataSource.query(`DROP USER IF EXISTS '${username}'@'%'`);
        await dataSource.query(`CREATE USER '${username}'@'%' IDENTIFIED WITH caching_sha2_password BY '${password}'`);
        await dataSource.query(`GRANT ALL ON \`${database}\`.* TO '${username}'@'%'`);
    });

    afterAll(async () => {
        if (!dataSource?.isInitialized) {
            return;
        }

        await dataSource.query(`DROP DATABASE IF EXISTS \`${database}\``);
        await dataSource.query(`DROP USER IF EXISTS '${username}'@'%'`);
        await dataSource.destroy();
    });

    function createOptions(extra: Record<string, unknown> = {}) {
        return createIntegrationDataSourceOptions([], {
            username,
            password,
            database,
            extra,
        });
    }

    it('should report the error which closed the connection', async () => {
        const options = createOptions();

        await expect(createDatabase({
            options,
            ifNotExist: true,
            synchronize: false,
        })).rejects.toMatchObject({ code: 'PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED' });

        await expect(dropDatabase({
            options,
            ifExist: true,
        })).rejects.toMatchObject({ code: 'PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED' });
    });

    it('should close a connection the driver has already closed', async () => {
        const options = createOptions();
        const connection = new MySQLConnectionFactory(options, buildConnectionParams(options)).create();

        await expect(connection.execute('SELECT 1')).rejects.toThrow();
        await expect(connection.close()).resolves.toBeUndefined();
    });

    it('should log in with a pinned server key', async () => {
        const [row] = await dataSource.query('SHOW STATUS LIKE \'Caching_sha2_password_rsa_public_key\'');

        await createDatabase({
            options: createOptions({ serverPublicKey: row.Value }),
            ifNotExist: true,
            synchronize: false,
        });

        const rows = await dataSource.query('SHOW DATABASES LIKE ?', [database]);

        expect(rows).toHaveLength(1);
    });
});
