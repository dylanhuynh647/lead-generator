# AI Lead Generator

An intelligent, full-stack platform for automating lead discovery through AI-powered buyer persona generation, source-specific search query optimization, web scraping, and lead enrichment.

## Features

🤖 **AI-Powered Personas**: Automatically generate realistic buyer personas for your target market using advanced LLM reasoning.

🔍 **Multi-Source Querying**: Create optimized search queries for:
- Open web search (Google, Bing, etc.)
- Business directories (LinkedIn, industry-specific)
- Location-based discovery via Apify Google Search scraper

🕷️ **Intelligent Scraping**: Automated lead discovery across multiple sources with:
- Deduplication and data normalization
- Result parsing and enrichment
- Retry logic and error handling

📊 **Lead Enrichment**: Validate and enrich discovered leads with:
- Company fit scoring based on AI analysis
- Email and phone verification
- Decision-maker identification
- Compliance checking (blocklists, suppression lists)

✉️ **Email Engine**: Generate AI-powered email drafts and manage campaigns with tracking.

## What's included

- `frontend/` - Next.js app for generating and editing query sets and lead runs.
- `backend/` - NestJS API, workers, and pipeline services for profiles, scraping, enrichment, and email operations.
- `docker-compose.yml` - Local development stack with Postgres, Redis, backend, worker, and frontend.

## Documentation

- **[Setup Guide](SETUP.md)** - Environment configuration and local development
- **[Architecture & Workflow](ARCHITECTURE.md)** - High-level system design and algorithms
- **[Frontend Notes](frontend/README.md)** - Frontend-specific documentation
- **[Backend API Reference](backend/README.md)** - Complete API endpoint documentation

## Quick start

### Using Docker Compose (Recommended)

```bash
# Build and start all services
docker compose up --build
```

Then open:

- **Frontend**: http://localhost:3000
- **Backend**: http://localhost:4000

### Running Locally

**Backend:**
```bash
cd backend
npm install
npm run start:dev
```

**Frontend:**
```bash
cd frontend
npm install
npm run dev
```

## Workflow at a Glance

1. **Define Your Target**: Enter product name, category, and target region
2. **AI Generates Personas**: System creates buyer personas based on market analysis
3. **Review & Customize**: Edit personas and configure search queries
4. **Configure Sources**: Enable/disable scraping from web search, directories, and location-based search
5. **Start Discovery**: Launch automated scraping across all enabled sources
6. **Enrich Results**: System validates and enriches discovered leads
7. **Review & Export**: View leads with fit scores and export for outreach

## Configuration

### Required Environment Variables

```bash
# Database
DATABASE_URL=postgresql://user:password@localhost:5432/lead_generator
REDIS_URL=redis://localhost:6379

# API Communication
NEXT_PUBLIC_API_URL=http://localhost:4000

# AI & LLM
OPENROUTER_API_KEY=your_openrouter_key

# Optional: Persona cap (default: 10)
NEXT_PUBLIC_MAX_PERSONAS=10

# Enrichment & Scraping
APOLLO_API_KEY=your_apollo_key
APOLLO_CSV_PATH=./data/apollo_csv  # Directory for Apollo CSV imports
APIFY_TOKEN=your_apify_token

# Scraping Config (Location-based search uses Apify Google Search Scraper)
SCRAPER_APIFY_GOOGLE_SEARCH_ENABLED=true
SCRAPER_ALLOW_GOOGLE_MAPS_AUTOMATION=true  # Legacy; kept for backward compatibility
SCRAPER_APIFY_GOOGLE_SEARCH_MAX_RESULTS=12
```

See [Setup Guide](SETUP.md) for detailed configuration instructions.

## System Architecture

### High-Level Flow

```
User Input
    ↓
AI Persona Reasoning
    ↓
Query Generation (Multi-Source)
    ↓
Scraping Pipeline
    ↓
Lead Deduplication
    ↓
Lead Enrichment
    ↓
Compliance Filtering
    ↓
Email Engine / Export
```

For detailed architecture and algorithm information, see [Architecture & Workflow](ARCHITECTURE.md).

### Technology Stack

**Frontend:**
- Next.js 16+ for server-side and client-side rendering
- React 18 with TypeScript
- Tailwind CSS for styling
- shadcn/ui for component library
- anime.js for animations

**Backend:**
- NestJS for API structure
- PostgreSQL (TypeORM) for persistence
- Redis for caching and job queues
- BullMQ for background job processing
- Playwright & Cheerio for scraping
- Apify for managed scrapers

**AI/ML:**
- OpenRouter API for LLM access (GPT-4, Claude, etc.)
- Custom prompts for persona and query generation

## Key Development Commands

### Backend

```bash
cd backend
npm run start:dev          # Start in watch mode
npm run test              # Run unit tests
npm run test:e2e          # Run E2E tests
npm run test:cov          # Test with coverage
npm run apollo:ingest     # Ingest Apollo CSV data
npm run lint              # Run ESLint
```

### Frontend

```bash
cd frontend
npm run dev               # Start dev server (http://localhost:3000)
npm run build             # Build for production
npm run lint              # Run Next.js linting
```

### Docker

```bash
docker compose up         # Start all services
docker compose down       # Stop all services
docker compose logs -f    # Follow logs
docker compose exec backend bash  # Shell into backend
```

## Performance & Scalability

- **Persona Generation**: ~30-60 seconds per session
- **Query Generation**: Parallel, source-specific optimization
- **Scraping**: Queued, parallelizable across multiple workers
- **Enrichment**: Batched API calls for efficiency
- **Database**: Optimized for lead storage and querying

## Contributing

When adding new features:

1. Update [ARCHITECTURE.md](ARCHITECTURE.md) with high-level changes
2. Add tests (unit for backend, integration preferred)
3. Update relevant README files
4. Ensure docker-compose still works end-to-end

## Migration Notes

### Enum Value Changes (v2.0)

**What changed:** The location-based search source was renamed from `google_maps` to `google_search` to accurately reflect that it uses the **Apify Google Search Scraper** (not the Google Maps API).

**Database Impact:**
- `lead.source_type` enum values: `'google_maps'` → `'google_search'`
- `scrape_job.source_type` enum values: `'google_maps'` → `'google_search'`
- `query.source_type` enum values: `'google_maps'` → `'google_search'` (for location-based queries)

**Migration Required:**
If upgrading from a prior version with existing data, run the following database migration:

```sql
-- Update lead table
ALTER TABLE lead DROP CONSTRAINT IF EXISTS "CHK_lead_source_type";
UPDATE lead SET source_type = 'google_search' WHERE source_type = 'google_maps';

-- Update scrape_job table
ALTER TABLE scrape_job DROP CONSTRAINT IF EXISTS "CHK_scrape_job_source_type";
UPDATE scrape_job SET source_type = 'google_search' WHERE source_type = 'google_maps';

-- Update query table
ALTER TABLE query DROP CONSTRAINT IF EXISTS "CHK_query_source_type";
UPDATE query SET source_type = 'google_search' WHERE source_type = 'google_maps';
```

Alternatively, use the TypeORM migration: `npm run typeorm migration:run`

## Troubleshooting

**API Connection Issues:**
- Ensure `NEXT_PUBLIC_API_URL` is set correctly in frontend
- Check backend is running: `curl http://localhost:4000/health`

**Database Errors:**
- Verify `DATABASE_URL` connection string
- Check PostgreSQL is running and accessible
- See [Setup Guide](SETUP.md) for migration steps

**Scraping Failures:**
- Check `APIFY_TOKEN` and API quotas (required for location-based search)
- Verify `SCRAPER_APIFY_GOOGLE_SEARCH_ENABLED=true` is set
- Verify source URLs are accessible
- Check Redis is running for job queue

**LLM Errors:**
- Verify `OPENROUTER_API_KEY` is valid
- Check API quota and rate limits
- See backend logs for detailed error messages

For more help, see individual service READMEs or check backend logs with `docker compose logs backend`.