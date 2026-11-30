import { DataSource } from 'typeorm';
import {
    afterAll,
    describe,
    expect,
    it,
} from 'vitest';
import type { SchemaSnapshot } from '../../../src';
import { compareSchemaSnapshots, getSchemaSnapshot } from '../../../src';
import type { IntegrationDriver } from '../../data/typeorm/integration';
import {
    createIntegrationDataSourceOptions,
    supportsSchemaSnapshot,
    useIntegrationDriver,
} from '../../data/typeorm/integration';
import { SNAPSHOT_PROBES } from '../../data/typeorm/snapshot-probes';

const driver = useIntegrationDriver();

const SCOPE = 'snapshot_probe';

/**
 * An empty schema (mysql, mariadb, mssql: database; oracle: user) for one probe script: `drop`
 * runs tolerantly and `create` after it, both as the configured user; the script then runs
 * with `options` on one query runner, after `session`, and the snapshot reads through it.
 */
type ProbeScope = {
    drop: string[],
    create: string[],
    options: Record<string, unknown>,
    session: string[],
};

const POSTGRES_SCOPE: ProbeScope = {
    drop: [`DROP SCHEMA IF EXISTS ${SCOPE} CASCADE`],
    create: [`CREATE SCHEMA ${SCOPE}`],
    options: { schema: SCOPE },
    session: [`SET search_path TO ${SCOPE}`],
};

const MYSQL_SCOPE: ProbeScope = {
    drop: [`DROP DATABASE IF EXISTS ${SCOPE}`],
    create: [`CREATE DATABASE ${SCOPE}`],
    options: {},
    session: [`USE ${SCOPE}`],
};

const SCOPES: Record<Exclude<IntegrationDriver, 'mongodb'>, ProbeScope> = {
    postgres: POSTGRES_SCOPE,
    cockroachdb: POSTGRES_SCOPE,
    mysql: MYSQL_SCOPE,
    mariadb: MYSQL_SCOPE,
    // a mssql query runner keeps no session outside a transaction: connect to the database
    mssql: {
        drop: [`DROP DATABASE IF EXISTS ${SCOPE}`],
        create: [`CREATE DATABASE ${SCOPE}`],
        options: { database: SCOPE },
        session: [],
    },
    // the snapshot reads the objects of the session user
    oracle: {
        drop: [`DROP USER ${SCOPE} CASCADE`],
        create: [
            `CREATE USER ${SCOPE} IDENTIFIED BY "Snapshot1" QUOTA UNLIMITED ON users`,
            `GRANT CREATE SESSION, CREATE TABLE, CREATE VIEW, CREATE SEQUENCE, CREATE PROCEDURE, CREATE TRIGGER, CREATE TYPE TO ${SCOPE}`,
        ],
        options: { username: SCOPE, password: 'Snapshot1' },
        session: [],
    },
};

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

/**
 * Run a probe script in an empty scope and snapshot it.
 */
async function build(scope: ProbeScope, statements: string[]): Promise<SchemaSnapshot> {
    await admin(scope.drop, true);
    await admin(scope.create, false);

    const dataSource = new DataSource(createIntegrationDataSourceOptions([], scope.options));

    await dataSource.initialize();

    const queryRunner = dataSource.createQueryRunner();

    try {
        for (const statement of [...scope.session, ...statements]) {
            await queryRunner.query(statement);
        }

        return await getSchemaSnapshot(dataSource, { queryRunner });
    } finally {
        try {
            await queryRunner.release();
        } finally {
            await dataSource.destroy();
        }
    }
}

describe.runIf(supportsSchemaSnapshot(driver))(`src/database/schema/snapshot (${driver})`, () => {
    // the A/B/C recipe: A runs the legacy chain, B the baseline, C the chain and then adopts the baseline
    it.todo('chain and baseline produce equal snapshots');
    it.todo('reports an expression index missing from the baseline');
    it.todo('adoption keeps the snapshot and adds one marker');

    describe('probes', () => {
        // the body runs for a skipped suite too, without a driver
        const key = driver === 'mongodb' ? undefined : driver;
        const probes = key ? SNAPSHOT_PROBES[key] : [];

        afterAll(async () => {
            if (key && probes.length > 0) {
                await admin(SCOPES[key].drop, true);
            }
        });

        for (const probe of probes) {
            it(probe.name, async () => {
                const scope = SCOPES[key as keyof typeof SCOPES];
                const a = await build(scope, probe.a);
                const b = await build(scope, probe.b);
                const differences = compareSchemaSnapshots(a, b);

                if (probe.equal) {
                    expect(differences).toEqual([]);
                } else {
                    expect(differences).not.toEqual([]);
                }
            });
        }
    });
});
