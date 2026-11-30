import { describe, expect, it } from 'vitest';
import {
    buildSnapshotKeyStatement,
    normalizeSnapshotKeyRows,
    readSnapshotKeys,
} from '../../../../../../src/database/schema/snapshot/catalogue/keys';
import { createDataSource } from '../../../../../data/typeorm/factory';

describe('database/schema/snapshot/catalogue/keys', () => {
    it('reads postgres keys in conkey order and binds the schema', () => {
        const bound = buildSnapshotKeyStatement('postgres', 'app');

        expect(bound?.sql).toContain('unnest(c.conkey) WITH ORDINALITY');
        expect(bound?.sql).toContain('ORDER BY k.ord');
        expect(bound?.sql).toContain('pg_get_constraintdef(c.oid) AS "definition"');
        expect(bound?.sql).toContain('c.contype IN (\'p\', \'u\', \'f\', \'c\', \'x\')');
        expect(bound?.sql).toContain('n.nspname = $1');
        expect(bound?.parameters).toEqual(['app']);
        expect(buildSnapshotKeyStatement('postgres')?.sql).toContain('current_schema()');
    });

    it('takes the index definition of a cockroachdb unique, without its qualifier', () => {
        expect(buildSnapshotKeyStatement('cockroachdb')?.sql).toContain('pg_get_indexdef(c.conindid)');
        expect(buildSnapshotKeyStatement('postgres')?.sql).not.toContain('pg_get_indexdef');

        const keys = normalizeSnapshotKeyRows([{
            table: 't',
            name: 'u',
            kind: 'u',
            columns: [],
            definition: 'CREATE UNIQUE INDEX u ON defaultdb.public.t USING btree (lower(a) ASC) STORING (b) NOT VISIBLE',
            deferrable: null,
        }]);

        expect(keys.get('t')?.definitions.get('u')).toBe('CREATE UNIQUE INDEX u ON t USING btree (lower(a) ASC) STORING (b) NOT VISIBLE');
        expect(keys.get('t')?.uniques.get('u')?.columns).toEqual([]);
    });

    it('reads the mysql and mariadb primary key in seq_in_index order', () => {
        for (const type of ['mysql', 'mariadb'] as const) {
            const statement = buildSnapshotKeyStatement(type);

            expect(statement?.sql).toContain('index_name = \'PRIMARY\'');
            expect(statement?.sql).toContain('ORDER BY table_name, seq_in_index');
        }
    });

    it('returns undefined for a driver without a key reader', async () => {
        expect(buildSnapshotKeyStatement('better-sqlite3')).toBeUndefined();
        expect(buildSnapshotKeyStatement('mssql')).toBeUndefined();

        const dataSource = createDataSource();

        await dataSource.initialize();

        const queryRunner = dataSource.createQueryRunner();

        try {
            expect(await readSnapshotKeys(queryRunner, ['user'])).toBeUndefined();
        } finally {
            await queryRunner.release();
            await dataSource.destroy();
        }
    });

    it('reads postgres constraint rows with column lists and definitions', () => {
        const keys = normalizeSnapshotKeyRows([
            {
                table: 't',
                name: 'PK_t',
                kind: 'p',
                columns: ['b', 'a'],
                definition: 'PRIMARY KEY (b, a)',
                deferrable: null,
            },
            {
                table: 't',
                name: 'UQ_t',
                kind: 'u',
                columns: ['c'],
                definition: 'UNIQUE NULLS NOT DISTINCT (c)',
                deferrable: null,
            },
            {
                table: 't',
                name: 'FK_t',
                kind: 'f',
                columns: ['r'],
                definition: 'FOREIGN KEY (r) REFERENCES role(id) MATCH FULL',
                deferrable: null,
            },
            {
                table: 't',
                name: 'CHK_t',
                kind: 'c',
                columns: [],
                definition: 'CHECK ((c > 0)) NOT VALID',
                deferrable: null,
            },
        ]);
        const t = keys.get('t');

        expect(t?.primary?.columns).toEqual(['b', 'a']);
        expect(t?.uniques.get('UQ_t')?.columns).toEqual(['c']);
        expect([...(t?.uniques.keys() ?? [])]).toEqual(['UQ_t']);
        expect(Object.fromEntries(t?.definitions ?? [])).toEqual({
            PK_t: 'PRIMARY KEY (b, a)',
            UQ_t: 'UNIQUE NULLS NOT DISTINCT (c)',
            FK_t: 'FOREIGN KEY (r) REFERENCES role(id) MATCH FULL',
            CHK_t: 'CHECK ((c > 0)) NOT VALID',
        });
    });

    it('records the direction of mysql primary key parts, ascending implicit or explicit alike', () => {
        const definition = (descending: (number | string | null | undefined)[]) => normalizeSnapshotKeyRows(descending.map((value, i) => ({
            table: 't',
            name: 'PRIMARY',
            kind: 'p',
            column: ['a', 'b'][i],
            descending: value,
        }))).get('t')?.definitions.get('PRIMARY');

        expect(definition([0, 0])).toBe('PRIMARY KEY (a, b)');
        expect(definition([undefined, null])).toBe('PRIMARY KEY (a, b)');
        expect(definition([1, 0])).toBe('PRIMARY KEY (a DESC, b)');
        expect(definition(['1', 0])).toBe('PRIMARY KEY (a DESC, b)');
        expect(buildSnapshotKeyStatement('mysql')?.sql).toContain('CASE WHEN collation = \'D\' THEN 1 ELSE 0 END AS `descending`');
    });

    it('keeps the row order of the key columns', () => {
        const keys = normalizeSnapshotKeyRows([
            {
                table: 't',
                name: 'PK_t',
                kind: 'p',
                column: 'b',
                deferrable: null,
            },
            {
                table: 't',
                name: 'PK_t',
                kind: 'p',
                column: 'a',
                deferrable: null,
            },
            {
                table: 't',
                name: 'UQ_t',
                kind: 'u',
                column: 'd',
                deferrable: 'INITIALLY DEFERRED',
            },
            {
                table: 't',
                name: 'UQ_t',
                kind: 'u',
                column: 'c',
                deferrable: 'INITIALLY DEFERRED',
            },
            {
                table: 'u',
                name: 'PRIMARY',
                kind: 'p',
                column: 'id',
            },
        ]);

        expect(keys.get('t')?.primary).toEqual({
            name: 'PK_t',
            columns: ['b', 'a'],
            deferrable: null,
        });
        expect(keys.get('t')?.uniques.get('UQ_t')).toEqual({
            name: 'UQ_t',
            columns: ['d', 'c'],
            deferrable: 'INITIALLY DEFERRED',
        });
        expect(keys.get('u')?.primary?.columns).toEqual(['id']);
        expect(keys.get('u')?.uniques.size).toBe(0);
    });
});
