import { Injectable } from '@nestjs/common';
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

@Injectable()
export class EmailContentCollector implements SignalCollector {
  readonly provider = 'email_content';
  readonly sourceType = 'email_body';
  readonly costUnits = 0.4;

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
      const sender = this.senderFromRecord(
        row.sender as Record<string, unknown>,
      );
      if (sender.display_name) {
        companyNameHints.add(sender.display_name);
      }

      const text = `${row.subject ?? ''}\n${row.bodyText ?? ''}\n${row.bodyMarkdown ?? ''}`;
      const normalizedText = text.toLowerCase();

      const allIntentLabels = Array.isArray(row.intentLabels)
        ? row.intentLabels
        : [];
      for (const label of allIntentLabels) {
        intentSignals.add(label);
      }

      for (const term of context.icp.target_categories) {
        for (const alt of semanticAlternates(term)) {
          if (!textIncludesTerm(normalizedText, alt)) continue;
          categories.push({
            term,
            matched: alt,
            source: this.provider,
            confidence: 0.7,
            snippet: this.snippetFor(text, alt),
          });
          evidenceSnippets.push({
            snippet: this.snippetFor(text, alt),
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
          if (!textIncludesTerm(normalizedText, alt)) continue;
          useCases.push({
            term,
            matched: alt,
            source: this.provider,
            confidence: 0.72,
            snippet: this.snippetFor(text, alt),
          });
          break;
        }
      }

      for (const vertical of context.icp.target_verticals) {
        if (!textIncludesTerm(normalizedText, vertical)) continue;
        verticals.push({
          value: vertical,
          source: this.provider,
          confidence: 0.68,
        });
      }

      const headcount = this.extractHeadcount(text);
      if (headcount) {
        headcountSignals.push({
          estimate: headcount,
          source: this.provider,
          confidence: 0.66,
          observedAt: row.timestampReceived
            ? row.timestampReceived.toISOString()
            : context.now.toISOString(),
        });
      }

      for (const name of this.extractTechStack(text)) {
        techStack.push({
          name,
          category: this.techCategory(name),
          source: this.provider,
          confidence: 0.64,
        });
      }

      if (
        /\b(agency|reseller|managed service provider|msp|systems integrator|platform company)\b/i.test(
          text,
        )
      ) {
        wholesaleSignals.push({
          signal: 'business_model',
          source: this.provider,
          confidence: 0.75,
          snippet: this.snippetFor(text, 'agency'),
        });
      }
      if (
        /\b(partner program|white[-\s]?label|reseller program)\b/i.test(text)
      ) {
        wholesaleSignals.push({
          signal: 'partner_page',
          source: this.provider,
          confidence: 0.72,
          snippet: this.snippetFor(text, 'partner'),
        });
      }
      if (
        /\b(we serve clients|for our clients|client delivery|customer implementation)\b/i.test(
          text,
        )
      ) {
        wholesaleSignals.push({
          signal: 'client_facing_language',
          source: this.provider,
          confidence: 0.68,
          snippet: this.snippetFor(text, 'client'),
        });
      }
      if (
        /\b(vendor management|procurement|manage tools for clients|license management|seat management)\b/i.test(
          text,
        )
      ) {
        wholesaleSignals.push({
          signal: 'seat_volume_indicators',
          source: this.provider,
          confidence: 0.66,
          snippet: this.snippetFor(text, 'management'),
        });
      }

      const funding = parseFundingStage(text);
      if (funding) {
        fundingSignals.push({
          stage: funding,
          source: this.provider,
          confidence: 0.64,
          observedAt: row.timestampReceived
            ? row.timestampReceived.toISOString()
            : context.now.toISOString(),
        });
        if (
          funding === 'Series A' ||
          funding === 'Series B' ||
          funding === 'Series C+' ||
          funding === 'Public'
        ) {
          wholesaleSignals.push({
            signal: 'funding_stage',
            source: this.provider,
            confidence: 0.6,
            snippet: this.snippetFor(text, 'series'),
          });
        }
      }

      const key = sender.canonical_id || sender.address;
      const existing = contacts.get(key);
      const thisIntent = Array.from(
        new Set([...(existing?.intentSignals ?? []), ...allIntentLabels]),
      );
      contacts.set(key, {
        address: sender.address,
        canonicalId: sender.canonical_id,
        displayName: sender.display_name,
        seniority: inferSeniority(sender.display_name, text),
        timestampReceived: row.timestampReceived
          ? row.timestampReceived.toISOString()
          : null,
        intentSignals: thisIntent,
      });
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

  private senderFromRecord(sender: Record<string, unknown>): {
    address: string;
    canonical_id: string;
    display_name: string | null;
  } {
    const address = String(sender.address ?? '').toLowerCase();
    const canonicalId = String(
      sender.canonical_id ?? sender.canonicalId ?? address,
    );
    const displayName =
      sender.display_name == null ? null : String(sender.display_name);
    return { address, canonical_id: canonicalId, display_name: displayName };
  }

  private snippetFor(text: string, needle: string): string {
    const idx = text.toLowerCase().indexOf(needle.toLowerCase());
    if (idx < 0) {
      return text.slice(0, 180);
    }
    const start = Math.max(0, idx - 60);
    const end = Math.min(text.length, idx + needle.length + 60);
    return text.slice(start, end).replace(/\s+/g, ' ').trim();
  }

  private extractHeadcount(text: string): number | null {
    const patterns = [
      /(\d{1,5})\s*(?:employees|employee|headcount|team members|fte|staff)/i,
      /team of\s*(\d{1,5})/i,
      /hiring\s*(\d{1,4})\s*(?:people|engineers|roles)/i,
    ];

    for (const re of patterns) {
      const match = text.match(re);
      if (!match?.[1]) continue;
      const value = Number(match[1]);
      if (Number.isFinite(value) && value > 0) return value;
    }

    return null;
  }

  private extractTechStack(text: string): string[] {
    const candidates = [
      'Shopify',
      'Salesforce',
      'HubSpot',
      'NetSuite',
      'SAP',
      'QuickBooks',
      'WooCommerce',
      'Magento',
      'Stripe',
      'Klaviyo',
      'Marketo',
      'Zendesk',
    ];

    const found: string[] = [];
    for (const name of candidates) {
      if (new RegExp(`\\b${name}\\b`, 'i').test(text)) {
        found.push(name);
      }
    }

    return Array.from(new Set(found));
  }

  private techCategory(name: string): string {
    const v = name.toLowerCase();
    if (['shopify', 'woocommerce', 'magento'].includes(v)) return 'commerce';
    if (['salesforce', 'hubspot', 'zendesk'].includes(v)) return 'crm';
    if (['netsuite', 'sap'].includes(v)) return 'erp';
    if (['quickbooks'].includes(v)) return 'accounting';
    if (['stripe'].includes(v)) return 'payments';
    return 'other';
  }
}
