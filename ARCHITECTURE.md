# Architecture

This workspace has a Next.js frontend and a NestJS backend. The backend owns persona generation, query generation, scraping orchestration, lead enrichment, suppression, list management, and email draft generation.

## Main Flow

```text
Product input
  -> product-family detection
  -> persona reasoning
  -> query generation
  -> scrape job queue
  -> lead creation and dedupe
  -> suppression filtering
  -> fit enrichment
  -> lead inventory
  -> draft-only email review
```

## Product Profile

The lead generation form collects:

- Product name
- Product category
- Brand name
- Region
- Optional price per unit
- Optional sourced-from value
- Optional available quantity
- Optional minimum order quantity

The commercial fields are stored on `ProductProfile` and used by email draft generation to produce more concrete reasons around product fit, competitive pricing, available inventory, MOQ, sourcing, and shipping support.

## Persona Generation

Persona generation runs in two steps:

1. `POST /product-profile/query-sets/reason-personas`
   - Generates buyer persona previews.
   - Uses product-family detection and local nearest-neighbor buyer-channel anchors.
   - Rejects or retries generic/off-category persona sets.

2. `POST /product-profile/query-sets/generate-from-personas`
   - Generates source-specific queries for approved personas.
   - Persists a `QuerySet`, `Persona` rows, and `Query` rows.

Supported product families include Cleaning, Laundry, Electronics, Gaming, Casual Clothing, Professional Clothing, Footwear, Sports, Home Kitchen, Bedding, Office, Small Appliances, Healthcare, Beauty, Automotive, Food and Beverage, Toys, Furniture, Pets, Farming, Industrial, Software, Services, and General.

## Query and Scraping

Queries are grouped by persona and source:

- `googleSearch`
- `openWeb`
- `directories`

When scraping starts, the backend selects a budgeted set of enabled runnable queries. The target size is controlled by:

- `SCRAPER_TARGET_COMPANIES_PER_PRODUCT`
- `SCRAPER_EST_COMPANIES_PER_QUERY`
- `SCRAPER_MAX_QUERIES_PER_PERSONA`

Scrape jobs are queued through BullMQ and processed by workers.

## Lead Inventory

Leads store company name, domain, product, location, emails, score, status, source URL, and compliance metadata. The frontend inventory supports:

- Filtering by product, score, company, and list
- Saved list views
- List deletion with confirmation
- Inventory refresh and clear confirmation
- Location display in the `Based in` column
- Draft email review per lead

## Suppression and Unsubscribe

The suppression system prevents future contact with opted-out addresses.

- `GET /suppression/unsubscribe?email=...` adds the address to the do-not-contact list.
- Existing matching lead emails are removed.
- New lead creation/imports filter suppressed emails.
- Email draft generation blocks suppressed recipients.

Email bodies use recipient-specific unsubscribe links.

## Email Drafts

Email drafts are generated on demand and are draft-only by default. The prompt asks for company-specific reasons that emphasize:

- Existing product/category match
- Competitive pricing
- Available quantity and MOQ
- Sourcing context
- Shipping/support and replenishment fit
- Resale or operational use

The test send endpoint is dry-run only and accepts only configured test domains.

## CI

GitHub Actions runs:

- Backend `npm ci`
- Backend `npx tsc --noEmit`
- Backend unit tests
- Backend build
- Frontend `npm ci`
- Frontend build
