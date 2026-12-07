import { SchemaSnapshotError } from '../../../errors';
import { runTool } from '../../adapters/process';
import { buildConnectionParams } from '../../core/params';
import type { ConnectionParams, ToolInvocation } from '../../core/types';
import type { SchemaSnapshotObject, SnapshotReader } from './types';

const HEADER = /^--\n-- Name: (.+); Type: ([A-Z][A-Z ]*); Schema: ([^;]+); Owner: .*\n--\n/gm;
const END = /\n--\n-- PostgreSQL database dump complete/;

const PG_HINT = 'install the postgresql client matching the server major version, or pass the command option';

const quote = (value: string) => `"${value.replace(/"/g, '""')}"`;

export function buildPgDumpInvocation(
    params: ConnectionParams,
    schema: string,
    excluded: string[],
    command?: string[],
): ToolInvocation {
    const [file, ...prefix] = command?.length ? command : ['pg_dump'];
    const args = [
        ...prefix,
        '--schema-only',
        '--no-owner',
        '--no-privileges',
        `--schema=${quote(schema)}`,
        '--extension=*',
        ...excluded.map((table) => `--exclude-table=${quote(schema)}.${quote(table)}`),
    ];
    const env: Record<string, string> = {};

    if (params.url) {
        const url = new URL(params.url);

        url.password = '';

        for (const key of [...url.searchParams.keys()]) {
            if (/password/i.test(key)) {
                url.searchParams.delete(key);
            }
        }

        args.push(`--dbname=${url.href}`);
    } else {
        if (params.host) {
            args.push('-h', String(params.host));
        }

        if (params.port) {
            args.push('-p', String(params.port));
        }

        if (params.user) {
            args.push('-U', String(params.user));
        }

        args.push(String(params.database));
    }

    if (params.password) {
        env.PGPASSWORD = String(params.password);
    }

    if (params.ssl && !process.env.PGSSLMODE) {
        env.PGSSLMODE = 'require';
    }

    return {
        file, 
        args, 
        env, 
    };
}

const SET_LINE = /^SET default_\w+ = /;

export function parsePgDump(input: string): SchemaSnapshotObject[] {
    const text = input.replace(/\r\n/g, '\n');
    const end = END.exec(text);
    const body = end ? text.slice(0, end.index + 1) : text;
    const headers = body.matchAll(HEADER).toArray();
    const named = body.match(/^-- Name: /gm)?.length ?? 0;

    if (headers.length === 0 || headers.length !== named) {
        throw SchemaSnapshotError.notReadable(
            'pg_dump output',
            `${headers.length} of ${named} object headers were recognized`,
        );
    }

    let carry: string[] = [];

    return headers.map((header, index) => {
        const lines = body.slice(
            header.index + header[0].length,
            index + 1 < headers.length ? headers[index + 1].index : undefined,
        ).trim().split('\n');
        // the SET default_* lines before a header belong to the object after it
        const settings = [...carry];

        carry = [];

        while (lines.length > 0 && (lines[lines.length - 1].trim() === '' || SET_LINE.test(lines[lines.length - 1]))) {
            const line = lines.pop() as string;

            if (line.trim() !== '') {
                carry.unshift(line);
            }
        }

        return {
            kind: header[2],
            name: header[1],
            definition: [...settings, ...(settings.length ? [''] : []), ...lines].join('\n').trim(),
        };
    });
}

export const readPostgresSnapshot: SnapshotReader = async ({
    dataSource,
    schema,
    isExcluded,
    command,
}) => {
    const name = schema || 'public';
    // pg_dump needs the table names to exclude, so list the candidates and filter them
    const rows: { tablename: string }[] = await dataSource.query(
        'SELECT tablename FROM pg_tables WHERE schemaname = $1',
        [name],
    );
    const excluded = rows.map((row) => row.tablename).filter((table) => isExcluded(table));

    const invocation = buildPgDumpInvocation(
        buildConnectionParams(dataSource.options),
        name,
        excluded,
        command,
    );

    return parsePgDump(await runTool(invocation, 'pg_dump', PG_HINT));
};
