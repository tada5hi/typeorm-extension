import { SchemaSnapshotError } from '../../../errors/schema-snapshot';
import type {
    SchemaSnapshot,
    SchemaSnapshotDifference,
    SchemaSnapshotObject,
} from './types';

function compareText(a: string, b: string): number {
    if (a < b) {
        return -1;
    }

    return a > b ? 1 : 0;
}

function group(objects: SchemaSnapshotObject[]): Map<string, string[]> {
    const groups = new Map<string, string[]>();

    for (const object of objects) {
        // kind, table and name as three fields: a dot in a name can not make two keys alike
        const key = JSON.stringify([object.kind, object.table, object.name]);

        groups.set(key, [...(groups.get(key) ?? []), object.definition]);
    }

    return groups;
}

/**
 * Compare two schema snapshots. Objects are matched by kind, table and name as a multiset:
 * identical objects pair off, whatever their order. A key left with one definition on each
 * side is `changed`; every other leftover is `missing` (expected only) or `extra` (actual only).
 *
 * @experimental The schema snapshot API may change in a minor release.
 *
 * @param expected The snapshot which is the reference.
 * @param actual The snapshot which is checked against it.
 * @returns The differences sorted by kind, then table, then name, empty when the snapshots match.
 */
export function compareSchemaSnapshots(
    expected: SchemaSnapshot,
    actual: SchemaSnapshot,
): SchemaSnapshotDifference[] {
    const left = group(expected.objects);
    const right = group(actual.objects);
    const out: SchemaSnapshotDifference[] = [];

    for (const key of new Set([...left.keys(), ...right.keys()])) {
        const [kind, table, name] = JSON.parse(key) as [SchemaSnapshotDifference['kind'], string | null, string];
        const missing = [...(left.get(key) ?? [])];
        const extra: string[] = [];

        for (const definition of right.get(key) ?? []) {
            const index = missing.indexOf(definition);

            if (index === -1) {
                extra.push(definition);
            } else {
                missing.splice(index, 1);
            }
        }

        if (missing.length === 1 && extra.length === 1) {
            out.push({
                kind,
                table,
                name,
                type: 'changed',
                expected: missing[0],
                actual: extra[0],
            });
        } else {
            out.push(
                ...missing.map((definition) => ({
                    kind,
                    table,
                    name,
                    type: 'missing' as const,
                    expected: definition,
                })),
                ...extra.map((definition) => ({
                    kind,
                    table,
                    name,
                    type: 'extra' as const,
                    actual: definition,
                })),
            );
        }
    }

    // stable: missing before extra within one key
    return out.sort((a, b) => compareText(a.kind, b.kind) ||
        compareText(a.table ?? '', b.table ?? '') ||
        compareText(a.name, b.name));
}

/**
 * Throw a {@link SchemaSnapshotError} when two schema snapshots differ.
 *
 * @experimental The schema snapshot API may change in a minor release.
 */
export function assertSchemaSnapshotsEqual(expected: SchemaSnapshot, actual: SchemaSnapshot): void {
    const differences = compareSchemaSnapshots(expected, actual);

    if (differences.length > 0) {
        throw SchemaSnapshotError.differs(differences);
    }
}
