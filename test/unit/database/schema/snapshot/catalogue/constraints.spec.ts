import type { QueryRunner } from 'typeorm';
import { describe, expect, it } from 'vitest';
import { SchemaSnapshotError } from '../../../../../../src';
import {
    buildSnapshotConstraintStatement,
    normalizeSnapshotConstraintRows,
    readSnapshotConstraints,
    readsSnapshotConstraintParts,
    withSnapshotFullConditions,
} from '../../../../../../src/database/schema/snapshot/catalogue/constraints';
import { createDataSource } from '../../../../../data/typeorm/factory';

describe('database/schema/snapshot/catalogue/constraints', () => {
    it('names the parts each driver reader replaces', () => {
        expect(readsSnapshotConstraintParts('mssql')).toEqual(['primaryKey', 'uniques', 'checks', 'foreignKeys']);
        expect(readsSnapshotConstraintParts('oracle')).toEqual(['primaryKey', 'uniques', 'checks', 'foreignKeys']);
        expect(readsSnapshotConstraintParts('mysql')).toEqual(['checks']);
        expect(readsSnapshotConstraintParts('mariadb')).toEqual(['checks']);
        expect(readsSnapshotConstraintParts('postgres')).toEqual([]);
    });

    it('reads mysql and mariadb checks only where the server has them', () => {
        expect(buildSnapshotConstraintStatement('mysql', undefined, new Set())).toBeUndefined();
        expect(buildSnapshotConstraintStatement('mariadb', undefined, new Set(['CHECK_CLAUSE']))).toBeUndefined();
        expect(buildSnapshotConstraintStatement('mariadb', undefined, new Set(['CHECK_CLAUSE', 'TABLE_NAME']))).toBeDefined();
        expect(buildSnapshotConstraintStatement('mysql', undefined, new Set(['CHECK_CLAUSE']))).toBeDefined();
    });

    it('refuses a mariadb server which does not list its checks with their table', async () => {
        const queryRunner = {
            connection: { options: { type: 'mariadb' } },
            query: async () => [{ name: 'CONSTRAINT_NAME' }, { name: 'CHECK_CLAUSE' }],
        } as unknown as QueryRunner;

        await expect(readSnapshotConstraints(queryRunner, ['t'])).rejects.toThrow(SchemaSnapshotError);
    });

    it('binds the mssql schema and returns undefined for a driver without a reader', async () => {
        expect(buildSnapshotConstraintStatement('mssql', 'app')?.parameters).toEqual(['app']);
        expect(buildSnapshotConstraintStatement('mssql')?.parameters).toEqual([]);

        for (const type of ['postgres', 'cockroachdb', 'better-sqlite3'] as const) {
            expect(buildSnapshotConstraintStatement(type)).toBeUndefined();
        }

        const dataSource = createDataSource();

        await dataSource.initialize();

        const queryRunner = dataSource.createQueryRunner();

        try {
            expect(await readSnapshotConstraints(queryRunner, ['user'])).toBeUndefined();
        } finally {
            await queryRunner.release();
            await dataSource.destroy();
        }
    });

    it('folds a mysql check with its enforcement and an oracle key with its index and RELY', () => {
        const result = normalizeSnapshotConstraintRows([
            {
                table: 't',
                name: 'ck',
                kind: 'c',
                expression: '(`a` > 0)',
                options: 'NOT ENFORCED',
            },
            {
                table: 'T',
                name: 'UQ',
                kind: 'u',
                system: 0,
                column: 'A',
                options: 'USING INDEX IX NONUNIQUE RELY',
            },
        ]);

        expect(result.get('t')?.checks).toEqual([{
            name: 'ck',
            expression: '(`a` > 0)',
            definition: 'CHECK ((`a` > 0)) NOT ENFORCED',
        }]);
        expect(result.get('T')?.uniques).toEqual([{
            name: 'UQ',
            columns: ['A'],
            deferrable: null,
            definition: 'UNIQUE (A) USING INDEX IX NONUNIQUE RELY',
        }]);
    });

    it('folds key rows in key order and leaves out a generated name', () => {
        const result = normalizeSnapshotConstraintRows([
            {
                table: 't',
                name: 'PK__t__3BD0198E',
                kind: 'p',
                system: 1,
                column: 'b',
                descending: 0,
                options: 'CLUSTERED',
            },
            {
                table: 't',
                name: 'PK__t__3BD0198E',
                kind: 'p',
                system: 1,
                column: 'a',
                descending: 1,
                options: 'CLUSTERED',
            },
            {
                table: 't',
                name: 'UQ_t_c',
                kind: 'u',
                system: 0,
                column: 'c',
                options: 'NONCLUSTERED',
            },
        ]);

        expect(result.get('t')).toEqual({
            primaryKey: {
                columns: ['b', 'a'],
                deferrable: null,
                definition: 'PRIMARY KEY (b, a DESC) CLUSTERED',
            },
            uniques: [{
                name: 'UQ_t_c',
                columns: ['c'],
                deferrable: null,
                definition: 'UNIQUE (c) NONCLUSTERED',
            }],
            checks: [],
            foreignKeys: [],
        });
    });

    it('folds foreign key and check rows with their actions and states', () => {
        const result = normalizeSnapshotConstraintRows([
            {
                table: 'T',
                name: 'FK_T',
                kind: 'f',
                system: 0,
                column: 'A',
                referencedTable: 'P',
                referencedColumn: 'X',
                onDelete: 'SET_NULL',
                onUpdate: 'NO_ACTION',
                options: 'NOT TRUSTED',
            },
            {
                table: 'T',
                name: 'FK_T',
                kind: 'f',
                system: 0,
                column: 'B',
                referencedTable: 'P',
                referencedColumn: 'Y',
                onDelete: 'SET_NULL',
                onUpdate: 'NO_ACTION',
                options: 'NOT TRUSTED',
            },
            {
                table: 'T',
                name: 'SYS_C0001',
                kind: 'f',
                system: 1,
                column: 'A',
                referencedTable: 'P',
                referencedColumn: 'X',
                onDelete: 'CASCADE',
                deferrable: 'INITIALLY DEFERRED',
            },
            {
                table: 'T',
                name: 'SYS_C0002',
                kind: 'c',
                system: 1,
                expression: 'a > 0',
                options: 'DISABLE NOVALIDATE',
            },
        ]);

        expect(result.get('T')).toEqual({
            primaryKey: null,
            uniques: [],
            checks: [{
                expression: 'a > 0',
                definition: 'CHECK (a > 0) DISABLE NOVALIDATE',
            }],
            foreignKeys: [
                {
                    name: 'FK_T',
                    columns: ['A', 'B'],
                    referencedTable: 'P',
                    referencedColumns: ['X', 'Y'],
                    onDelete: 'SET NULL',
                    onUpdate: 'NO ACTION',
                    deferrable: null,
                    definition: 'FOREIGN KEY (A, B) REFERENCES P (X, Y) ON DELETE SET NULL ON UPDATE NO ACTION NOT TRUSTED',
                },
                {
                    columns: ['A'],
                    referencedTable: 'P',
                    referencedColumns: ['X'],
                    onDelete: 'CASCADE',
                    onUpdate: 'NO ACTION',
                    deferrable: 'INITIALLY DEFERRED',
                    definition: 'FOREIGN KEY (A) REFERENCES P (X) ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED',
                },
            ],
        });
    });
});

describe('database/schema/snapshot/catalogue/constraints (foreign key targets and oracle conditions)', () => {
    const foreignKey = (referencedSchema: string | null) => normalizeSnapshotConstraintRows([{
        table: 'child',
        name: 'FK_child',
        kind: 'f',
        system: 0,
        column: 'p',
        referencedTable: 'parent',
        referencedSchema,
        referencedColumn: 'id',
        onDelete: 'NO_ACTION',
        onUpdate: 'NO_ACTION',
    }]).get('child')?.foreignKeys[0];

    it('names the schema of a referenced table outside the own one, and keeps the table unqualified', () => {
        expect(foreignKey(null)?.definition).toBe('FOREIGN KEY (p) REFERENCES parent (id) ON DELETE NO ACTION ON UPDATE NO ACTION');
        expect(foreignKey('ext')).toMatchObject({
            referencedTable: 'parent',
            definition: 'FOREIGN KEY (p) REFERENCES "ext".parent (id) ON DELETE NO ACTION ON UPDATE NO ACTION',
        });
        expect(foreignKey('a"b')?.definition).toContain('REFERENCES "a""b".parent');
        expect(foreignKey('ext')?.definition).not.toBe(foreignKey(null)?.definition);
    });

    it('reads the referenced schema only where it differs from the own one', () => {
        expect(buildSnapshotConstraintStatement('mssql')?.sql).toContain('CASE WHEN rt.schema_id <> t.schema_id THEN SCHEMA_NAME(rt.schema_id) END');
        expect(buildSnapshotConstraintStatement('oracle')?.sql).toContain('CASE WHEN c.r_owner <> c.owner THEN c.r_owner END');
    });

    it('takes the full oracle check condition and refuses a check without one', () => {
        const long = `${'a <> 1 AND '.repeat(400)}a <> 2`;
        const rows = [
            {
                table: 'T',
                name: 'CK_LONG',
                kind: 'c',
                expression: long.slice(0, 4000),
            },
            {
                table: 'T',
                name: 'PK_T',
                kind: 'p',
                column: 'A',
            },
        ];

        expect(withSnapshotFullConditions(rows, [{
            table: 'T',
            name: 'CK_LONG',
            condition: long,
        }])[0].expression).toBe(long);
        expect(withSnapshotFullConditions(rows, [{
            table: 'T',
            name: 'CK_LONG',
            condition: long,
        }])[1]).toBe(rows[1]);
        expect(() => withSnapshotFullConditions(rows, [])).toThrow(SchemaSnapshotError);
        expect(() => withSnapshotFullConditions(rows, [{
            table: 'T',
            name: 'CK_LONG',
            condition: null,
        }])).toThrow(SchemaSnapshotError);
    });

    it('reads the oracle conditions on their own and compares a short check as before', async () => {
        const statements: string[] = [];
        const runner = {
            connection: { options: { type: 'oracle' } },
            async query(sql: string) {
                statements.push(sql);

                if (sql.includes('search_condition AS "condition"')) {
                    return [{
                        table: 'T',
                        name: 'CK_T',
                        condition: 'a > 0',
                    }];
                }

                return [{
                    table: 'T',
                    name: 'CK_T',
                    kind: 'c',
                    system: 0,
                    expression: 'a > 0',
                }];
            },
        } as unknown as QueryRunner;

        const result = await readSnapshotConstraints(runner, ['T']);

        expect(result?.get('T')?.checks).toEqual([{
            name: 'CK_T',
            expression: 'a > 0',
            definition: 'CHECK (a > 0)',
        }]);
        expect(statements[0]).not.toContain('UNION');
    });
});
