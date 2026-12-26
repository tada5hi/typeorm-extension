// #region example
import { Catch, ConflictException } from '@nestjs/common';
import type { ArgumentsHost } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { QueryFailedError } from 'typeorm';
import { isDatabaseUniqueViolationError } from 'typeorm-extension';

@Catch(QueryFailedError)
export class DatabaseExceptionFilter extends BaseExceptionFilter {
    override catch(error: QueryFailedError, host: ArgumentsHost) {
        super.catch(
            isDatabaseUniqueViolationError(error) ? new ConflictException('Already exists') : error,
            host,
        );
    }
}
// #endregion example
