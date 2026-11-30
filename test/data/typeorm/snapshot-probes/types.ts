import type { SchemaSnapshotObjectKind } from '../../../../src';

/**
 * Two DDL scripts, each run in an empty schema, whose snapshots must compare equal or must
 * differ in (at least) an object of the targeted `kind`.
 */
export type SnapshotProbe = {
    name: string,
    a: string[],
    b: string[],
} & ({ equal: true } | { equal: false, kind: SchemaSnapshotObjectKind });
