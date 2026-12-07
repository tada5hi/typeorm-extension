import { SchemaSnapshotError } from '../../../errors';
import type { SchemaSnapshotObject, SnapshotReader } from './types';

const IDENT = '(?:`(?:[^`]|``)*`|\'(?:[^\']|\'\')*\'|[^@\\s`\']*)';
const DEFINER = new RegExp(`^(CREATE (?:ALGORITHM=\\w+ )?)DEFINER=${IDENT}@${IDENT} `);
const STARTS = / (ON SCHEDULE EVERY (?:'[^']*'|\d+) \w+) STARTS '[^']*'/;
const AUTO_INCREMENT = /^(\)[^'\n]*?) AUTO_INCREMENT=\d+/;

/**
 * Drops what differs between two equal schemas: the DEFINER of the statement head, the
 * AUTO_INCREMENT counter of the table options and the STARTS time of a recurring event.
 */
export function normalizeMysqlDefinition(kind: string, sql: string): string {
    let result = sql.replace(DEFINER, '$1');

    if (kind === 'event') {
        result = result.replace(STARTS, ' $1');
    }

    if (kind === 'table') {
        const at = result.lastIndexOf('\n)');

        if (at >= 0) {
            result = result.slice(0, at + 1) + result.slice(at + 1).replace(AUTO_INCREMENT, '$1');
        }
    }

    return result;
}

const quote = (value: string) => `\`${value.replace(/`/g, '``')}\``;

const COLUMNS: Record<string, string> = {
    table: 'Create Table',
    view: 'Create View',
    sequence: 'Create Table',
    trigger: 'SQL Original Statement',
    function: 'Create Function',
    procedure: 'Create Procedure',
    event: 'Create Event',
};

const TABLE_KINDS: Record<string, string> = {
    'BASE TABLE': 'table',
    VIEW: 'view',
    SEQUENCE: 'sequence',
};

export const readMysqlSnapshot: SnapshotReader = async ({ dataSource, isExcluded }) => {
    const database = dataSource.driver.database as string | undefined;

    if (!database) {
        throw SchemaSnapshotError.notReadable('table', 'the data source has no database');
    }

    const db = quote(database);
    const objects: SchemaSnapshotObject[] = [];

    const add = async (kind: string, name: string) => {
        const [row] = await dataSource.query(`SHOW CREATE ${kind.toUpperCase()} ${db}.${quote(name)}`);
        const sql = row?.[COLUMNS[kind]];

        if (typeof sql !== 'string') {
            throw SchemaSnapshotError.notReadable(kind, `${name} has no definition, check the privileges`);
        }

        objects.push({
            kind, 
            name, 
            definition: normalizeMysqlDefinition(kind, sql.trim()), 
        });
    };

    // the mysql driver type is often pointed at a MariaDB server, so ask the server
    const [{ version }] = await dataSource.query('SELECT VERSION() AS version');

    if (/mariadb/i.test(String(version))) {
        const packages = await dataSource.query('SHOW PACKAGE STATUS WHERE Db = ?', [database]);

        if (packages.length > 0) {
            throw SchemaSnapshotError.notReadable('package', 'packages are not supported');
        }
    }

    for (const row of await dataSource.query(`SHOW FULL TABLES FROM ${db}`)) {
        const kind = TABLE_KINDS[row.Table_type];
        const name = Object.values(row)[0] as string;

        if (!kind) {
            throw SchemaSnapshotError.notReadable(String(row.Table_type).toLowerCase(), name);
        }

        if (!isExcluded(name)) {
            await add(kind, name);
        }
    }

    for (const row of await dataSource.query(`SHOW TRIGGERS FROM ${db}`)) {
        if (!isExcluded(row.Table)) {
            await add('trigger', row.Trigger);
        }
    }

    for (const kind of ['function', 'procedure']) {
        for (const row of await dataSource.query(`SHOW ${kind.toUpperCase()} STATUS WHERE Db = ?`, [database])) {
            await add(kind, row.Name);
        }
    }

    for (const row of await dataSource.query(`SHOW EVENTS FROM ${db}`)) {
        await add('event', row.Name);
    }

    return objects;
};
