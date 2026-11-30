/**
 * A catalogue query and its parameters.
 */
export type MssqlStatement = {
    query: string,
    parameters: unknown[],
};
