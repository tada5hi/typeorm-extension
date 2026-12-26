import type { IDatabaseConnection } from './types';

/**
 * Run `fn`, then `cleanup` in any case. An error of `fn` wins over one of
 * `cleanup`: what made the operation fail often makes its cleanup fail too
 * (mysql2 refuses every command once a fatal error closed the connection).
 *
 * Internal, not part of the barrel.
 */
export async function runWithCleanup<T>(
    fn: () => Promise<T>,
    cleanup: () => Promise<unknown>,
) : Promise<T> {
    let output : T;

    try {
        output = await fn();
    } catch (e) {
        await cleanup().catch(() => undefined);

        throw e;
    }

    await cleanup();

    return output;
}

/**
 * Open the connection, run `fn` and close the connection again.
 *
 * Internal, not part of the barrel.
 */
export async function runWithConnection<T>(
    connection: IDatabaseConnection,
    fn: () => Promise<T>,
) : Promise<T> {
    await connection.open();

    return runWithCleanup(fn, () => connection.close());
}
