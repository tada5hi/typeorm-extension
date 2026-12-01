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
        new RegExp(`^COMMENT ON (TABLE|COLUMN|INDEX|CONSTRAINT) (${QN}(?:@${ID})?(?: ON ${QN})?) IS `),
        (m) => ({ kind: `COMMENT ON ${m[1]}`, name: m[2] }),
    ],
    [
        new RegExp(`^ALTER TABLE (${QN}) ADD CONSTRAINT (${ID}) FOREIGN KEY`),
        (m) => ({ kind: 'FK CONSTRAINT', name: `${m[1]} ${m[2]}` }),
    ],
];
const DROPPED = new RegExp(`^(?:--|ALTER TABLE ${QN} VALIDATE CONSTRAINT )`);

/**
 * Kind and name of one statement of `SHOW CREATE ALL TABLES`, `null` for a row which carries
 * no object (the comment and VALIDATE rows). An unknown statement throws.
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

// where the table sits in the identifiers of a name, counted from the end
const TABLE_AT: Record<string, number> = {
    TABLE: 1,
    VIEW: 1,
    SEQUENCE: 1,
    'MATERIALIZED VIEW': 1,
    'COMMENT ON TABLE': 1,
    'COMMENT ON CONSTRAINT': 1,
    'COMMENT ON COLUMN': 2,
    'COMMENT ON INDEX': 2,
    'FK CONSTRAINT': 2,
};

function tableOf(kind: string, name: string): string | undefined {
    const at = TABLE_AT[kind];
    const ids = name.match(new RegExp(ID, 'g'));
    const id = at && ids ? ids[ids.length - at] : undefined;

    return id?.startsWith('"') ? id.slice(1, -1).replace(/""/g, '"') : id;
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

    for (const kind of ['SCHEMAS', 'TYPES', 'TABLES']) {
        for (const row of await dataSource.query(`SHOW CREATE ALL ${kind}`)) {
            const sql = String(row.create_statement).trim();
            const key = keyCockroachStatement(sql);

            if (key && !isExcluded(tableOf(key.kind, key.name) ?? '')) {
                add(key.kind, key.name, sql);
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

    // pg_trigger is empty on v24.3, the triggers sit in the table descriptors
    const triggers = await dataSource.query(
        'SELECT t.schema_name, t.name, trig->>\'name\' AS trigger_name FROM crdb_internal.tables t ' +
        'JOIN system.descriptor d ON d.id = t.table_id, ' +
        'jsonb_array_elements(crdb_internal.pb_to_json(\'cockroach.sql.sqlbase.Descriptor\', d.descriptor)->\'table\'->\'triggers\') trig ' +
        'WHERE t.database_name = current_database()',
    );

    for (const row of triggers) {
        if (!isExcluded(row.name)) {
            const [found] = await dataSource.query(
                `SHOW CREATE TRIGGER ${quote(row.trigger_name)} ON ${quote(row.schema_name)}.${quote(row.name)}`,
            );

            add('TRIGGER', `${row.trigger_name} ON ${row.schema_name}.${row.name}`, found?.create_statement);
        }
    }

    return objects;
};
