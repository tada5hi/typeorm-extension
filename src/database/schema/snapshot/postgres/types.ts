/**
 * A catalogue query and its parameters.
 */
export type PostgresStatement = {
    query: string,
    parameters: unknown[],
};

export type PostgresStatements = Record<
    'version' | 'relations' | 'columns' | 'constraints' | 'indexes' | 'triggers' |
    'routines' | 'sequences' | 'types' | 'extensions' | 'comments',
    PostgresStatement
>;
