import { describe, expect, it } from 'vitest';
import { DriverError, compareSchemaSnapshots, getSchemaSnapshot } from '../../../../../src';
import { createDataSource, createDataSourceOptions } from '../../../../data/typeorm/factory';

async function build(extra: Record<string, unknown> = {}) {
    const dataSource = createDataSource({ ...createDataSourceOptions(), ...extra } as any);

    await dataSource.initialize();
    await dataSource.synchronize();

    return dataSource;
}

describe('database/schema/snapshot/sqlite', () => {
    it('reads tables and leaves out the migrations table', async () => {
        const ds = await build();

        await ds.query('CREATE TABLE migrations (id integer)');

        const { objects } = await getSchemaSnapshot(ds);

        expect(objects.some((o) => o.kind === 'table' && o.name === 'user')).toBe(true);
        expect(objects.some((o) => o.name === 'migrations')).toBe(false);
        await ds.destroy();
    });

    it('keeps user objects whose names only resemble the sqlite_ prefix', async () => {
        const ds = await build();

        await ds.query('CREATE TABLE sqlitex (id integer)');
        await ds.query('CREATE TABLE SQLiteConfig (id integer)');
        await ds.query('CREATE INDEX sqlite1idx ON sqlitex (id)');

        const names = (await getSchemaSnapshot(ds)).objects.map((o) => o.name);

        expect(names).toEqual(expect.arrayContaining(['sqlitex', 'SQLiteConfig', 'sqlite1idx']));
        expect(names.some((n) => n.startsWith('sqlite_'))).toBe(false);
        await ds.destroy();
    });

    it('reports lowercase kinds', async () => {
        const ds = await build();
        const { objects } = await getSchemaSnapshot(ds);

        expect(objects.every((o) => o.kind === o.kind.toLowerCase())).toBe(true);
        await ds.destroy();
    });

    it('leaves out ignored tables with their indexes', async () => {
        const ds = await build();

        await ds.query('CREATE TABLE skipped (id integer)');
        await ds.query('CREATE INDEX idx_skipped ON skipped (id)');

        const all = await getSchemaSnapshot(ds);

        expect(all.objects.some((o) => o.name === 'idx_skipped')).toBe(true);

        const { objects } = await getSchemaSnapshot(ds, { ignoreTables: ['skipped'] });

        expect(objects.some((o) => o.name === 'skipped' || o.name === 'idx_skipped')).toBe(false);
        await ds.destroy();
    });

    it('compares equal for two identical sources and reports an added column', async () => {
        const a = await build();
        const b = await build();

        expect(compareSchemaSnapshots(await getSchemaSnapshot(a), await getSchemaSnapshot(b))).toEqual([]);
        await b.query('ALTER TABLE role ADD COLUMN extra_col integer');

        const diff = compareSchemaSnapshots(await getSchemaSnapshot(a), await getSchemaSnapshot(b));

        expect(diff).toHaveLength(1);
        expect(diff[0]).toMatchObject({
            kind: 'table', 
            name: 'role', 
            type: 'changed', 
        });
        await a.destroy();
        await b.destroy();
    });

    it('keeps whitespace inside string literals', async () => {
        const a = await build();
        const b = await build();

        await a.query('CREATE TABLE lit (v text DEFAULT \'a  b\')');
        await b.query('CREATE TABLE lit (v text DEFAULT \'a b\')');

        const diff = compareSchemaSnapshots(await getSchemaSnapshot(a), await getSchemaSnapshot(b));

        expect(diff).toHaveLength(1);
        expect(diff[0]).toMatchObject({
            kind: 'table', 
            name: 'lit', 
            type: 'changed', 
        });
        await a.destroy();
        await b.destroy();
    });

    it('refuses an unsupported driver before connecting', async () => {
        const ds = createDataSource({ type: 'mssql' } as any);

        await expect(getSchemaSnapshot(ds)).rejects.toBeInstanceOf(DriverError);
    });
});
