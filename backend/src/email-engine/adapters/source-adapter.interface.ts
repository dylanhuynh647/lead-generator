import {
  CrawlJobConfig,
  EmailMapRecord,
  EmailSourceConfig,
} from '../email-engine.types';

export type AdapterMapInput = {
  source: EmailSourceConfig;
  config: CrawlJobConfig;
  incrementalAfter?: Date | null;
};

export type AdapterFetchInput = {
  source: EmailSourceConfig;
  providerMessageKey: string;
};

export type RawEmailMessage = {
  sourceAccount: string;
  sourceType: string;
  folderPath: string;
  providerMessageKey: string;
  messageId: string;
  threadId: string;
  raw: string;
  receivedAt: Date;
  sentAt: Date | null;
};

export interface EmailSourceAdapter {
  readonly type: string;

  map(input: AdapterMapInput): Promise<EmailMapRecord[]>;

  fetchRawMessage(input: AdapterFetchInput): Promise<RawEmailMessage>;
}
