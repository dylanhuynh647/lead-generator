import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migration: Rename google_maps source to google_search
 *
 * Context: The location-based search source was renamed from 'google_maps' to 'google_search'
 * to accurately reflect that the backend uses the Apify Google Search Scraper (not Google Maps API).
 *
 * This migration updates all persisted enum values across affected tables.
 */
export class RenameGoogleMapsToGoogleSearch1746086400000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    // Update leads table: sourceType enum
    await queryRunner.query(
      `UPDATE "leads" SET "sourceType" = 'google_search' WHERE "sourceType"::text = 'google_maps'`,
    );

    // Update scrape_jobs table: sourceType enum
    await queryRunner.query(
      `UPDATE "scrape_jobs" SET "sourceType" = 'google_search' WHERE "sourceType"::text = 'google_maps'`,
    );

    // Update queries table: sourceType enum
    // queries.sourceType enum only allows camelCase source values.
    await queryRunner.query(
      `UPDATE "queries" SET "sourceType" = 'googleSearch' WHERE "sourceType"::text = 'google_maps'`,
    );

    // Update any remaining references in queries table where QuerySourceType used 'googleMaps'
    // This query updates only if it exists in the database
    await queryRunner.query(
      `UPDATE "queries" SET "sourceType" = 'googleSearch' WHERE "sourceType"::text = 'googleMaps'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Intentionally no-op: old enum values may not exist in current enum definitions.
    await queryRunner.query('SELECT 1');
  }
}
