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
- `npm run test`
- `npm run test:e2e`
- `npm run apollo:ingest`

Frontend:

- `npm run dev`
- `npm run build`
- `npm run lint`
