import { describe, expect, it } from 'vitest';
import { SchemaSnapshotError, assertSchemaSnapshotsEqual, compareSchemaSnapshots } from '../../../../../src';

const t = (name: string, definition: string) => ({
    kind: 'table', 
    name, 
    definition, 
});

describe('database/schema/snapshot/compare', () => {
    it('returns nothing for equal snapshots', () => {
        expect(compareSchemaSnapshots({ objects: [t('a', 'x')] }, { objects: [t('a', 'x')] })).toEqual([]);
    });

    it('reports missing, extra and changed', () => {
        const diff = compareSchemaSnapshots(
            { objects: [t('a', 'x'), t('b', 'y')] },
            { objects: [t('b', 'z'), t('c', 'w')] },
        );

        expect(diff).toEqual([
            {
                kind: 'table', 
                name: 'a', 
                type: 'missing', 
                expected: 'x',
            },
            {
                kind: 'table', 
                name: 'b', 
                type: 'changed', 
                expected: 'y', 
                actual: 'z',
            },
            {
                kind: 'table', 
                name: 'c', 
                type: 'extra', 
                actual: 'w',
            },
        ]);
    });

    it('matches a duplicate key as a multiset', () => {
        const diff = compareSchemaSnapshots({ objects: [t('a', 'x'), t('a', 'x')] }, { objects: [t('a', 'x')] });

        expect(diff).toEqual([{
            kind: 'table', 
            name: 'a', 
            type: 'missing', 
            expected: 'x',
        }]);
    });

    it('asserts with the differences', () => {
        const expected = { objects: [t('a', 'x')] };
        const actual = { objects: [] };

        try {
            assertSchemaSnapshotsEqual(expected, actual);
            expect.unreachable();
        } catch (e) {
            expect(e).toBeInstanceOf(SchemaSnapshotError);
            expect((e as SchemaSnapshotError).differences).toEqual(compareSchemaSnapshots(expected, actual));
        }

        expect(() => assertSchemaSnapshotsEqual(expected, expected)).not.toThrow();
    });
});
