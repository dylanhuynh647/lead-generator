# Backend API Reference

This package contains the NestJS API for lead generation, scraping, lead enrichment, lists, suppression, company-fit scoring, and email workflows.

## Base URL

- Local development: `http://localhost:4000`
- Compose networking: `http://backend:4000`

## Health and admin

- `GET /health` - API health check.
- `GET /health/process` - process-level health and runtime info.
- `POST /admin/clear-database` - clears local data.

## Product profiles and query sets

Controller: `product-profile`

- `GET /product-profile` - returns the latest product profile.
- `POST /product-profile` - creates a product profile.
- `PUT /product-profile/:id` - updates a product profile.
- `POST /product-profile/generate-and-search` - generates personas, queries, and starts lead generation.
- `POST /product-profile/query-sets/generate` - generates a query set from a product profile.
- `POST /product-profile/query-sets/reason-personas` - returns AI persona reasoning previews.
- `POST /product-profile/query-sets/generate-from-personas` - generates a query set from supplied personas.
- `GET /product-profile/query-sets/:id` - fetches a query set.
- `PUT /product-profile/query-sets/:id` - updates personas and queries in a query set.
- `POST /product-profile/query-sets/:id/regenerate` - regenerates personas and queries.
- `POST /product-profile/query-sets/:id/start-scraping` - queues scraping jobs for enabled queries.

## Leads

Controller: `leads`

- `GET /leads` - lists leads.
- `GET /leads/export` - exports leads.
- `POST /leads` - creates a lead.
- `POST /leads/bulk` - creates multiple leads.
- `POST /leads/email-drafts` - generates email drafts.
- `POST /leads/email-test-send` - dry-run test email send for configured test domains only.
- `POST /leads/apollo-csv` - uploads and ingests Apollo company CSV data.
- `GET /leads/:id` - fetches a lead.
- `GET /leads/:id/agent-runs` - lists agent runs for a lead.
- `POST /leads/:id/re-enrich` - re-enriches a lead.
- `POST /leads/re-enrich-all` - re-enriches all leads.

## Lists

Controller: `lists`

- `POST /lists` - creates a list.
- `GET /lists` - lists lists.
- `GET /lists/:id` - fetches a list.
- `GET /lists/lead/:leadId` - finds the list for a lead.
- `POST /lists/:id/items` - adds list items.
- `PATCH /lists/:id` - updates a list.
- `DELETE /lists/:id` - deletes a list while keeping underlying leads.
- `DELETE /lists/:id/items/:leadId` - removes a lead from a list.
- `PATCH /lists/:id/items/:leadId` - updates list item metadata.

## Scrape jobs

Controller: `scrape-jobs`

- `GET /scrape-jobs` - lists scrape jobs.
- `GET /scrape-jobs/:id` - fetches a scrape job.
- `GET /scrape-jobs/:id/agent-runs` - lists agent runs for a scrape job.
- `POST /scrape-jobs` - creates a scrape job.

## Email engine

Controller: `email-engine`

- `POST /email-engine/map` - maps contacts and records.
- `POST /email-engine/crawl` - creates an email crawl job.
- `POST /email-engine/batch-scrape` - runs a batch scrape.
- `GET /email-engine/jobs/:id` - fetches an email job.
- `POST /email-engine/jobs/:id/pause` - pauses a job.
- `POST /email-engine/jobs/:id/resume` - resumes a job.
- `POST /email-engine/jobs/:id/cancel` - cancels a job.
- `GET /email-engine/records` - lists email records.

## Company fit

Controller: `company-fit`

- `GET /company-fit` - lists fit records.
- `GET /company-fit/domain/:domain` - fetches fit data for a domain.
- `GET /company-fit/icp` - fetches the active ICP config.
- `GET /company-fit/icp/versions` - lists ICP versions.
- `POST /company-fit/icp` - creates or updates the ICP config.
- `POST /company-fit/trigger/on-demand` - triggers an on-demand fit run.
- `POST /company-fit/trigger/real-time` - triggers real-time evaluation.
- `POST /company-fit/trigger/batch` - triggers batch evaluation.
- `POST /company-fit/trigger/scheduled` - triggers the scheduled job.

## Settings and suppression

Controller: `settings`

- `GET /settings` - returns settings and compliance policy.
- `POST /settings/directory-tos` - acknowledges directory terms.
- `POST /settings/crawl-allowlist` - updates crawl allowlist domains.
- `GET /settings/compliance-decisions` - lists compliance decisions.

Controller: `suppression`

- `GET /suppression` - lists suppression entries.
- `POST /suppression` - creates a suppression entry.
- `GET /suppression/unsubscribe?email=...` - adds the address to do-not-contact and removes it from existing leads.

## Product families

AI persona targeting recognizes Cleaning, Laundry, Electronics, Gaming, Casual Clothing, Professional Clothing, Footwear, Sports, Home Kitchen, Bedding, Office, Small Appliances, Healthcare, Beauty, Automotive, Food and Beverage, Toys, Furniture, Pets, Farming, Industrial, Software, Services, and General.

## Email and suppression behavior

Draft generation is safe by default:

- Suppressed emails are filtered before draft creation.
- Recipient-specific unsubscribe links are appended or replaced.
- `OUTREACH_UNSUBSCRIBE_URL` should use `/suppression/unsubscribe?email={{email}}`.
- Example unsubscribe URLs are ignored and replaced with the working backend unsubscribe route.
- `POST /leads/email-test-send` is dry-run only and restricted by `TEST_EMAIL_ALLOWED_DOMAINS`.

## Environment variables

Required:

- `DATABASE_URL`
- `REDIS_URL`

Common runtime controls:

- `FRONTEND_ORIGIN`
- `OPENROUTER_API_KEY`
- `OPENROUTER_BASE_URL`
- `AI_TIMEOUT_MS`
- `AI_PERSONA_TIMEOUT_MS`
- `AI_QUERY_TIMEOUT_MS`
- `AI_MAX_TOKENS_TEXT`
- `AI_MAX_TOKENS_SYSTEM`
- `SCRAPER_TARGET_COMPANIES_PER_PRODUCT`
- `SCRAPER_EST_COMPANIES_PER_QUERY`
- `SCRAPER_MAX_QUERIES_PER_PERSONA`
- `SCRAPER_APIFY_GOOGLE_SEARCH_ENABLED`
- `SCRAPER_SEARCH_ENGINE_PROVIDER`
- `SCRAPE_WORKER_CONCURRENCY`
- `SCRAPE_WORKER_LOCK_DURATION_MS`
- `SCRAPE_WORKER_LOCK_RENEW_MS`
- `SCRAPE_WORKER_STALLED_INTERVAL_MS`
- `SCRAPE_WORKER_MAX_STALLED_COUNT`
- `APP_PUBLIC_URL`
- `PUBLIC_API_URL`
- `OUTREACH_UNSUBSCRIBE_URL`
- `TEST_EMAIL_ALLOWED_DOMAINS`

The backend validates required env vars in `src/config/env.validation.ts`.
