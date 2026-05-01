# AI Lead Generator

This AI Lead Generator is a full-stack lead discovery workspace for building buyer personas, generating source-specific search queries, enriching leads, and launching scraping runs.

## What’s included

- `frontend/` - Next.js app for generating and editing query sets and lead runs.
- `backend/` - NestJS API, workers, and pipeline services for profiles, scraping, enrichment, and email operations.
- `docker-compose.yml` - Local development stack with Postgres, Redis, backend, worker, and frontend.

## Main docs

- [Setup guide](SETUP.md)
- [Frontend notes](frontend/README.md)
- [Backend API reference](backend/README.md)

## Quick start

The fastest path is Docker Compose:

```bash
docker compose up --build
```

Then open:

- Frontend: http://localhost:3000
- Backend: http://localhost:4000

## Key environment variables

- `DATABASE_URL` and `REDIS_URL` are required by the backend.
- `NEXT_PUBLIC_API_URL` points the browser app at the API.
- `NEXT_PUBLIC_MAX_PERSONAS` caps persona creation in the frontend. Default: `10`.
