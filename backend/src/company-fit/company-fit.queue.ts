import { TriggerMode } from './company-fit.types';

export const QUEUE_COMPANY_FIT = 'company-fit';

export type CompanyFitQueuePayload =
  | {
      mode: 'real_time';
      recordId?: string;
      senderAddress?: string;
      senderCanonicalId?: string;
      timestampReceived?: string;
      force?: boolean;
    }
  | {
      mode: 'batch';
      domains?: string[];
      scrapeJobId?: string;
      force?: boolean;
    }
  | {
      mode: 'scheduled';
      staleDays?: number;
      limit?: number;
    }
  | {
      mode: 'on_demand';
      domain?: string;
      contactId?: string;
      force?: boolean;
    }
  | {
      mode: 'icp_rescore';
      icpVersion: string;
    };

export function companyFitJobId(mode: TriggerMode, key: string): string {
  return `company-fit:${mode}:${key}`;
}
