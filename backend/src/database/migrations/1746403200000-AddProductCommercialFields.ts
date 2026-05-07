import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddProductCommercialFields1746403200000
  implements MigrationInterface
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "product_profiles" ADD COLUMN IF NOT EXISTS "pricePerUnit" text`,
    );
    await queryRunner.query(
      `ALTER TABLE "product_profiles" ADD COLUMN IF NOT EXISTS "sourcedFrom" text`,
    );
    await queryRunner.query(
      `ALTER TABLE "product_profiles" ADD COLUMN IF NOT EXISTS "availableQuantity" text`,
    );
    await queryRunner.query(
      `ALTER TABLE "product_profiles" ADD COLUMN IF NOT EXISTS "minimumOrderQuantity" text`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "product_profiles" DROP COLUMN IF EXISTS "minimumOrderQuantity"`,
    );
    await queryRunner.query(
      `ALTER TABLE "product_profiles" DROP COLUMN IF EXISTS "availableQuantity"`,
    );
    await queryRunner.query(
      `ALTER TABLE "product_profiles" DROP COLUMN IF EXISTS "sourcedFrom"`,
    );
    await queryRunner.query(
      `ALTER TABLE "product_profiles" DROP COLUMN IF EXISTS "pricePerUnit"`,
    );
  }
}
