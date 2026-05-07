# AI Lead Generator

A full-stack lead discovery workspace for generating product-specific buyer personas, building source-specific queries, scraping leads, reviewing fit, and preparing human-reviewed email drafts.

## What It Does

- Generates buyer personas from a product, category, brand name, and region.
- Uses product-family targeting, local embedding-style nearest-neighbor anchors, and alignment checks to avoid generic or off-category personas.
- Supports commercial product context such as price per unit, source country, available quantity, and minimum order quantity.
- Builds source-specific search queries for web, directory, and Google Search style discovery.
- Queues scraping jobs, enriches leads, scores fit, and filters do-not-contact addresses.
- Generates draft-only outreach emails with working unsubscribe links.
- Provides lead inventory, saved lists, filtering, CSV upload, export, and email draft review.
- Runs backend unit tests and frontend/backend builds in GitHub Actions.

## Product Families

Persona targeting recognizes these product families:

Cleaning, Laundry, Electronics, Gaming, Casual Clothing, Professional Clothing, Footwear, Sports, Home Kitchen, Bedding, Office, Small Appliances, Healthcare, Beauty, Automotive, Food and Beverage, Toys, Furniture, Pets, Farming, Industrial, Software, Services, and General.

## Project Layout

- `frontend/` - Next.js app and UI.
- `backend/` - NestJS API, workers, TypeORM entities, migrations, and services.
- `.github/workflows/ci.yml` - CI for backend typecheck/tests/build and frontend build.
- `docker-compose.yml` - Local Postgres, Redis, backend, worker, and frontend stack.

## Quick Start

```bash
docker compose up --build
```

Then open:

- Frontend: `http://localhost:3000`
- Backend: `http://localhost:4000`

Local development:

```bash
cd backend
npm install
npm run start:dev
```

```bash
cd frontend
npm install
npm run dev
```

## Useful Commands

Backend:

```bash
cd backend
npx tsc --noEmit
npm test -- --runInBand
npm run build
npm run typeorm migration:run
```

Frontend:

```bash
cd frontend
npm run build
npm run dev
```

## Compliance Notes

Email sending is intentionally guarded. Draft generation does not send real email. The dry-run test endpoint only allows configured test domains.

Unsubscribe links use:

```text
/suppression/unsubscribe?email={{email}}
```

Unsubscribed addresses are added to the suppression list, stripped from existing leads, excluded from future lead creation/imports, and blocked from email draft recipients.

## Documentation

- [Setup Guide](SETUP.md)
- [Architecture](ARCHITECTURE.md)
- [Migrations](MIGRATIONS.md)
- [Backend API](backend/README.md)
- [Frontend Notes](frontend/README.md)
