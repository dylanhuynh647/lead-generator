# Database Migration Guide

The backend uses TypeORM migrations stored in `backend/src/database/migrations`.

## Run Migrations

From `backend/`:

```bash
npm run typeorm migration:run
```

To revert the last migration:

```bash
npm run typeorm migration:revert
```

With Docker Compose:

```bash
docker compose exec backend npm run typeorm migration:run
```

## Current Migrations

### RenameGoogleMapsToGoogleSearch (1746086400000)

Renames the old `google_maps` source values to `google_search` because the backend uses Apify Google Search rather than Google Maps automation.

### AddWholesaleQuerySetOutputs (1746230400000)

Adds query-set output columns:

- `apolloFilters`
- `icpScoringRubric`
- `coldEmailTemplate`
- `coldEmailPersona`

### CreateApolloCompanies (1746316800000)

Adds local Apollo CSV company storage for imported account data.

### AddProductCommercialFields (1746403200000)

Adds optional commercial product context to `product_profiles`:

- `pricePerUnit`
- `sourcedFrom`
- `availableQuantity`
- `minimumOrderQuantity`

Email draft generation uses these values to explain product fit, competitive pricing, quantity/MOQ, sourcing, and shipping support.

## Recommended Deployment Steps

1. Back up the database.
2. Run `npm run typeorm migration:run` from `backend/`.
3. Verify application startup and the relevant tables.
4. Revert only if needed with `npm run typeorm migration:revert`.

## Creating Migrations

```bash
cd backend
npm run typeorm migration:create -- src/database/migrations/DescriptiveName
```

For generated migrations:

```bash
cd backend
npm run typeorm migration:generate -- src/database/migrations/DescriptiveName
```
