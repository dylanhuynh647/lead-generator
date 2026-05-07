import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddWholesaleQuerySetOutputs1746230400000
  implements MigrationInterface
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "query_sets" ADD COLUMN IF NOT EXISTS "apolloFilters" jsonb`,
    );
    await queryRunner.query(
      `ALTER TABLE "query_sets" ADD COLUMN IF NOT EXISTS "icpScoringRubric" jsonb`,
    );
    await queryRunner.query(
      `ALTER TABLE "query_sets" ADD COLUMN IF NOT EXISTS "coldEmailTemplate" text`,
    );
    await queryRunner.query(
      `ALTER TABLE "query_sets" ADD COLUMN IF NOT EXISTS "coldEmailPersona" text`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "query_sets" DROP COLUMN IF EXISTS "coldEmailPersona"`,
    );
    await queryRunner.query(
      `ALTER TABLE "query_sets" DROP COLUMN IF EXISTS "coldEmailTemplate"`,
    );
    await queryRunner.query(
      `ALTER TABLE "query_sets" DROP COLUMN IF EXISTS "icpScoringRubric"`,
    );
    await queryRunner.query(
      `ALTER TABLE "query_sets" DROP COLUMN IF EXISTS "apolloFilters"`,
    );
  }
}
