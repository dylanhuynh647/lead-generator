# Database Migration Guide

This document explains how to run the database migrations for this project.

## Overview

The project uses TypeORM for database migrations. All migrations are stored in `src/database/migrations/`.

## Running Migrations

### Prerequisites

1. Ensure your `.env` file has the correct `DATABASE_URL` configured
2. PostgreSQL server must be running and accessible
3. Backend dependencies must be installed: `npm install`

### Method 1: Using TypeORM CLI (Recommended)

```bash
cd backend

# Run all pending migrations
npm run typeorm migration:run

# Revert the last migration
npm run typeorm migration:revert
```

### Method 2: Using Docker Compose

If running the application in Docker, migrations can be run before starting the app:

```bash
# Run migrations in the backend container
docker compose exec backend npm run typeorm migration:run
```

## Current Migrations

### 1. RenameGoogleMapsToGoogleSearch (1746086400000)

**Purpose:** Rename the `google_maps` source to `google_search` to reflect that the backend uses Apify Google Search Scraper instead of the Google Maps API.

**Changes:**
- Updates `lead.source_type` enum values: `'google_maps'` → `'google_search'`
- Updates `scrape_job.source_type` enum values: `'google_maps'` → `'google_search'`
- Updates `query.source_type` enum values: `'google_maps'` → `'google_search'` and `'googleMaps'` → `'googleSearch'`

**Deployment Steps:**

1. **Backup your database** before running migrations:
   ```bash
   pg_dump $DATABASE_URL > backup_$(date +%s).sql
   ```

2. **Run the migration:**
   ```bash
   npm run typeorm migration:run
   ```

3. **Verify the migration:**
   ```sql
   -- Check that values were updated
   SELECT DISTINCT source_type FROM lead;
   SELECT DISTINCT source_type FROM scrape_job;
   ```

4. **If rollback is needed:**
   ```bash
   npm run typeorm migration:revert
   ```

## Troubleshooting

**"Cannot find module 'data-source'" error:**
- Ensure you're running the command from the `backend/` directory
- Make sure `tsconfig.json` is properly configured

**"Database connection failed" error:**
- Verify your `DATABASE_URL` in `.env` is correct
- Ensure PostgreSQL is running: `psql -U postgres -c "SELECT 1"`

**Migration shows "Already run" but query shows old values:**
- Check that you're connected to the correct database
- Verify the migration timestamp is correct
- Check TypeORM's migration history table: `SELECT * FROM typeorm_metadata WHERE type='migration'`

## Creating New Migrations

To create a new migration:

```bash
# Generate a new migration file (auto-detects schema changes)
npm run typeorm migration:generate -- src/database/migrations/DescriptiveName

# Or create an empty migration template
npm run typeorm migration:create -- src/database/migrations/DescriptiveName
```

## Development vs. Production

- **Development:** `synchronize: true` in `database.module.ts` means schema changes are auto-applied on startup
- **Production:** Always use explicit migrations; `synchronize: false` prevents auto-schema changes

## Additional Resources

- [TypeORM Migrations Documentation](https://typeorm.io/migrations)
- [PostgreSQL Backup/Restore Guide](https://www.postgresql.org/docs/current/backup-dump.html)
