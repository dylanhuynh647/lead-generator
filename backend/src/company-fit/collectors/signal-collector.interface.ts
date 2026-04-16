import { EmailMessageRecord } from '../../entities/email-message-record.entity';
import { CollectorResult, IcpConfigShape } from '../company-fit.types';

export type CollectorContext = {
  domain: string;
  records: EmailMessageRecord[];
  icp: IcpConfigShape;
  now: Date;
};

export interface SignalCollector {
  readonly provider: string;
  readonly sourceType: string;
  readonly costUnits: number;

  collect(context: CollectorContext): Promise<CollectorResult>;
}
