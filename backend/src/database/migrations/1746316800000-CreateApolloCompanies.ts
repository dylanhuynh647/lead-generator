import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateApolloCompanies1746316800000
  implements MigrationInterface
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "apollo_companies" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "sourceFile" text NOT NULL,
        "rowNumber" integer NOT NULL,
        "companyName" text NOT NULL,
        "normalizedName" text NOT NULL,
        "domain" text,
        "website" text,
        "industry" text,
        "location" text,
        "employeeCount" integer,
        "raw" jsonb,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_apollo_companies_id" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_apollo_company_source_row" UNIQUE ("sourceFile", "rowNumber")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_apollo_companies_domain" ON "apollo_companies" ("domain")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_apollo_companies_normalizedName" ON "apollo_companies" ("normalizedName")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_apollo_companies_industry" ON "apollo_companies" ("industry")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_apollo_companies_location" ON "apollo_companies" ("location")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "apollo_companies"`);
  }
}
