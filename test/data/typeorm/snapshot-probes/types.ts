/**
 * Two DDL scripts, each run in an empty schema, whose snapshots must compare equal or must not.
 */
export type SnapshotProbe = {
    name: string,
    a: string[],
    b: string[],
    equal: boolean,
};
