import { Injectable } from '@nestjs/common';
import { EmailMessageRecord } from '../../entities/email-message-record.entity';
import { CollectorResult } from '../company-fit.types';
import {
  inferSeniority,
  parseFundingStage,
  semanticAlternates,
  textIncludesTerm,
} from '../company-fit.util';
import {
  CollectorContext,
  SignalCollector,
} from './signal-collector.interface';

const TECH_HINTS: Array<{ term: string; name: string; category: string }> = [
  { term: 'shopify', name: 'Shopify', category: 'commerce' },
  { term: 'salesforce', name: 'Salesforce', category: 'crm' },
  { term: 'hubspot', name: 'HubSpot', category: 'crm' },
  { term: 'netsuite', name: 'NetSuite', category: 'erp' },
  { term: 'quickbooks', name: 'QuickBooks', category: 'accounting' },
  { term: 'woocommerce', name: 'WooCommerce', category: 'commerce' },
  { term: 'magento', name: 'Magento', category: 'commerce' },
  { term: 'klaviyo', name: 'Klaviyo', category: 'marketing' },
  { term: 'stripe', name: 'Stripe', category: 'payments' },
];

@Injectable()
export class EmailMetadataCollector implements SignalCollector {
  readonly provider = 'email_metadata';
  readonly sourceType = 'email_headers';
  readonly costUnits = 0.2;

  async collect(context: CollectorContext): Promise<CollectorResult> {
    const categories: CollectorResult['categories'] = [];
    const useCases: CollectorResult['useCases'] = [];
    const verticals: CollectorResult['verticals'] = [];
    const techStack: CollectorResult['techStack'] = [];
    const wholesaleSignals: CollectorResult['wholesaleSignals'] = [];
    const fundingSignals: CollectorResult['fundingSignals'] = [];
    const evidenceSnippets: CollectorResult['evidenceSnippets'] = [];
    const contacts = new Map<string, CollectorResult['contacts'][number]>();
    const companyNameHints = new Set<string>();
    const intentSignals = new Set<string>();
    const headcountSignals: CollectorResult['headcountSignals'] = [];

    for (const row of context.records) {
      const sender = this.senderFromRecord(row);
      if (sender.display_name) {
        companyNameHints.add(sender.display_name);
      }

      const subject = row.subject ?? '';
      const intentLabels = row.intentLabels ?? [];
      for (const label of intentLabels) {
        intentSignals.add(label);
      }

      const metadataText = `${subject}\n${intentLabels.join(' ')}\n${this.linkText(row)}`;
      const metadataLower = metadataText.toLowerCase();

      for (const term of context.icp.target_categories) {
        for (const alt of semanticAlternates(term)) {
          if (!textIncludesTerm(metadataLower, alt)) continue;
          categories.push({
            term,
            matched: alt,
            source: this.provider,
            confidence: 0.64,
            snippet: subject,
          });
          evidenceSnippets.push({
            snippet: subject || alt,
            source: this.provider,
            timestamp: row.timestampReceived
              ? row.timestampReceived.toISOString()
              : undefined,
          });
          break;
        }
      }

      for (const term of context.icp.use_case_keywords) {
        for (const alt of semanticAlternates(term)) {
          if (!textIncludesTerm(metadataLower, alt)) continue;
          useCases.push({
            term,
            matched: alt,
            source: this.provider,
            confidence: 0.62,
            snippet: subject,
          });
          break;
        }
      }

      for (const vertical of context.icp.target_verticals) {
        if (!textIncludesTerm(metadataLower, vertical)) continue;
        verticals.push({
          value: vertical,
          source: this.provider,
          confidence: 0.6,
        });
      }

      const headcount = this.extractHeadcount(metadataText);
      if (headcount) {
        headcountSignals.push({
          estimate: headcount,
          source: this.provider,
          confidence: 0.55,
          observedAt: row.timestampReceived
            ? row.timestampReceived.toISOString()
            : context.now.toISOString(),
        });
      }

      for (const hint of TECH_HINTS) {
        if (!textIncludesTerm(metadataLower, hint.term)) continue;
        techStack.push({
          name: hint.name,
          category: hint.category,
          source: this.provider,
          confidence: 0.58,
        });
      }

      if (
        /\b(agency|reseller|msp|managed service|systems integrator|white[-\s]?label|partner program)\b/i.test(
          metadataText,
        )
      ) {
        wholesaleSignals.push({
          signal: 'business_model',
          source: this.provider,
          confidence: 0.62,
          snippet: subject,
        });
      }
      if (/\b(partner|reseller|white[-\s]?label)\b/i.test(this.linkText(row))) {
        wholesaleSignals.push({
          signal: 'partner_page',
          source: this.provider,
          confidence: 0.68,
          snippet: this.linkText(row).slice(0, 180),
        });
      }
      if (
        /\b(client|customers|accounts)\b.*\b(platform|tool|software)\b/i.test(
          metadataText,
        )
      ) {
        wholesaleSignals.push({
          signal: 'client_facing_language',
          source: this.provider,
          confidence: 0.56,
          snippet: subject,
        });
      }

      const funding = parseFundingStage(metadataText);
      if (funding) {
        fundingSignals.push({
          stage: funding,
          source: this.provider,
          confidence: 0.57,
          observedAt: row.timestampReceived
            ? row.timestampReceived.toISOString()
            : context.now.toISOString(),
        });
      }

      const key = sender.canonical_id || sender.address;
      if (!contacts.has(key)) {
        contacts.set(key, {
          address: sender.address,
          canonicalId: sender.canonical_id,
          displayName: sender.display_name,
          seniority: inferSeniority(sender.display_name, subject),
          timestampReceived: row.timestampReceived
            ? row.timestampReceived.toISOString()
            : null,
          intentSignals: [...intentLabels],
        });
      }
    }

    return {
      provider: this.provider,
      consultedAt: context.now.toISOString(),
      sourceType: this.sourceType,
      costUnits: this.costUnits,
      companyNameHints: [...companyNameHints],
      categories,
      useCases,
      verticals,
      headcountSignals,
      techStack,
      wholesaleSignals,
      fundingSignals,
      evidenceSnippets,
      intentSignals: [...intentSignals],
      contacts: [...contacts.values()],
    };
  }

  private senderFromRecord(row: EmailMessageRecord): {
    address: string;
    canonical_id: string;
    display_name: string | null;
  } {
    const raw = row.sender ?? {};
    const sender = raw as Record<string, unknown>;
    const address = String(sender.address ?? '').toLowerCase();
    const canonical = String(
      sender.canonical_id ?? sender.canonicalId ?? address,
    );
    const displayName =
      sender.display_name == null ? null : String(sender.display_name);
    return {
      address,
      canonical_id: canonical,
      display_name: displayName,
    };
  }

  private linkText(row: EmailMessageRecord): string {
    const links = Array.isArray(row.links) ? row.links : [];
    return links
      .map((link) => {
        const entry = link as Record<string, unknown>;
        return `${String(entry.anchor_text ?? '')} ${String(entry.url ?? '')}`;
      })
      .join(' ');
  }

  private extractHeadcount(text: string): number | null {
    const regexes = [
      /(\d{1,5})\s*(?:employees|employee|headcount|team members|staff)/i,
      /team of\s*(\d{1,5})/i,
    ];

    for (const pattern of regexes) {
      const match = text.match(pattern);
      if (!match?.[1]) continue;
      const value = Number(match[1]);
      if (Number.isFinite(value) && value > 0) return value;
    }

    return null;
  }
}
