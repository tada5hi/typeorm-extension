/**
 * A catalogue query and its parameters.
 */
export type PostgresStatement = {
    query: string,
    parameters: unknown[],
};

export type PostgresStatements = Record<
    'version' | 'unread' | 'relations' | 'columns' | 'constraints' | 'indexes' | 'triggers' | 'rules' |
    'policies' | 'routines' | 'sequences' | 'types' | 'collations' | 'extensions' | 'comments',
    PostgresStatement
>;
