import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DataSource } from 'typeorm';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
} from 'vitest';
import { assertSchemaSnapshotsEqual, compareSchemaSnapshots } from '../../../../../src';
import { GadgetBaseline1710000000003 } from '../../../../data/typeorm/migration-baseline/snapshot/baseline';
import { GadgetBaselineWithoutIndex1710000000003 } from '../../../../data/typeorm/migration-baseline/snapshot/baseline-without-index';
import {
    GADGET_CHAIN,
    snapshotGadgetAdoption,
    snapshotGadgetChain,
    snapshotGadgetInstall,
} from '../../../../data/typeorm/migration-baseline/snapshot/recipe';
import { GADGET_LABEL_INDEX, GADGET_TABLE } from '../../../../data/typeorm/migration-baseline/snapshot/schema';

// the A/B/C recipe on better-sqlite3 (the integration spec runs it on every server): a file,
// since the adoption opens the database a second time
describe('database/schema/snapshot (baseline recipe)', () => {
    let directory: string;
    let database: string;

    async function reset() {
        await fs.rm(database, { force: true });
    }

    async function open(migrations: any[]) {
        const dataSource = new DataSource({
            type: 'better-sqlite3',
            database,
            migrations,
        });

        await dataSource.initialize();

        return dataSource;
    }

    beforeEach(async () => {
        directory = await fs.mkdtemp(path.join(os.tmpdir(), 'snapshot-recipe-'));
        database = path.join(directory, 'db.sqlite');
    });

    afterEach(async () => {
        await fs.rm(directory, { recursive: true, force: true });
    });

    it('chain and baseline produce equal snapshots', async () => {
        const expected = await snapshotGadgetChain(open);

        expect(expected.objects).toContainEqual(expect.objectContaining({
            kind: 'index',
            table: GADGET_TABLE,
            name: GADGET_LABEL_INDEX,
        }));

        await reset();

        const actual = await snapshotGadgetInstall(open, GadgetBaseline1710000000003);

        expect(compareSchemaSnapshots(expected, actual)).toEqual([]);
        expect(() => assertSchemaSnapshotsEqual(expected, actual)).not.toThrow();
    });

    it('reports a hand-written index missing from the baseline', async () => {
        const expected = await snapshotGadgetChain(open);

        await reset();

        expect(compareSchemaSnapshots(expected, await snapshotGadgetInstall(open, GadgetBaselineWithoutIndex1710000000003))).toEqual([{
            kind: 'index',
            table: GADGET_TABLE,
            name: GADGET_LABEL_INDEX,
            type: 'missing',
            expected: expect.any(String),
        }]);
    });

    it('adoption keeps the snapshot and adds one marker', async () => {
        const expected = await snapshotGadgetChain(open);

        await reset();

        const { snapshot, names } = await snapshotGadgetAdoption(open);

        expect(compareSchemaSnapshots(expected, snapshot)).toEqual([]);
        expect(names).toEqual([...GADGET_CHAIN.map((migration) => migration.name), GadgetBaseline1710000000003.name]);
    });
});
