import { MYSQL_COMMON_PROBES } from './mysql';
import type { SnapshotProbe } from './types';

function differ(name: string, a: string[], b: string[]): SnapshotProbe {
    return {
        name,
        a,
        b,
        equal: false,
    };
}

const T = 'CREATE TABLE t (a INT)';

export const MARIADB_PROBES: SnapshotProbe[] = [
    ...MYSQL_COMMON_PROBES,
    {
        // the current value is volatile
        name: 'sequence current value',
        a: ['CREATE SEQUENCE s', 'SELECT NEXTVAL(s)'],
        b: ['CREATE SEQUENCE s'],
        equal: true,
    },
    differ('index ignored', [T, 'CREATE INDEX t_a ON t (a) IGNORED'], [T, 'CREATE INDEX t_a ON t (a)']),
    differ('system versioning', ['CREATE TABLE t (a INT) WITH SYSTEM VERSIONING'], [T]),
    differ(
        'application-time period',
        ['CREATE TABLE t (s DATE, e DATE, PERIOD FOR app (s, e))'],
        ['CREATE TABLE t (s DATE NOT NULL, e DATE NOT NULL)'],
    ),
    // SHOW CREATE TABLE prints it as /*M!100301 COMPRESSED*/
    differ('compressed column', ['CREATE TABLE t (a TEXT COMPRESSED)'], ['CREATE TABLE t (a TEXT)']),
    differ('column check', ['CREATE TABLE t (a INT CHECK (a > 0))'], [T]),
    differ('sequence increment', ['CREATE SEQUENCE s'], ['CREATE SEQUENCE s INCREMENT BY 2']),
    differ('sequence start', ['CREATE SEQUENCE s START WITH 10'], ['CREATE SEQUENCE s']),
];
