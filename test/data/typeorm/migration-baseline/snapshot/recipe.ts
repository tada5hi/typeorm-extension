import type { DataSource } from 'typeorm';
import type { SchemaSnapshot } from '../../../../../src';
import { getSchemaSnapshot, runDatabaseMigrations } from '../../../../../src';
import { GadgetBaseline1710000000003 } from './baseline';
import { AddGadgetLabelIndex1710000000002 } from './legacy/add-gadget-label-index';
import { CreateGadget1710000000001 } from './legacy/create-gadget';

export const GADGET_CHAIN = [CreateGadget1710000000001, AddGadgetLabelIndex1710000000002];

/**
 * An initialized data source with these migrations, on the database the caller prepared.
 */
export type GadgetOpen = (migrations: any[]) => Promise<DataSource>;

async function using<T>(dataSource: DataSource, fn: (dataSource: DataSource) => Promise<T>): Promise<T> {
    try {
        return await fn(dataSource);
    } finally {
        await dataSource.destroy();
    }
}

/**
 * Database A: the legacy chain, run by the plain typeorm runner.
 */
export async function snapshotGadgetChain(open: GadgetOpen): Promise<SchemaSnapshot> {
    return using(await open(GADGET_CHAIN), async (dataSource) => {
        await dataSource.runMigrations();

        return getSchemaSnapshot(dataSource);
    });
}

/**
 * Database B: a fresh install from a baseline.
 */
export async function snapshotGadgetInstall(open: GadgetOpen, baseline: any): Promise<SchemaSnapshot> {
    return using(await open([baseline]), async (dataSource) => {
        await runDatabaseMigrations(dataSource);

        return getSchemaSnapshot(dataSource);
    });
}

/**
 * Database C: the legacy chain, then the runner adopts the baseline. Returns the snapshot and
 * the names recorded in the migrations table.
 */
export async function snapshotGadgetAdoption(open: GadgetOpen): Promise<{ snapshot: SchemaSnapshot, names: string[] }> {
    await using(await open(GADGET_CHAIN), (dataSource) => dataSource.runMigrations());

    return using(await open([GadgetBaseline1710000000003]), async (dataSource) => {
        await runDatabaseMigrations(dataSource);

        const escape = (name: string) => dataSource.driver.escape(name);
        const rows: { name: string }[] = await dataSource.query(
            `SELECT ${escape('name')} AS ${escape('name')} FROM ${escape('migrations')} ORDER BY ${escape('id')}`,
        );

        return {
            snapshot: await getSchemaSnapshot(dataSource),
            names: rows.map((row) => row.name),
        };
    });
}
