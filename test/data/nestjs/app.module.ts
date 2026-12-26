// #region example
import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { createDataSource } from './create-data-source';
import { DatabaseExceptionFilter } from './database-exception.filter';
import { buildDatabaseOptions } from './options';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { PaymentsService } from './payments.service';

@Module({
    imports: [
        TypeOrmModule.forRootAsync({
            useFactory: () => buildDatabaseOptions(),
            dataSourceFactory: createDataSource,
        }),
    ],
    controllers: [OrdersController],
    providers: [
        OrdersService,
        PaymentsService,
        { provide: APP_FILTER, useClass: DatabaseExceptionFilter },
    ],
})
export class AppModule {}
// #endregion example
