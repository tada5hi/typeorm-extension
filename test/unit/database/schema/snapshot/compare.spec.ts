import { describe, expect, it } from 'vitest';
import type { SchemaSnapshot, SchemaSnapshotObject } from '../../../../../src';
import {
    SchemaSnapshotError,
    assertSchemaSnapshotsEqual,
    compareSchemaSnapshots,
} from '../../../../../src';

function object(
    kind: SchemaSnapshotObject['kind'],
    table: string | null,
    name: string,
    definition: string,
): SchemaSnapshotObject {
    return {
        kind,
        table,
        name,
        definition,
    };
}

function snapshot(...objects: SchemaSnapshotObject[]): SchemaSnapshot {
    return { objects };
}

const TABLE = object('table', null, 'team', '');
const ID = object('column', 'team', 'id', 'integer NOT NULL');
const NAME = object('column', 'team', 'name', 'varchar(64) NOT NULL');
const INDEX = object('index', 'team', 'IDX_team_name', 'CREATE INDEX "IDX_team_name" ON team (name)');

describe('database/schema/snapshot/compare', () => {
    it('equal snapshots have no differences', () => {
        expect(compareSchemaSnapshots(snapshot(TABLE, ID, NAME), snapshot(TABLE, ID, NAME))).toEqual([]);
        expect(compareSchemaSnapshots(snapshot(), snapshot())).toEqual([]);
    });

    it('reports missing, extra and changed with both texts', () => {
        const changed = object('column', 'team', 'name', 'varchar(128) NOT NULL');
        const extra = object('constraint', 'team', 'CK_team_name', 'CHECK (name <> \'\')');

        expect(compareSchemaSnapshots(
            snapshot(TABLE, ID, NAME, INDEX),
            snapshot(TABLE, ID, changed, extra),
        )).toEqual([
            {
                kind: 'column',
                table: 'team',
                name: 'name',
                type: 'changed',
                expected: NAME.definition,
                actual: changed.definition,
            },
            {
                kind: 'constraint',
                table: 'team',
                name: 'CK_team_name',
                type: 'extra',
                actual: extra.definition,
            },
            {
                kind: 'index',
                table: 'team',
                name: 'IDX_team_name',
                type: 'missing',
                expected: INDEX.definition,
            },
        ]);
    });

    it('matches by kind, table and name', () => {
        const comment = object('comment', 'team', 'name', 'varchar(64) NOT NULL');

        expect(compareSchemaSnapshots(snapshot(NAME), snapshot(comment)).map((difference) => difference.type))
            .toEqual(['missing', 'extra']);
    });

    it('a dot in a name does not make two keys alike', () => {
        // table a with column "b.c" and table "a.b" with column c, their types swapped
        const expected = snapshot(object('column', 'a', 'b.c', 'integer'), object('column', 'a.b', 'c', 'text'));
        const actual = snapshot(object('column', 'a', 'b.c', 'text'), object('column', 'a.b', 'c', 'integer'));

        expect(compareSchemaSnapshots(expected, actual).map(({
            table,
            name,
            type,
        }) => `${table}|${name}|${type}`)).toEqual([
            'a|b.c|changed',
            'a.b|c|changed',
        ]);
    });

    it('ignores object order', () => {
        expect(compareSchemaSnapshots(snapshot(TABLE, ID, NAME, INDEX), snapshot(INDEX, NAME, TABLE, ID))).toEqual([]);
    });

    it('pairs identical duplicates and reports the surplus', () => {
        // keyed by definition: two identical generated-name checks, then three
        const check = object('constraint', 'team', '#', 'CHECK (id > 0)');
        const other = object('constraint', 'team', '#', 'CHECK (id < 9)');

        expect(compareSchemaSnapshots(snapshot(check, check), snapshot(check, check))).toEqual([]);
        expect(compareSchemaSnapshots(snapshot(check, check), snapshot(check, check, check))).toEqual([{
            kind: 'constraint',
            table: 'team',
            name: '#',
            type: 'extra',
            actual: check.definition,
        }]);

        // one leftover per side is a change, more are reported one by one
        expect(compareSchemaSnapshots(snapshot(check), snapshot(other))).toEqual([{
            kind: 'constraint',
            table: 'team',
            name: '#',
            type: 'changed',
            expected: check.definition,
            actual: other.definition,
        }]);
        expect(compareSchemaSnapshots(snapshot(check, check), snapshot(other)).map((difference) => difference.type))
            .toEqual(['missing', 'missing', 'extra']);
    });

    it('sorts the differences by kind, then table, then name', () => {
        const differences = compareSchemaSnapshots(
            snapshot(),
            snapshot(
                object('view', null, 'b', 'x'),
                object('column', 'u', 'a', 'x'),
                object('column', 't', 'b', 'x'),
                object('column', 't', 'a', 'x'),
                object('table', null, 't', ''),
            ),
        );

        expect(differences.map((difference) => `${difference.kind}:${difference.table}:${difference.name}`))
            .toEqual(['column:t:a', 'column:t:b', 'column:u:a', 'table:null:t', 'view:null:b']);
    });

    it('assertSchemaSnapshotsEqual throws SchemaSnapshotError listing every difference', () => {
        expect(() => assertSchemaSnapshotsEqual(snapshot(TABLE, ID), snapshot(TABLE, ID))).not.toThrow();

        const changed = object('column', 'team', 'name', 'varchar(128) NOT NULL');

        let error: unknown;

        try {
            assertSchemaSnapshotsEqual(snapshot(TABLE, NAME, INDEX), snapshot(TABLE, changed, ID));
        } catch (e) {
            error = e;
        }

        expect(error).toBeInstanceOf(SchemaSnapshotError);

        const { differences, message } = error as SchemaSnapshotError;

        expect(differences).toHaveLength(3);
        expect(message).toContain('3 difference(s)');
        expect(message).toContain('column id on team: extra');
        expect(message).toContain('column name on team: changed');
        expect(message).toContain('varchar(64) NOT NULL');
        expect(message).toContain('varchar(128) NOT NULL');
        expect(message).toContain('index IDX_team_name on team: missing');
    });
});
