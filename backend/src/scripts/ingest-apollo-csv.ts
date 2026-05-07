import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ApolloCsvModule } from '../apollo-csv/apollo-csv.module';
import { DatabaseModule } from '../database/database.module';
import { ApolloCsvLookupService } from '../scraper/apollo-csv-lookup.service';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    DatabaseModule,
    ApolloCsvModule,
  ],
})
class ApolloCsvIngestModule {}

async function main(): Promise<void> {
  const logger = new Logger('ApolloCsvIngestScript');
  const app = await NestFactory.createApplicationContext(
    ApolloCsvIngestModule,
    {
      logger: ['error', 'warn', 'log'],
    },
  );

  try {
    const service = app.get(ApolloCsvLookupService);
    const summary = await service.syncCsvFolder(true);
    logger.log(
      `Apollo CSV ingest finished: files=${summary.processedFiles}, importedRows=${summary.importedRows}, skippedRows=${summary.skippedRows}, failed=${summary.failedFiles.length}`,
    );
  } finally {
    await app.close();
  }
}

void main();
