import { runTool } from '../../adapters/process';
import { buildConnectionParams } from '../../core/params';
import type { ConnectionParams, ToolInvocation } from '../../core/types';
import type { SchemaSnapshotObject, SnapshotReader } from './types';

const HEADER = /^--\n-- Name: (.+); Type: ([A-Z][A-Z ]*); Schema: ([^;]+); Owner: .*\n--\n/gm;
const END = /\n--\n-- PostgreSQL database dump complete/;

const quote = (value: string) => `"${value.replace(/"/g, '""')}"`;

export function buildPgDumpInvocation(
    params: ConnectionParams,
    schema: string,
    excluded: string[],
    command?: string[],
): {
    file: string, 
    args: string[], 
    env: Record<string, string> 
} {
    const [file, ...prefix] = command?.length ? command : ['pg_dump'];
    const args = [
        ...prefix,
        '--schema-only',
        '--no-owner',
        '--no-privileges',
        `--schema=${quote(schema)}`,
        ...excluded.map((table) => `--exclude-table=${quote(schema)}.${quote(table)}`),
    ];
    const env: Record<string, string> = {};

    if (params.url) {
        const url = new URL(params.url);

        url.password = '';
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

export function parsePgDump(text: string): SchemaSnapshotObject[] {
    const end = END.exec(text);
    const body = end ? text.slice(0, end.index + 1) : text;
    const headers = body.matchAll(HEADER).toArray();

    return headers.map((header, index) => ({
        kind: header[2],
        name: header[1],
        definition: body.slice(
            header.index + header[0].length,
            index + 1 < headers.length ? headers[index + 1].index : undefined,
        ).trim(),
    }));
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

    return parsePgDump(await runTool(invocation, 'pg_dump'));
};
