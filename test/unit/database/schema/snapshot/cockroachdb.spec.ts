import { describe, expect, it } from 'vitest';
import {
    keyCockroachStatement,
    normalizeCockroachDefinition,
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
        expect(keyCockroachStatement('COMMENT ON TABLE public.user IS \'users\';'))
            .toEqual({ kind: 'COMMENT ON TABLE', name: 'public.user' });
        expect(keyCockroachStatement('COMMENT ON COLUMN public.user.name IS \'n\';'))
            .toEqual({ kind: 'COMMENT ON COLUMN', name: 'public.user.name' });
        expect(keyCockroachStatement('COMMENT ON INDEX public.user@idx IS \'i\';'))
            .toEqual({ kind: 'COMMENT ON INDEX', name: 'public.user@idx' });
        expect(keyCockroachStatement('COMMENT ON CONSTRAINT c ON public.user IS \'c\';'))
            .toEqual({ kind: 'COMMENT ON CONSTRAINT', name: 'c ON public.user' });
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
});
