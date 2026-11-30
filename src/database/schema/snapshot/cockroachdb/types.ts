import type { PostgresStatement } from '../postgres/types';

export type CockroachStatements = Record<
    'session' | 'unread' | 'relations' | 'columns' | 'owners' | 'types' | 'routines' | 'comments',
    PostgresStatement
>;
