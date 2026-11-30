import {
    read,
    readBool,
    readInt,
    toArray,
    toBool,
} from 'envix';
import type { LogLevel } from 'typeorm';
import type { LoggerOptions } from 'typeorm/logger/LoggerOptions';
import type { DataSourceCacheOption } from '../data-source';
import { EnvironmentVariableName } from './constants';

const LOG_LEVELS : readonly LogLevel[] = [
    'query',
    'schema',
    'error',
    'warn',
    'info',
    'log',
    'migration',
];

function toLogLevel(input: string) : LogLevel | undefined {
    return LOG_LEVELS.find((level) => level === input);
}

/**
 * Parse DB_LOGGING: a boolean, 'all' or a list of typeorm log levels.
 * A list with an unknown level (or no level at all) is ignored as a whole,
 * so a typo leaves the logging of the data source file in effect.
 */
export function transformLogging(input?: string) : LoggerOptions | undefined {
    if (typeof input === 'undefined') {
        return undefined;
    }

    const value = toBool(input);

    if (typeof value === 'boolean') {
        return value;
    }

    if (input === 'all') {
        return 'all';
    }

    return toArray<LogLevel>(input, { min: 1, map: toLogLevel });
}

export function transformCache(input?: string) : DataSourceCacheOption | undefined {
    const value = toBool(input);

    if (typeof value === 'boolean') {
        return value;
    }

    if (
        input === 'redis' ||
        input === 'ioredis' ||
        input === 'database' ||
        input === 'ioredis/cluster'
    ) {
        let options : Record<string, any> | undefined;
        const envCacheOptions = read([
            EnvironmentVariableName.CACHE_OPTIONS,
            EnvironmentVariableName.CACHE_OPTIONS_ALT,
        ]);

        if (envCacheOptions) {
            options = JSON.parse(envCacheOptions);
        }

        return {
            type: input,
            options,
            alwaysEnabled: readBool([
                EnvironmentVariableName.CACHE_ALWAYS_ENABLED,
                EnvironmentVariableName.CACHE_ALWAYS_ENABLED_ALT,
            ]),
            duration: readInt([
                EnvironmentVariableName.CACHE_DURATION,
                EnvironmentVariableName.CACHE_DURATION_ALT,
            ], { strict: true }),
        };
    }

    return undefined;
}
