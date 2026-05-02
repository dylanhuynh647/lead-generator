export enum LeadStatus {
  PENDING_REVIEW = 'pending_review',
  APPROVED = 'approved',
  REJECTED = 'rejected',
}

export enum LeadSourceType {
  WEBSITE = 'website',
  GOOGLE_SEARCH = 'google_search',
  DIRECTORY = 'directory',
}

export enum QuerySetStatus {
  DRAFT = 'draft',
  APPROVED = 'approved',
  ARCHIVED = 'archived',
}

export enum PersonaSource {
  AI_GENERATED = 'ai_generated',
  USER_DEFINED = 'user_defined',
}

export enum QuerySourceType {
  GOOGLE_SEARCH = 'googleSearch',
  OPEN_WEB = 'openWeb',
  DIRECTORIES = 'directories',
}

export enum QuerySourceOrigin {
  AI_GENERATED = 'ai_generated',
  USER_DEFINED = 'user_defined',
  USER_EDITED = 'user_edited',
}

export enum ScrapeJobStatus {
  QUEUED = 'queued',
  RUNNING = 'running',
  COMPLETED = 'completed',
  FAILED = 'failed',
}

export enum AgentRunOutcome {
  EMAIL_FOUND = 'email_found',
  SKIPPED = 'skipped',
  TIMEOUT = 'timeout',
  DUPLICATE = 'duplicate',
}

export enum TargetCompanySize {
  SMB = 'SMB',
  MID_MARKET = 'mid_market',
  ENTERPRISE = 'enterprise',
}

export enum SuppressionReason {
  MANUAL = 'manual',
  BOUNCED = 'bounced',
  OPTED_OUT = 'opted_out',
}

export enum Jurisdiction {
  CA = 'CA',
  US = 'US',
  EU = 'EU',
}

export enum EmailSourceType {
  GMAIL = 'gmail',
  MICROSOFT_365 = 'microsoft365',
  IMAP = 'imap',
  MBOX_FILE = 'mbox_file',
  EML_DIRECTORY = 'eml_directory',
  EXCHANGE_EWS = 'exchange_ews',
}

export enum EmailEngineJobMode {
  CRAWL = 'crawl',
  BATCH_SCRAPE = 'batch_scrape',
}

export enum EmailEngineJobStatus {
  QUEUED = 'queued',
  RUNNING = 'running',
  PAUSED = 'paused',
  COMPLETED = 'completed',
  FAILED = 'failed',
  CANCELLED = 'cancelled',
}
