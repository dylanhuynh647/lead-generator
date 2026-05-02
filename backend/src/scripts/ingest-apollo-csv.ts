import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DatabaseModule } from '../database/database.module';
import { ApolloCompany } from '../entities/apollo-company.entity';
import { ApolloCsvLookupService } from '../scraper/apollo-csv-lookup.service';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    DatabaseModule,
    TypeOrmModule.forFeature([ApolloCompany]),
  ],
  providers: [ApolloCsvLookupService],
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
