import type { QueryRunner } from 'typeorm';
import { describe, expect, it } from 'vitest';
import {
    buildSnapshotColumnStatement,
    normalizeSnapshotColumnRows,
    readSnapshotColumnTypeLabels,
    readSnapshotColumns,
    readSnapshotOnUpdateClauses,
} from '../../../../../../src/database/schema/snapshot/catalogue/columns';
import { SchemaSnapshotError } from '../../../../../../src';
import { createDataSource } from '../../../../../data/typeorm/factory';

describe('database/schema/snapshot/catalogue/columns', () => {
    it('binds the schema where the driver has schemas', () => {
        expect(buildSnapshotColumnStatement('postgres', 'app')?.parameters).toEqual(['app']);
        expect(buildSnapshotColumnStatement('cockroachdb')?.parameters).toEqual([]);
        expect(buildSnapshotColumnStatement('mssql', 'app')?.parameters).toEqual(['app']);
        expect(buildSnapshotColumnStatement('oracle')?.parameters).toEqual([]);
        expect(buildSnapshotColumnStatement('mongodb')).toBeUndefined();
    });

    it('folds oracle rows: identity and DEFAULT ON NULL, a padded expression, an invisible column', () => {
        const result = normalizeSnapshotColumnRows('oracle', [
            {
                table: 'T',
                column: 'ID',
                generated: null,
                expression: '"TEX"."ISEQ$$_1".nextval',
                identity: 'BY DEFAULT',
                defaultOnNull: 1,
            },
            {
                table: 'T',
                column: 'A',
                generated: null,
                expression: '5',
                identity: null,
                defaultOnNull: 1,
            },
            {
                table: 'T',
                column: 'V',
                generated: 'VIRTUAL',
                expression: '"A"+1 ',
                identity: null,
                defaultOnNull: 0,
                options: 'INVISIBLE',
            },
        ]).get('T');

        expect(result?.get('ID')).toEqual({
            expression: null,
            generatedType: null,
            identity: 'BY DEFAULT ON NULL',
            defaultOnNull: false,
            options: null,
        });
        expect(result?.get('A')).toEqual({
            expression: null,
            generatedType: null,
            identity: null,
            defaultOnNull: true,
            options: null,
        });
        expect(result?.get('V')).toEqual({
            expression: '"A"+1',
            generatedType: 'VIRTUAL',
            identity: null,
            defaultOnNull: false,
            options: 'INVISIBLE',
        });
    });

    it('marks the columns the server adds and leaves out the identity where it is not read', () => {
        const cockroach = normalizeSnapshotColumnRows('cockroachdb', [
            {
                table: 't',
                column: 'a',
                options: null,
                system: 0,
            },
            {
                table: 't',
                column: 'rowid',
                options: 'NOT VISIBLE',
                system: 1,
            },
        ]);

        expect(cockroach.get('t')?.get('a')?.system).toBeUndefined();
        expect(cockroach.get('t')?.get('rowid')?.system).toBe(true);

        const mssql = normalizeSnapshotColumnRows('mssql', [{
            table: 't',
            column: 'b',
            generated: 'STORED',
            expression: '([a]+(1))',
            options: 'SPARSE',
        }]);

        expect(mssql.get('t')?.get('b')).toEqual({
            expression: '([a]+(1))',
            generatedType: 'STORED',
            defaultOnNull: false,
            options: 'SPARSE',
        });
    });

    it('reads the ON UPDATE clause of each column of a cockroachdb statement', () => {
        const clauses = readSnapshotOnUpdateClauses('rvy', [
            'CREATE TABLE public.rvy (',
            '\tid INT8 NOT NULL,',
            '\ta INT8 NOT VISIBLE NULL DEFAULT 1:::INT8 ON UPDATE 2:::INT8,',
            '\t"b c" STRING NULL ON UPDATE \'x, y\':::STRING,',
            '\tCONSTRAINT rvy_pkey PRIMARY KEY (id ASC)',
            ')',
        ].join('\n'));

        expect(clauses).toEqual(new Map([['a', '2:::INT8'], ['b c', '\'x, y\':::STRING']]));
    });

    it('finds ON UPDATE outside literals and throws where a line can not be read for sure', () => {
        const read = (line: string) => readSnapshotOnUpdateClauses('t', `CREATE TABLE t (\n\t${line}\n)`);

        expect(read('a STRING NULL ON UPDATE \'x ON UPDATE y\':::STRING')).toEqual(new Map([['a', '\'x ON UPDATE y\':::STRING']]));
        expect(read('a STRING NULL DEFAULT \'d ON UPDATE\':::STRING')).toEqual(new Map());
        expect(read('a STRING NULL ON UPDATE e\'it\\\'s\':::STRING')).toEqual(new Map([['a', 'e\'it\\\'s\':::STRING']]));
        expect(() => read('a INT8 NULL DEFAULT 1 ON UPDATE 2 ON UPDATE 3')).toThrow(SchemaSnapshotError);
        expect(() => read('a STRING NULL ON UPDATE \'unterminated')).toThrow(SchemaSnapshotError);
        expect(() => read('(a) STRING ON UPDATE \'x\'')).toThrow(SchemaSnapshotError);
    });

    it('skips constraint, index and family lines, whatever their names hold', () => {
        const read = (line: string) => readSnapshotOnUpdateClauses('t', `CREATE TABLE t (\n\t${line}\n)`);

        expect(read('CONSTRAINT "owner\'s_fk" FOREIGN KEY (b) REFERENCES public.t(id) ON UPDATE CASCADE')).toEqual(new Map());
        expect(read('INDEX "it\'s" (c ASC) WHERE c > 0:::INT8')).toEqual(new Map());
        expect(read('FAMILY "fam\'s" (id, "can\'t")')).toEqual(new Map());
        expect(read('UNIQUE INDEX "u\'s" (c ASC)')).toEqual(new Map());
        // a column named like a clause keyword prints lower case
        expect(read('index INT8 NULL ON UPDATE 1:::INT8')).toEqual(new Map([['index', '1:::INT8']]));
        expect(read('inverted INT8 NULL ON UPDATE 2:::INT8')).toEqual(new Map([['inverted', '2:::INT8']]));
        // a column line which can not be read still throws
        expect(() => read('"can\'t" INT8 NULL ON UPDATE 1:::INT8')).toThrow(SchemaSnapshotError);
    });

    it('reads an array ON UPDATE expression', () => {
        const read = (line: string) => readSnapshotOnUpdateClauses('t', `CREATE TABLE t (\n\t${line}\n)`);

        expect(read('k STRING[] NULL ON UPDATE ARRAY[\'x\':::STRING]:::STRING[]'))
            .toEqual(new Map([['k', 'ARRAY[\'x\':::STRING]:::STRING[]']]));
    });

    it('does not parse the statement of a table left out', async () => {
        const statements = [
            { table: 'kept', statement: 'CREATE TABLE public.kept (\n\ta INT8 NULL ON UPDATE 1:::INT8\n)' },
            { table: 'skipped', statement: 'CREATE TABLE public.skipped (\n\t"can\'t" INT8 NULL ON UPDATE 1:::INT8\n)' },
        ];
        const runner = {
            connection: { options: { type: 'cockroachdb' } },
            async query(sql: string) {
                if (sql.includes('crdb_internal.create_statements')) {
                    return statements;
                }

                return [
                    {
                        table: 'kept',
                        column: 'a',
                        system: 0,
                    },
                    {
                        table: 'skipped',
                        column: 'can\'t',
                        system: 0,
                    },
                ];
            },
        } as unknown as QueryRunner;

        const columns = await readSnapshotColumns(runner, ['kept']);

        expect(columns?.get('kept')?.get('a')?.onUpdate).toBe('1:::INT8');
        await expect(readSnapshotColumns(runner, ['kept', 'skipped'])).rejects.toThrow(SchemaSnapshotError);
    });

    it('matches the cockroachdb shard column name literally', () => {
        expect(buildSnapshotColumnStatement('cockroachdb')?.sql).toContain('LIKE \'crdb!_internal!_%!_shard!_%\' ESCAPE \'!\'');
    });

    it('reads mysql enum and set labels in declaration order', () => {
        expect(readSnapshotColumnTypeLabels('t', 'a', 'enum(\'low\',\'high\')')).toEqual(['low', 'high']);
        expect(readSnapshotColumnTypeLabels('t', 'a', 'enum(\'high\',\'low\')')).toEqual(['high', 'low']);
        expect(readSnapshotColumnTypeLabels('t', 'a', 'enum(\'it\'\'s\',\'x,y\',\'b\\\\c\',\'p"q\',\'\')'))
            .toEqual(['it\'s', 'x,y', 'b\\c', 'p"q', '']);
        expect(readSnapshotColumnTypeLabels('t', 's', 'set(\'z\',\'a\')')).toEqual(['z', 'a']);

        for (const unreadable of ['enum(\'a\',b)', 'enum(\'a\'', 'varchar(10)', 'enum(\'a\' \'b\')']) {
            expect(() => readSnapshotColumnTypeLabels('t', 'a', unreadable)).toThrow(SchemaSnapshotError);
        }
    });

    it('keeps the enum labels in row order and reads none for another column', () => {
        const columns = normalizeSnapshotColumnRows('postgres', [
            {
                table: 't',
                column: 'a',
                labels: ['low', 'high'],
            },
            {
                table: 't',
                column: 'b',
                labels: [],
            },
        ]).get('t');

        expect(columns?.get('a')?.enum).toEqual(['low', 'high']);
        expect(columns?.get('b')?.enum).toBeNull();
        expect(normalizeSnapshotColumnRows('mysql', [{
            table: 't',
            column: 'a',
            labels: 'enum(\'b\',\'a\')',
        }]).get('t')?.get('a')?.enum)
            .toEqual(['b', 'a']);
        expect(normalizeSnapshotColumnRows('mssql', [{ table: 't', column: 'a' }]).get('t')?.get('a')).not.toHaveProperty('enum');
    });

    it('lists every better-sqlite3 column and marks a generated one', async () => {
        const dataSource = createDataSource();

        await dataSource.initialize();
        await dataSource.query('CREATE TABLE "gen" ("a" integer, "b" integer GENERATED ALWAYS AS ("a" + 1) VIRTUAL)');

        const queryRunner = dataSource.createQueryRunner();

        try {
            const columns = (await readSnapshotColumns(queryRunner, ['gen']))?.get('gen');

            expect([...(columns?.keys() ?? [])]).toEqual(['a', 'b']);
            expect(columns?.get('b')?.generatedType).toBe('VIRTUAL');
            expect(columns?.get('a')?.generatedType).toBeNull();
        } finally {
            await queryRunner.release();
            await dataSource.destroy();
        }
    });
});
