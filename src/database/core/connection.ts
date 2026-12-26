import type { IDatabaseConnection } from './types';

/**
 * Open the connection, run `fn` and close the connection again.
 *
 * An error of `fn` wins over one of close(): what made the operation fail
 * often makes the close fail too (mysql2 refuses every command once a fatal
 * error closed the connection). If only close() fails, its error is thrown.
 *
 * Internal, not part of the barrel.
 */
export async function useDatabaseConnectionOnce<T>(
    connection: IDatabaseConnection,
    fn: () => Promise<T>,
) : Promise<T> {
    await connection.open();

    let output : T;

    try {
        output = await fn();
    } catch (e) {
        try {
            await connection.close();
        } catch {
            // the error of fn is the one to report
        }

        throw e;
    }

    await connection.close();

    return output;
}
