import {
  EmailEngineJobMode,
  EmailEngineJobStatus,
  EmailSourceType,
} from '../entities/enums';

export type EmailSourceConnection = Record<string, unknown>;

export type EmailSourceConfig = {
  id: string;
  type: EmailSourceType;
  connection: EmailSourceConnection;
};

export type DateRangeConfig = {
  start?: string;
  end?: string;
};

export type CrawlJobConfig = {
  date_range?: DateRangeConfig;
  folder_include?: string[];
  folder_exclude?: string[];
  sender_allowlist?: string[];
  sender_blocklist?: string[];
  max_messages?: number;
  max_thread_depth?: number;
  concurrency?: number;
  extract_attachments?: boolean;
  extraction_schema?: Record<string, unknown>;
  webhook_url?: string;
  cache_ttl_ms?: number;
};

export type EmailMapRecord = {
  message_id: string;
  thread_id: string;
  source_account: string;
  source_type: EmailSourceType;
  folder_path: string;
  timestamp: string;
  sender: string;
  recipients: string[];
  subject: string;
  size: number;
  provider_message_key: string;
  thread_depth: number;
  priority_score: number;
};

export type EmailAddressRef = {
  address: string;
  display_name: string | null;
  canonical_id: string;
};

export type EmailRecipientRef = {
  address: string;
  role: 'to' | 'cc' | 'bcc';
};

export type EmailLink = {
  url: string;
  anchor_text: string;
  type: 'web' | 'mailto' | 'unsubscribe' | 'calendar' | 'doc';
};

export type EmailAttachment = {
  name: string;
  mime_type: string;
  size: number;
  content?: string;
};

export type EmailEntities = {
  people: string[];
  orgs: string[];
  dates: string[];
  locations: string[];
  phones: string[];
};

export type EmailRecordOutput = {
  message_id: string;
  thread_id: string;
  source_account: string;
  folder_path: string;
  timestamp_sent: string | null;
  timestamp_received: string | null;
  sender: EmailAddressRef;
  recipients: EmailRecipientRef[];
  subject: string;
  body_text: string;
  body_markdown: string;
  links: EmailLink[];
  attachments: EmailAttachment[];
  intent_labels: string[];
  entities: EmailEntities;
  custom_fields: Record<string, unknown>;
  is_automated: boolean;
  language: string;
  status_code: number;
  provider_message_key: string;
};

export type EmailEngineJobResponse = {
  job_id: string;
  mode: EmailEngineJobMode;
  status: EmailEngineJobStatus;
  total_discovered: number;
  total_queued: number;
  completed: number;
  skipped: number;
  failed: number;
  credits_used: number;
  started_at: string | null;
  estimated_completion: string | null;
  completed_at: string | null;
  data: Record<string, unknown> | null;
  error_log: string | null;
};
