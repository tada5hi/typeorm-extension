import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SchemaSnapshotError } from '../../../../../src';
import { runTool } from '../../../../../src/database/adapters/process';
import { buildPgDumpInvocation, parsePgDump } from '../../../../../src/database/schema/snapshot/postgres';

const dataDir = path.join(import.meta.dirname, '../../../../data/snapshot');
const fixture = readFileSync(path.join(dataDir, 'pg-dump.sql'), 'utf8');
const fakeTool = path.join(dataDir, 'fake-tool.mjs');

describe('database/schema/snapshot/postgres', () => {
    it('parses the objects of a dump', () => {
        const objects = parsePgDump(fixture);
        const find = (kind: string, name: string) => objects.find((o) => o.kind === kind && o.name === name);

        expect(find('TABLE', 't;x')).toBeDefined();
        expect(find('EXTENSION', 'pgcrypto')?.definition).toContain('CREATE EXTENSION IF NOT EXISTS pgcrypto');
        expect(find('TABLE', 'user')?.definition).toContain('CREATE TABLE public."user"');
        expect(find('FK CONSTRAINT', 'user user_role_id_fkey')?.definition).toContain('ON DELETE CASCADE');

        const fn = find('FUNCTION', 'f(integer)');

        expect(fn?.definition).toContain('RETURN a;');
        expect(fn?.definition).toContain('END $$;');

        expect(JSON.stringify(objects)).not.toContain('restrict');
        expect(JSON.stringify(objects)).not.toContain('dump complete');
        expect(objects.some((o) => o.kind === 'TABLE' && o.name === 'migrations')).toBe(false);
        expect(objects.every((o) => !o.definition.startsWith('--') && !o.definition.endsWith('--'))).toBe(true);
    });

    it('attaches the access method settings to the following object', () => {
        const objects = parsePgDump(fixture);

        expect(objects.find((o) => o.kind === 'TABLE' && o.name === 'role')?.definition)
            .toMatch(/^SET default_tablespace = '';\nSET default_table_access_method = heap;\n+CREATE TABLE/);
        expect(objects.find((o) => o.name === 'migrations_id_seq')?.definition).not.toContain('SET default_');
    });

    it('fails closed on output without headers or with a malformed header', () => {
        expect(() => parsePgDump('nothing here')).toThrow(SchemaSnapshotError);
        expect(() => parsePgDump(fixture.replace('; Owner: -', '; Owner'))).toThrow(SchemaSnapshotError);
    });

    it('parses a CRLF dump like an LF one', () => {
        expect(parsePgDump(fixture.replace(/\n/g, '\r\n'))).toEqual(parsePgDump(fixture));
    });

    it('parses a name containing a colon and space', () => {
        const dump = '--\n-- Name: a: b; Type: TABLE; Schema: public; Owner: -\n--\n\nCREATE TABLE public."a: b" ();\n';

        expect(parsePgDump(dump)).toEqual([{
            kind: 'TABLE',
            name: 'a: b',
            definition: 'CREATE TABLE public."a: b" ();',
        }]);
    });

    it('strips password parameters from the url', () => {
        const { args } = buildPgDumpInvocation(
            { url: 'postgres://u:p@h/db?sslpassword=k1&sslmode=require&Password=k2' } as any,
            'public',
            [],
        );

        expect(args.join(' ')).not.toMatch(/k1|k2/);
        expect(args.join(' ')).toContain('sslmode=require');
    });

    it('builds an invocation without the password on the command line', () => {
        const invocation = buildPgDumpInvocation(
            { url: 'postgres://u:s3cret@h:5432/db', password: 's3cret' } as any,
            'public',
            [],
        );

        expect(invocation.file).toBe('pg_dump');
        expect(invocation.args.join(' ')).not.toContain('s3cret');
        expect(invocation.args).toContain('--dbname=postgres://u@h:5432/db');
        expect(invocation.env.PGPASSWORD).toBe('s3cret');
        expect(invocation.args).toContain('--schema-only');
        expect(invocation.args).toContain('--schema="public"');
        expect(invocation.args).toContain('--extension=*');
    });

    it('passes host, port, user and database', () => {
        const invocation = buildPgDumpInvocation(
            {
                host: 'h', 
                port: 1, 
                user: 'u', 
                database: 'd', 
            } as any,
            'public',
            [],
        );

        expect(invocation.args).toEqual(expect.arrayContaining(['-h', 'h', '-p', '1', '-U', 'u']));
        expect(invocation.args[invocation.args.length - 1]).toBe('d');
        expect(invocation.env.PGPASSWORD).toBeUndefined();
    });

    it('quotes an excluded table as a literal pattern', () => {
        const invocation = buildPgDumpInvocation({ database: 'd' } as any, 'public', ['My"Table']);

        expect(invocation.args).toContain('--exclude-table="public"."My""Table"');
    });

    it('replaces pg_dump by the command option', () => {
        const invocation = buildPgDumpInvocation(
            { database: 'd' } as any,
            'public',
            [],
            ['docker', 'run', 'x', 'pg_dump'],
        );

        expect(invocation.file).toBe('docker');
        expect(invocation.args.slice(0, 3)).toEqual(['run', 'x', 'pg_dump']);
    });

    it('requires ssl when the connection uses it', () => {
        expect(buildPgDumpInvocation({ database: 'd', ssl: true } as any, 'public', []).env.PGSSLMODE).toBe('require');
    });

    it('returns the output of the tool', async () => {
        const text = await runTool({
            file: process.execPath,
            args: [fakeTool, `--print=${path.join(dataDir, 'pg-dump.sql')}`],
            env: {},
        }, 'pg_dump');

        expect(text).toBe(fixture);
    });

    it('hands the env to the tool', async () => {
        const text = await runTool({
            file: process.execPath,
            args: [fakeTool, '--echo-env=PGPASSWORD'],
            env: { PGPASSWORD: 'x1' },
        }, 'pg_dump');

        expect(text).toBe('x1');
    });

    it('reports the stderr of a failing tool', async () => {
        const promise = runTool({
            file: process.execPath,
            args: [fakeTool, '--exit=1', '--stderr=boom'],
            env: {},
        }, 'pg_dump');

        await expect(promise).rejects.toBeInstanceOf(SchemaSnapshotError);
        await expect(promise).rejects.toThrow('boom');
    });

    it('points at the command option when the tool is missing', async () => {
        await expect(runTool({
            file: 'does-not-exist-xyz', 
            args: [], 
            env: {}, 
        }, 'pg_dump'))
            .rejects.toThrow(/pg_dump.*command/s);
    });
});
