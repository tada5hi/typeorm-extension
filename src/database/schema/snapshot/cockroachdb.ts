import { SchemaSnapshotError } from '../../../errors';
import type { SchemaSnapshotObject, SnapshotReader } from './types';

const ID = '(?:"(?:[^"]|"")*"|[\\w$]+)';
const QN = `${ID}(?:\\.${ID})*`;
const HEADS: [RegExp, (m: RegExpMatchArray) => { kind: string, name: string }][] = [
    [
        new RegExp(`^CREATE (TABLE|VIEW|SEQUENCE|TYPE|SCHEMA|MATERIALIZED VIEW) (${QN})`),
        (m) => ({ kind: m[1], name: m[2] }),
    ],
    [
        new RegExp(`^ALTER TABLE (${QN}) ADD CONSTRAINT (${ID}) FOREIGN KEY`),
        (m) => ({ kind: 'FK CONSTRAINT', name: `${m[1]} ${m[2]}` }),
    ],
];
const DROPPED = new RegExp(`^(?:--|ALTER TABLE ${QN} VALIDATE CONSTRAINT )`);

/**
 * Kind and name of one statement of `SHOW CREATE ALL TABLES`, `null` for a row which carries
 * no object (the `--` and VALIDATE rows). An unknown statement throws.
 */
export function keyCockroachStatement(sql: string): { kind: string, name: string } | null {
    if (DROPPED.test(sql)) {
        return null;
    }

    for (const [head, key] of HEADS) {
        const match = sql.match(head);

        if (match) {
            return key(match);
        }
    }

    throw SchemaSnapshotError.notReadable('statement', sql.slice(0, 60));
}

/**
 * Cockroach prints the current database in view and trigger bodies. Removes that qualifier
 * (`db.schema` -> `schema`), so equal schemas of two databases compare equal. A string
 * literal holding `<db>.<schema>` is rewritten too, an accepted residual risk.
 */
export function normalizeCockroachDefinition(sql: string, database: string): string {
    // RegExp.escape needs node 24, the package supports node 22
    // eslint-disable-next-line unicorn/prefer-regexp-escape
    const name = database.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    return sql.replace(new RegExp(`(?<![\\w"$.])(?:${name}|"${name.replace(/"/g, '""')}")\\.(?=[\\w"])`, 'g'), '');
}

// the table is the last identifier of the leading qualified name (a view or sequence is matched by its own name)
function tableOf(kind: string, name: string): string | undefined {
    if (!['TABLE', 'VIEW', 'SEQUENCE', 'MATERIALIZED VIEW', 'FK CONSTRAINT'].includes(kind)) {
        return undefined;
    }

    const id = name.match(new RegExp(`^${QN}`))?.[0].match(new RegExp(ID, 'g'))?.pop();

    if (!id) {
        throw SchemaSnapshotError.notReadable(kind, `no table found in ${name}`);
    }

    return id.startsWith('"') ? id.slice(1, -1).replace(/""/g, '"') : id;
}

const quote = (value: string) => `"${value.replace(/"/g, '""')}"`;

export const readCockroachSnapshot: SnapshotReader = async ({ dataSource, isExcluded }) => {
    const [{ database }] = await dataSource.query('SELECT current_database() AS database');
    const objects: SchemaSnapshotObject[] = [];

    const add = (kind: string, name: string, sql: unknown) => {
        if (typeof sql !== 'string') {
            throw SchemaSnapshotError.notReadable(kind, `${name} has no definition, check the privileges`);
        }

        objects.push({
            kind, 
            name, 
            definition: normalizeCockroachDefinition(sql.trim(), database), 
        });
    };

    const tables: string[] = [];

    for (const kind of ['SCHEMAS', 'TYPES', 'TABLES']) {
        for (const row of await dataSource.query(`SHOW CREATE ALL ${kind}`)) {
            const sql = String(row.create_statement).trim();
            const key = keyCockroachStatement(sql);

            if (key && !isExcluded(tableOf(key.kind, key.name) ?? '')) {
                add(key.kind, key.name, sql);

                if (key.kind === 'TABLE') {
                    tables.push(key.name);
                }
            }
        }
    }

    const routines = await dataSource.query(
        'SELECT DISTINCT routine_schema, routine_name, routine_type FROM information_schema.routines ' +
        'WHERE routine_catalog = current_database() ' +
        'AND routine_schema NOT IN (\'pg_catalog\', \'information_schema\', \'crdb_internal\', \'pg_extension\')',
    );

    for (const row of routines) {
        const name = `${row.routine_schema}.${row.routine_name}`;

        for (const found of await dataSource.query(`SHOW CREATE ${row.routine_type} ${quote(row.routine_schema)}.${quote(row.routine_name)}`)) {
            add(row.routine_type, name, found.create_statement);
        }
    }

    // pg_trigger is empty on v24.3, so ask every table for its triggers
    for (const table of tables) {
        for (const row of await dataSource.query(`SHOW TRIGGERS FROM ${table}`)) {
            const [found] = await dataSource.query(`SHOW CREATE TRIGGER ${quote(row.trigger_name)} ON ${table}`);

            add('TRIGGER', `${row.trigger_name} ON ${table}`, found?.create_statement);
        }
    }

    return objects;
};
