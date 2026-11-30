import type { DataSourceOptions, QueryRunner } from 'typeorm';
import { useSnapshotSource } from './utils';
import { decodeSnapshotName, tokenizeSnapshotExpression } from './tokens';
import type { SchemaSnapshotTable } from '../types';

/**
 * The schema a cockroachdb, mssql or oracle session reads (`options.schema`, else the session's
 * own), or undefined for a driver whose definitions print no own-schema qualifier.
 *
 * Postgres prints none once `search-path.ts` pins the search path; cockroachdb still qualifies a
 * type (`'b'::app.status`), mssql a function (`[app].[f]`), oracle a function of the user
 * (`"APP"."F"`), so the same DDL in two schemas would read differently.
 */
export async function readSnapshotOwnSchema(queryRunner: QueryRunner): Promise<string | undefined> {
    const { type, schema } = useSnapshotSource(queryRunner);
    let sql: string;

    switch (type) {
        case 'cockroachdb':
            sql = 'SELECT current_schema() AS "schema"';

            break;
        case 'mssql':
            sql = 'SELECT SCHEMA_NAME() AS [schema]';

            break;
        case 'oracle':
            // the owner the user_ views describe: the session user, whatever options.schema or an
            // ALTER SESSION SET CURRENT_SCHEMA says
            sql = 'SELECT sys_context(\'USERENV\', \'CURRENT_USER\') AS "schema" FROM dual';

            break;
        default:
            return undefined;
    }

    if (schema && type !== 'oracle') {
        return schema;
    }

    const [row] = await queryRunner.query(sql) as { schema?: string | null }[];

    return row?.schema ?? undefined;
}

/**
 * Remove the qualifier of the own schema (`app.`, `"app".`, `[app].`) from a definition: a
 * word or quoted identifier naming the schema, followed by a dot and a name, and not itself
 * after a dot. A quoted identifier is compared by the name it stands for (`[[app]]]` is the
 * schema `[app]`, `[app]` the schema `app`), a word as written. Literals and identifiers are
 * tokens, so their content is never touched. Text whose quoting `tokenizeSnapshotExpression` can not read for
 * sure is returned unchanged (fail closed: a spurious difference across schemas, never a
 * literal changed).
 */
export function stripSnapshotOwnQualifier(text: string, schema: string, type: DataSourceOptions['type']): string {
    const tokens = tokenizeSnapshotExpression(text, type);

    if (!tokens) {
        return text;
    }

    const isName = (index: number) => tokens[index]?.kind === 'word' || tokens[index]?.kind === 'identifier';
    const isOwn = (index: number) => isName(index) && decodeSnapshotName(tokens[index]) === schema;

    return tokens.filter((token, i) => {
        const qualifier = isOwn(i) && tokens[i + 1]?.text === '.' && isName(i + 2) && tokens[i - 1]?.text !== '.';
        const dot = token.text === '.' && i > 0 && isOwn(i - 1) && isName(i + 1) && tokens[i - 2]?.text !== '.';

        return !qualifier && !dot;
    }).map((token) => token.text).join('');
}

/**
 * The table with the own schema qualifier removed from every expression and definition.
 */
export function unqualifySnapshotTable(table: SchemaSnapshotTable, schema: string, type: DataSourceOptions['type']): SchemaSnapshotTable {
    const strip = <T extends string | null>(value: T): T => (value === null ? value : stripSnapshotOwnQualifier(value, schema, type) as T);

    return {
        ...table,
        columns: table.columns.map((column) => ({
            ...column,
            default: strip(column.default),
            asExpression: strip(column.asExpression),
            onUpdate: strip(column.onUpdate),
        })),
        primaryKey: table.primaryKey ? { ...table.primaryKey, definition: strip(table.primaryKey.definition) } : null,
        indices: table.indices.map((index) => ({
            ...index,
            where: strip(index.where),
            definition: strip(index.definition),
        })),
        uniques: table.uniques.map((unique) => ({ ...unique, definition: strip(unique.definition) })),
        checks: table.checks.map((check) => ({
            ...check,
            expression: strip(check.expression),
            definition: strip(check.definition),
        })),
        exclusions: table.exclusions.map((exclusion) => ({
            ...exclusion,
            expression: strip(exclusion.expression),
            definition: strip(exclusion.definition),
        })),
        foreignKeys: table.foreignKeys.map((foreignKey) => ({ ...foreignKey, definition: strip(foreignKey.definition) })),
    };
}
