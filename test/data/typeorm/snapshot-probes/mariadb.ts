import type { SchemaSnapshotObjectKind } from '../../../../src';
import { MYSQL_COMMON_PROBES } from './mysql';
import type { SnapshotProbe } from './types';

function differ(name: string, kind: SchemaSnapshotObjectKind, a: string[], b: string[]): SnapshotProbe {
    return {
        name,
        a,
        b,
        equal: false,
        kind,
    };
}

const T = 'CREATE TABLE t (a INT)';
const VERSIONED = 'CREATE TABLE t (id INT PRIMARY KEY, a INT) WITH SYSTEM VERSIONING';

export const MARIADB_PROBES: SnapshotProbe[] = [
    ...MYSQL_COMMON_PROBES,
    {
        // the current value is volatile
        name: 'sequence current value',
        a: ['CREATE SEQUENCE s', 'SELECT NEXTVAL(s)'],
        b: ['CREATE SEQUENCE s'],
        equal: true,
    },
    differ('index ignored', 'index', [T, 'CREATE INDEX t_a ON t (a) IGNORED'], [T, 'CREATE INDEX t_a ON t (a)']),
    {
        name: 'system versioned table built twice',
        a: [VERSIONED],
        b: [VERSIONED],
        equal: true,
    },
    differ('system versioning', 'table', ['CREATE TABLE t (a INT) WITH SYSTEM VERSIONING'], [T]),
    differ('missing system versioned table', 'table', ['CREATE TABLE x (id INT PRIMARY KEY)', VERSIONED], ['CREATE TABLE x (id INT PRIMARY KEY)']),
    differ('system versioned column type', 'column', [VERSIONED], [VERSIONED.replace('a INT', 'a TEXT')]),
    differ(
        'application-time period',
        'table',
        ['CREATE TABLE t (s DATE, e DATE, PERIOD FOR app (s, e))'],
        ['CREATE TABLE t (s DATE NOT NULL, e DATE NOT NULL)'],
    ),
    // SHOW CREATE TABLE prints it as /*M!100301 COMPRESSED*/
    differ('compressed column', 'column', ['CREATE TABLE t (a TEXT COMPRESSED)'], ['CREATE TABLE t (a TEXT)']),
    differ('column check', 'column', ['CREATE TABLE t (a INT CHECK (a > 0))'], [T]),
    differ('sequence increment', 'sequence', ['CREATE SEQUENCE s'], ['CREATE SEQUENCE s INCREMENT BY 2']),
    differ('sequence start', 'sequence', ['CREATE SEQUENCE s START WITH 10'], ['CREATE SEQUENCE s']),
];
