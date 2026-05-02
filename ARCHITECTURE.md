# AI Lead Generator - Architecture & Workflow Guide

This document provides a high-level overview of how the AI Lead Generator system works, from user input through lead discovery and enrichment.

## System Overview

The Lead Generator is a full-stack application that automates lead discovery through AI-powered buyer persona generation, source-specific search query creation, web scraping, and lead enrichment.

### Architecture Diagram Flow

```
User Input → AI Persona Reasoning → Query Generation → Scraping → Lead Enrichment → Email Engine
```

## Core Workflow

### Phase 1: Product Profile & Persona Generation

**User Input:**
- Product name
- Product category
- Supplier company name (optional)
- Target region

**Process:**
1. Frontend sends input to `POST /product-profile/query-sets/reason-personas`
2. Backend AI service (using OpenRouter) generates buyer personas
3. AI reasons about who would realistically purchase the product in the given region
4. System returns persona previews for user review

**Output:** Persona metadata (name, business type, reasoning) without queries yet

### Phase 2: Query Generation

**User Action:** User approves personas and proceeds

**Process:**
1. Frontend sends personas to `POST /product-profile/query-sets/generate-from-personas`
2. Backend generates source-specific queries for each persona:
   - **Open Web**: Generic search terms (3-5 words, e.g., "furniture wholesaler Toronto")
   - **Directories**: Directory-specific queries (e.g., "furniture" category + location)
   - **Apify Google Search**: Location-based business searches optimized for Apify Google Search Scraper (3-5 words, e.g., "furniture distributors Toronto")

**Query Generation Rules:**
- Query optimization removes generic words (buyer, wholesale, purchasing, etc.)
- Location-based filtering ensures geographic relevance
- Performance tracking stores historical effectiveness of queries

**Output:** Query set with enabled/disabled status for each source

### Phase 3: Query Curation & Editing

**User Actions:**
- Enable/disable specific queries
- Edit query text
- Add manual queries
- Review query performance history (if available)

**Data Structure:**
```typescript
interface Persona {
  id: string;
  name: string;
  businessType: string;
  reasoning: string;
  enabled: boolean;
  queries: {
    openWeb: Query[];
    directories: Query[];
    googleSearch: Query[];  // Location-based search via Apify Google Search Scraper
  }
}
```

### Phase 4: Scraping & Lead Discovery

**User Action:** Click "Start Scraping"

**Process:**
1. Frontend initiates `POST /product-profile/query-sets/:id/start-scraping`
2. Backend validates queries and creates scrape jobs per enabled query
3. Jobs queued in BullMQ (Redis-based job queue)
4. Worker service consumes jobs and executes scraping:
   - **Open Web**: Apify Google Search Scraper
   - **Directories**: Target-specific directory APIs
   - **Apify Google Search**: Apify Google Search Scraper (location-based discovery)
5. Raw results parsed and deduplicated
6. Leads stored in database with source tracking

**Output:** Raw leads with contact info and company metadata

### Phase 5: Lead Enrichment

**Enrichment Pipeline:**
1. **Company Fit Scoring**: AI evaluates company fit based on:
   - Company size
   - Industry alignment
   - Geographic fit
   - Business type match

2. **Data Enrichment** (via Apollo & Enrichment APIs):
   - Phone number validation
   - Email verification
   - Company details augmentation
   - Decision-maker identification

3. **Compliance & Suppression**:
   - Email blocklist filtering
   - Suppression list checking
   - Do-not-contact compliance

**Output:** Enriched leads with confidence scores and decision-maker info

### Phase 6: Lead Export & Email Engine

**Features:**
- Export leads as CSV/XLS
- Generate AI-powered email drafts
- Track email campaigns
- List management (include/exclude)

## Data Flow & Architecture

### Backend Services

1. **API Server** (NestJS):
   - RESTful endpoints for all operations
   - Request validation & error handling
   - Authentication (if required)

2. **AI Service**:
   - Persona generation using LLM
   - Query optimization
   - Company fit scoring
   - Email draft generation

3. **Scraper Service**:
   - Query execution across multiple sources
   - Result parsing & deduplication
   - Error handling & retry logic

4. **Enrichment Service**:
   - Apollo API integration
   - Verification & validation
   - Data normalization

5. **Email Engine**:
   - Email draft generation
   - Campaign management
   - Template handling

6. **Worker** (Node.js):
   - Background job processing (BullMQ)
   - Async scraping operations
   - Email queue processing

### Frontend (Next.js)

1. **Form Interface**: Product profile entry & configuration
2. **Persona Review**: AI-generated personas display
3. **Query Management**: Edit, enable/disable, and review queries
4. **Scraping Monitor**: Real-time job status updates
5. **Lead Display**: Results viewing and export
6. **Email Interface**: Draft generation and campaign setup

### Database Schema

**Key Entities:**
- `ProductProfile`: User-defined product info
- `QuerySet`: Complete personas + queries for a product
- `Persona`: Buyer persona definition
- `Query`: Individual search query
- `ScrapeJob`: Scraping task tracking
- `Lead`: Discovered contact
- `LeadEnrichment`: Enrichment data per lead
- `EmailEngineJob`: Email workflow tracking

## Algorithm Highlights

### Persona Generation Algorithm

```
1. Input: Product name, category, region, supplier company
2. Create context prompt with market analysis
3. LLM generates 5-10 realistic buyer personas
4. Each persona includes:
   - Target business type
   - Estimated company size
   - Decision-making role
   - Purchase drivers
   - Reasoning for why they'd buy
5. Output: Persona list with metadata
```

### Query Optimization Algorithm

```
1. For each persona:
   a. Extract business type, location, product keywords
   b. Generate 3-5 base queries per source
   c. For each query:
      - Remove banned words (buyer, wholesale, etc.)
      - Remove generic words
      - Ensure location relevance
      - Verify query length (3-5 words for Maps)
   d. Deduplicate queries across personas
2. Assign quality scores (if historical data exists)
3. Mark for user review/editing
```

### Lead Deduplication

```
1. Group leads by normalized email or phone
2. Keep record with highest confidence score
3. Merge supplementary data from duplicates
4. Flag records for manual review if conflict
```

### Company Fit Scoring

```
Score = (0.3 × industry_match) + 
        (0.3 × size_match) + 
        (0.2 × geographic_match) + 
        (0.1 × role_match) + 
        (0.1 × contact_validity)

Each component scored 0-100 based on defined criteria
```

## Key Technologies

- **Frontend**: Next.js, React, TypeScript, Tailwind CSS, shadcn/ui
- **Backend**: NestJS, TypeScript
- **AI/LLM**: OpenRouter API
- **Scraping**: Apify, Playwright, Cheerio
- **Job Queue**: BullMQ (Redis)
- **Database**: PostgreSQL (TypeORM)
- **Cache**: Redis
- **Enrichment**: Apollo API

## Configuration

### Environment Variables

**Critical:**
- `DATABASE_URL`: PostgreSQL connection string
- `REDIS_URL`: Redis connection string
- `OPENROUTER_API_KEY`: LLM API access
- `NEXT_PUBLIC_API_URL`: Frontend API endpoint

**Scraping:**
- `SCRAPER_APIFY_GOOGLE_SEARCH_ENABLED`: Enable/disable Apify Google Search for location-based discovery
- `SCRAPER_ALLOW_GOOGLE_MAPS_AUTOMATION`: Legacy configuration (kept for backward compatibility)
- `SCRAPER_APIFY_GOOGLE_SEARCH_MAX_RESULTS`: Results per Apify Google Search query
- `APIFY_TOKEN`: Required for Apify Google Search Scraper

**Enrichment:**
- `APOLLO_API_KEY`: Apollo enrichment API
- `APIFY_TOKEN`: Apify scraper token

## Extensibility

### Adding New Sources

1. Implement `QuerySourceType` in database models
2. Add source label and accent colors to frontend
3. Create source-specific query generator in AI service
4. Implement scraper adapter (Apify, API, custom)
5. Add deduplication logic for source

### Adding Enrichment Providers

1. Create adapter service in `src/enrichment/adapters`
2. Implement `EnrichmentProvider` interface
3. Register in enrichment module
4. Configure API credentials

## Recent Changes & Migration Notes

### v2.0: Source Rename (google_maps → google_search)

**Context:** The location-based search source was renamed from `google_maps` to `google_search` to accurately reflect that the backend uses the **Apify Google Search Scraper**, not the Google Maps API.

**Changes:**
- `LeadSourceType.GOOGLE_SEARCH = 'google_search'` (replaces `'google_maps'`)
- `QuerySourceType.GOOGLE_SEARCH = 'googleSearch'` (replaces `'googleMaps'`)
- All adapter files renamed: `maps.adapter.ts` → `google-search.adapter.ts`
- Environment variables clarified: `SCRAPER_APIFY_GOOGLE_SEARCH_ENABLED` preferred
- Legacy toggle `SCRAPER_ALLOW_GOOGLE_MAPS_AUTOMATION` retained for backward compatibility

**Database Migration Required:**

If upgrading from a prior version, existing database records must be updated:

```sql
-- Update enum values in all affected tables
UPDATE lead SET source_type = 'google_search' WHERE source_type = 'google_maps';
UPDATE scrape_job SET source_type = 'google_search' WHERE source_type = 'google_maps';
UPDATE query SET source_type = 'google_search' WHERE source_type = 'google_maps';
```

Alternatively, run TypeORM migrations:
```bash
cd backend
npm run typeorm migration:run
```

**Frontend Impact:**
- Query data structures now use `googleSearch` property instead of `googleMaps`
- UI labels updated to reflect "Apify Google Search" source
- Animated scroll guide added to enhance user onboarding

## Performance Considerations

- **Query Generation**: Async, typically 30-60 seconds per session
- **Scraping**: 10-60 seconds per query depending on source
- **Enrichment**: Batched, typically 2-5 seconds per batch of 100 leads
- **Email Drafts**: Generated on-demand, typically 5-10 seconds

## Error Handling & Recovery

- Scrape job failures trigger retry (max 3 attempts)
- Invalid emails filtered at enrichment stage
- Partial lead sets returned if some queries fail
- All user actions logged for debugging
