export const QUEUE_SCRAPE = 'scrape';
export const QUEUE_ENRICH = 'enrich';

export type ScrapeJobPayload = { scrapeJobId: string };
export type EnrichLeadPayload = {
  leadId?: string;
  leadIds?: string[];
  force?: boolean;
};
