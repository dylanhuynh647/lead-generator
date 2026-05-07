# Setup Guide

This guide covers local development for the lead generator workspace.

## Prerequisites

- Node.js 20+
- npm
- Docker and Docker Compose
- A `.env` file based on `.env.example`

## Environment configuration

Copy the example file and set the values you need:

```bash
copy .env.example .env
```

Important variables:

- `DATABASE_URL` - backend database connection string
- `REDIS_URL` - backend cache/queue connection string
- `NEXT_PUBLIC_API_URL` - browser-visible API base URL
- `NEXT_PUBLIC_MAX_PERSONAS` - persona cap for the frontend, default `10`
- `OPENROUTER_API_KEY` - required for AI-powered persona/query generation
- `APP_PUBLIC_URL` or `PUBLIC_API_URL` - public backend URL used for unsubscribe links
- `OUTREACH_UNSUBSCRIBE_URL` - optional override; use `/suppression/unsubscribe?email={{email}}`
- `TEST_EMAIL_ALLOWED_DOMAINS` - comma-separated domains allowed by the dry-run test email endpoint
- `SCRAPER_TARGET_COMPANIES_PER_PRODUCT` - desired lead quantity per product run
- `SCRAPER_EST_COMPANIES_PER_QUERY` - planning estimate used to budget scrape queries

## Run with Docker Compose

```bash
docker compose up --build
```

Services exposed by default:

- Frontend: `http://localhost:3000`
- Backend: `http://localhost:4000`
- Postgres: `localhost:5432`
- Redis: `localhost:6379`

## Run locally without Docker

Backend:

```bash
cd backend
npm install
npm run start:dev
```

Frontend:

```bash
cd frontend
npm install
npm run dev
```

## Useful scripts

Backend:

- `npm run start:dev`
- `npx tsc --noEmit`
- `npm run test`
- `npm run test:e2e`
- `npm run build`
- `npm run apollo:ingest`

Frontend:

- `npm run dev`
- `npm run build`
- `npm run lint`

## Lead Generation Inputs

The required fields are product name, product category, brand name, and region. Optional commercial fields improve persona reasoning and email draft reasons:

- Price per unit
- Sourced from
- Available quantity
- Minimum order quantity

These values are stored on the product profile and reused when generating email drafts for leads tied to that product.
