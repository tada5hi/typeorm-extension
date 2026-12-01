import { describe, expect, it } from 'vitest';
import type { DataSource } from 'typeorm';
import {
    keyCockroachStatement,
    normalizeCockroachDefinition,
    readCockroachSnapshot,
} from '../../../../../src/database/schema/snapshot/cockroachdb';

describe('database/schema/snapshot/cockroachdb', () => {
    it('keys the statements of SHOW CREATE ALL', () => {
        expect(keyCockroachStatement('CREATE TABLE public."role" (\n\tid INT8 NOT NULL\n);'))
            .toEqual({ kind: 'TABLE', name: 'public."role"' });
        expect(keyCockroachStatement('CREATE VIEW public.v_user (\n\tid\n) AS SELECT id FROM public."user";'))
            .toEqual({ kind: 'VIEW', name: 'public.v_user' });
        expect(keyCockroachStatement('CREATE SEQUENCE public.s1 MINVALUE 1 START 1;'))
            .toEqual({ kind: 'SEQUENCE', name: 'public.s1' });
        expect(keyCockroachStatement('CREATE TYPE public.mood AS ENUM (\'a\');'))
            .toEqual({ kind: 'TYPE', name: 'public.mood' });
        expect(keyCockroachStatement('CREATE SCHEMA other;'))
            .toEqual({ kind: 'SCHEMA', name: 'other' });
        expect(keyCockroachStatement('ALTER TABLE public."user" ADD CONSTRAINT user_role_id_fkey FOREIGN KEY (role_id) REFERENCES public."role"(id) ON DELETE CASCADE;'))
            .toEqual({ kind: 'FK CONSTRAINT', name: 'public."user" user_role_id_fkey' });
    });

    it('drops the validate statement and the comment rows', () => {
        expect(keyCockroachStatement('ALTER TABLE public."user" VALIDATE CONSTRAINT user_role_id_fkey;')).toBeNull();
        expect(keyCockroachStatement('-- Validate foreign key constraints. These can fail')).toBeNull();
    });

    it('fails closed on an unknown head', () => {
        expect(() => keyCockroachStatement('CREATE DATABASE x;')).toThrow(/statement/);
        expect(() => keyCockroachStatement('ALTER TABLE public.t ADD COLUMN x INT8;')).toThrow(/statement/);
    });

    it('removes the qualifier of the current database only', () => {
        const a = 'CREATE VIEW public.v (id) AS SELECT id FROM a.public."user";';
        const b = 'CREATE VIEW public.v (id) AS SELECT id FROM "b".public."user";';

        expect(normalizeCockroachDefinition(a, 'a')).toBe(normalizeCockroachDefinition(b, 'b'));
        expect(normalizeCockroachDefinition(a, 'a')).toBe('CREATE VIEW public.v (id) AS SELECT id FROM public."user";');
        expect(normalizeCockroachDefinition('FROM xa.public.t', 'a')).toBe('FROM xa.public.t');
        // accepted residual risk: a string literal holding "<db>.<schema>" is rewritten too
        expect(normalizeCockroachDefinition('SELECT \'a.public\'', 'a')).toBe('SELECT \'public\'');
    });

    // real SHOW CREATE ALL TABLES row (v24.3): the comments ride inside the row of their table
    const WEIRD = [
        'CREATE TABLE public."we.ird t" (',
        '\tid INT8 NOT NULL,',
        '\tname STRING NULL,',
        '\tCONSTRAINT "we.ird t_pkey" PRIMARY KEY (id ASC),',
        '\tINDEX ix (name ASC)',
        ');',
        'COMMENT ON TABLE public."we.ird t" IS \'t\';',
        'COMMENT ON COLUMN public."we.ird t".name IS \'c\';',
        'COMMENT ON INDEX public."we.ird t"@ix IS \'i\';',
    ].join('\n');

    function fake(statements: string[]) {
        const queries: string[] = [];
        const dataSource = {
            async query(sql: string) {
                queries.push(sql);

                if (sql.includes('current_database() AS')) {
                    return [{ database: 'a' }];
                }

                if (sql === 'SHOW CREATE ALL TABLES') {
                    return statements.map((create_statement) => ({ create_statement }));
                }

                if (sql.startsWith('SHOW TRIGGERS')) {
                    return [{ trigger_name: 'trg' }];
                }

                if (sql.startsWith('SHOW CREATE TRIGGER')) {
                    return [{ create_statement: 'CREATE TRIGGER trg BEFORE INSERT ON a.public.t FOR EACH ROW EXECUTE FUNCTION a.public.tf()' }];
                }

                return [];
            },
        } as unknown as DataSource;

        return { dataSource, queries };
    }

    it('keeps the comments of a table with a quoted name and reads its triggers', async () => {
        const { dataSource, queries } = fake([WEIRD]);
        const objects = await readCockroachSnapshot({
            dataSource, 
            schema: undefined, 
            isExcluded: () => false, 
        });

        expect(objects.map((o) => `${o.kind} | ${o.name}`)).toEqual([
            'TABLE | public."we.ird t"',
            'TRIGGER | trg ON public."we.ird t"',
        ]);
        expect(objects[0].definition).toContain('COMMENT ON INDEX');
        expect(objects[1].definition).toBe('CREATE TRIGGER trg BEFORE INSERT ON public.t FOR EACH ROW EXECUTE FUNCTION public.tf()');
        expect(queries).toContain('SHOW TRIGGERS FROM public."we.ird t"');
    });

    it('excludes a quoted table with its foreign key and its triggers', async () => {
        const fk = 'ALTER TABLE public."we.ird t" ADD CONSTRAINT "f k" FOREIGN KEY (id) REFERENCES public.x(id);';
        const { dataSource, queries } = fake([WEIRD, fk]);
        const objects = await readCockroachSnapshot({
            dataSource, 
            schema: undefined, 
            isExcluded: (table) => table === 'we.ird t',
        });

        expect(objects).toEqual([]);
        expect(queries.some((q) => q.startsWith('SHOW TRIGGERS'))).toBe(false);
    });
});
