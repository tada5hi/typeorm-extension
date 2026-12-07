import type { DataSourceOptions, QueryRunner } from 'typeorm';
import { decodeSnapshotName, tokenizeSnapshotExpression } from './tokens';
import type { SnapshotToken } from './types';

/**
 * The schema a snapshot reads: postgres, cockroachdb and mssql `options.schema`, else the
 * session's current schema; mysql and mariadb the current database; oracle the session user
 * (the owner the `USER_*` views describe, whatever `options.schema` or an
 * `ALTER SESSION SET CURRENT_SCHEMA` says); better-sqlite3 `main`. Undefined for another
 * driver, or when the session has none (a postgres search path naming no existing schema).
 */
export async function readSnapshotOwnSchema(queryRunner: QueryRunner): Promise<string | undefined> {
    const { options } = queryRunner.connection;
    const { schema } = options as { schema?: string };
    let sql: string;

    switch (options.type) {
        case 'better-sqlite3':
            return 'main';
        case 'postgres':
        case 'cockroachdb':
            sql = 'SELECT current_schema() AS "schema"';

            break;
        case 'mssql':
            sql = 'SELECT SCHEMA_NAME() AS [schema]';

            break;
        case 'mysql':
        case 'mariadb':
            sql = 'SELECT DATABASE() AS `schema`';

            break;
        case 'oracle':
            sql = 'SELECT sys_context(\'USERENV\', \'CURRENT_USER\') AS "schema" FROM dual';

            break;
        default:
            return undefined;
    }

    if (schema && (options.type === 'postgres' || options.type === 'cockroachdb' || options.type === 'mssql')) {
        return schema;
    }

    const [row] = await queryRunner.query(sql) as { schema?: string | null }[];

    return row?.schema ?? undefined;
}

/**
 * Remove the qualifier of the own schema (`app.`, `"app".`, `[app].`) from a definition: a
 * word or quoted identifier naming the schema, followed by a dot and a name, and not itself
 * after a dot. A quoted identifier is compared by the name it stands for (`[[app]]]` is the
 * schema `[app]`, `[app]` the schema `app`), a word as written (oracle: in upper case).
 * Literals and identifiers are tokens, so their content is never touched. Text whose quoting
 * `tokenizeSnapshotExpression` can not read for sure is returned unchanged (fail closed: a
 * spurious difference across schemas, never a literal changed), as is text naming the schema
 * anywhere but right before a dot (an alias `FROM app.t AS app`, a column `app`): a token scan
 * can not tell a qualifier `app.x` of that alias from one of the schema.
 */
export function stripSnapshotOwnQualifier(text: string, schema: string, type: DataSourceOptions['type']): string {
    const tokens = tokenizeSnapshotExpression(text, type);

    if (!tokens) {
        return text;
    }

    const isName = (index: number) => tokens[index]?.kind === 'word' || tokens[index]?.kind === 'identifier';
    // oracle folds an unquoted name to upper case
    const nameOf = (token: SnapshotToken) => (type === 'oracle' && token.kind === 'word' ? token.text.toUpperCase() : decodeSnapshotName(token));
    const isOwn = (index: number) => isName(index) && nameOf(tokens[index]) === schema;

    const ambiguous = tokens.some((token, i) => isOwn(i) && tokens[i + 1]?.text !== '.');

    if (ambiguous) {
        return text;
    }

    return tokens.filter((token, i) => {
        const qualifier = isOwn(i) && tokens[i + 1]?.text === '.' && isName(i + 2) && tokens[i - 1]?.text !== '.';
        const dot = token.text === '.' && i > 0 && isOwn(i - 1) && isName(i + 1) && tokens[i - 2]?.text !== '.';

        return !qualifier && !dot;
    }).map((token) => token.text).join('');
}
