export enum LeadStatus {
  PENDING_REVIEW = 'pending_review',
  APPROVED = 'approved',
  REJECTED = 'rejected',
}

export enum LeadSourceType {
  WEBSITE = 'website',
  GOOGLE_MAPS = 'google_maps',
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
  GOOGLE_MAPS = 'googleMaps',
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
