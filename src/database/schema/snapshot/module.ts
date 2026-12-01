import type { DataSource, DataSourceOptions, QueryRunner } from 'typeorm';
import { InstanceChecker } from 'typeorm';
import { DriverError } from '../../../errors/driver';
import { SchemaSnapshotError } from '../../../errors/schema-snapshot';
import { useInitializedDataSource } from '../utils';
import { buildExcludedPredicate, sortSnapshotObjects } from './normalize';
import { readSnapshotOwnSchema, stripSnapshotOwnQualifier } from './qualifier';
import { READERS } from './readers';
import { withSnapshotSearchPath } from './search-path';
import type { SchemaSnapshot, SchemaSnapshotOptions, SnapshotReader } from './types';

/**
 * The query runners a snapshot reads through right now: a runner is one session.
 */
const busy = new WeakSet<QueryRunner>();

async function readSnapshot(
    dataSource: DataSource,
    queryRunner: QueryRunner,
    reader: SnapshotReader,
    ignoreTables: string[],
): Promise<SchemaSnapshot> {
    const { options } = dataSource;
    const schema = await readSnapshotOwnSchema(queryRunner);

    if (!schema) {
        throw SchemaSnapshotError.notReadable('schema', `the ${options.type} session has no current schema`);
    }

    const isExcluded = buildExcludedPredicate([
        options.migrationsTableName ?? 'migrations',
        (options as { metadataTableName?: string }).metadataTableName ?? 'typeorm_metadata',
        ...ignoreTables,
    ], options.type);

    // postgres prints objects outside the search path qualified: pin it to the target schema
    const objects = await withSnapshotSearchPath(queryRunner, schema, () => reader({
        queryRunner,
        schema,
        isExcluded,
    }));

    return {
        // better-sqlite3 keeps the text as written: a `main.` there is the user's own; a comment
        // is free text, not an expression
        objects: sortSnapshotObjects(objects.map((object) => (options.type === 'better-sqlite3' || object.kind === 'comment' ? object : {
            ...object,
            definition: stripSnapshotOwnQualifier(object.definition, schema, options.type),
        }))),
    };
}

/**
 * Run a clean-up step; its error is swallowed after a failed read, which then surfaces instead.
 */
async function cleanUp(step: () => Promise<void>, failed: boolean): Promise<void> {
    try {
        await step();
    } catch (error) {
        if (!failed) {
            throw error;
        }
    }
}

/**
 * Read a normalized description of the database schema: every table, column, index,
 * constraint, comment, view, trigger, rule, policy, routine, sequence, user-defined type,
 * collation and extension, as the database's own catalogue defines it. Nothing is written: a
 * data source built from options has `synchronize`, `migrationsRun` and `dropSchema` disabled,
 * and an uninitialized DataSource with any of them enabled is inspected through an own instance
 * (see `getSchemaDrift`). The migrations and metadata tables are left out, with everything that
 * belongs to them.
 *
 * @throws DriverError for a driver without a catalogue reader (supported: postgres, cockroachdb,
 * mysql, mariadb, better-sqlite3, mssql, oracle), before connecting.
 * @throws SchemaSnapshotError when an object kind can not be read on the server, or the query
 * runner already reads a snapshot.
 *
 * @experimental The schema snapshot API may change in a minor release.
 */
export async function getSchemaSnapshot(
    input: DataSource | DataSourceOptions,
    options: SchemaSnapshotOptions = {},
): Promise<SchemaSnapshot> {
    const { type } = InstanceChecker.isDataSource(input) ? input.options : input;
    const reader = READERS[type];

    if (!reader) {
        throw DriverError.notSupported(type);
    }

    const { dataSource, owned } = await useInitializedDataSource(input, {
        synchronize: false,
        migrationsRun: false,
        dropSchema: false,
    });

    let queryRunner: QueryRunner | undefined;
    let failed = false;

    try {
        queryRunner = options.queryRunner ?? dataSource.createQueryRunner();

        // a second read would interleave with the first in the one session
        if (busy.has(queryRunner)) {
            throw SchemaSnapshotError.queryRunnerInUse();
        }

        busy.add(queryRunner);

        try {
            return await readSnapshot(dataSource, queryRunner, reader, options.ignoreTables ?? []);
        } finally {
            busy.delete(queryRunner);
        }
    } catch (error) {
        failed = true;

        throw error;
    } finally {
        try {
            if (!options.queryRunner && queryRunner) {
                await cleanUp(queryRunner.release.bind(queryRunner), failed);
            }
        } finally {
            if (owned) {
                await cleanUp(dataSource.destroy.bind(dataSource), failed);
            }
        }
    }
}
