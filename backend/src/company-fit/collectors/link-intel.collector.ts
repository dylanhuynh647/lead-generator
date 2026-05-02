import { Injectable } from '@nestjs/common';
import { CollectorResult } from '../company-fit.types';
import { semanticAlternates, textIncludesTerm } from '../company-fit.util';
import {
  CollectorContext,
  SignalCollector,
} from './signal-collector.interface';

@Injectable()
export class LinkIntelCollector implements SignalCollector {
  readonly provider = 'link_intel';
  readonly sourceType = 'url_graph';
  readonly costUnits = 0.3;

  async collect(context: CollectorContext): Promise<CollectorResult> {
    const categories: CollectorResult['categories'] = [];
    const useCases: CollectorResult['useCases'] = [];
    const verticals: CollectorResult['verticals'] = [];
    const techStack: CollectorResult['techStack'] = [];
    const wholesaleSignals: CollectorResult['wholesaleSignals'] = [];
    const evidenceSnippets: CollectorResult['evidenceSnippets'] = [];

    const urls = context.records.flatMap((row) => {
      const links = Array.isArray(row.links) ? row.links : [];
      return links
        .map((entry) =>
          String((entry as Record<string, unknown>).url ?? '').trim(),
        )
        .filter((url) => url.startsWith('http'));
    });

    const uniqueUrls = Array.from(new Set(urls));
    const corpus = uniqueUrls.join(' ').toLowerCase();

    for (const category of context.icp.target_categories) {
      for (const alt of semanticAlternates(category)) {
        if (
          !textIncludesTerm(corpus, alt.replace(/\s+/g, '-')) &&
          !textIncludesTerm(corpus, alt)
        )
          continue;
        categories.push({
          term: category,
          matched: alt,
          source: this.provider,
          confidence: 0.58,
          snippet: alt,
        });
        break;
      }
    }

    for (const useCase of context.icp.use_case_keywords) {
      for (const alt of semanticAlternates(useCase)) {
        const slug = alt.replace(/\s+/g, '-');
        if (!textIncludesTerm(corpus, alt) && !textIncludesTerm(corpus, slug))
          continue;
        useCases.push({
          term: useCase,
          matched: alt,
          source: this.provider,
          confidence: 0.56,
          snippet: alt,
        });
        break;
      }
    }

    for (const vertical of context.icp.target_verticals) {
      const slug = vertical.replace(/\s+/g, '-').toLowerCase();
      if (!corpus.includes(slug) && !textIncludesTerm(corpus, vertical))
        continue;
      verticals.push({
        value: vertical,
        source: this.provider,
        confidence: 0.55,
      });
    }

    for (const url of uniqueUrls) {
      const lower = url.toLowerCase();
      if (/partner|reseller|white-label|integrations/.test(lower)) {
        wholesaleSignals.push({
          signal: 'partner_page',
          source: this.provider,
          confidence: 0.78,
          snippet: url,
        });
      }
      if (/client|customers|case-study/.test(lower)) {
        wholesaleSignals.push({
          signal: 'client_facing_language',
          source: this.provider,
          confidence: 0.58,
          snippet: url,
        });
      }
      if (/careers|jobs/.test(lower)) {
        wholesaleSignals.push({
          signal: 'seat_volume_indicators',
          source: this.provider,
          confidence: 0.52,
          snippet: url,
        });
      }

      const tech = this.detectTechByDomain(lower);
      if (tech) {
        techStack.push({
          name: tech.name,
          category: tech.category,
          source: this.provider,
          confidence: 0.65,
        });
      }

      evidenceSnippets.push({
        snippet: url,
        source: this.provider,
      });
    }

    return {
      provider: this.provider,
      consultedAt: context.now.toISOString(),
      sourceType: this.sourceType,
      costUnits: this.costUnits,
      companyNameHints: [],
      categories,
      useCases,
      verticals,
      headcountSignals: [],
      techStack,
      wholesaleSignals,
      fundingSignals: [],
      evidenceSnippets,
      intentSignals: [],
      contacts: [],
    };
  }

  private detectTechByDomain(
    url: string,
  ): { name: string; category: string } | null {
    const mapping: Array<{ pattern: RegExp; name: string; category: string }> =
      [
        { pattern: /shopify\.com/, name: 'Shopify', category: 'commerce' },
        { pattern: /salesforce\.com/, name: 'Salesforce', category: 'crm' },
        { pattern: /hubspot\.com/, name: 'HubSpot', category: 'crm' },
        { pattern: /stripe\.com/, name: 'Stripe', category: 'payments' },
        { pattern: /klaviyo\.com/, name: 'Klaviyo', category: 'marketing' },
        { pattern: /zendesk\.com/, name: 'Zendesk', category: 'crm' },
        { pattern: /netsuite\.com/, name: 'NetSuite', category: 'erp' },
        {
          pattern: /quickbooks\.intuit\.com/,
          name: 'QuickBooks',
          category: 'accounting',
        },
      ];

    for (const entry of mapping) {
      if (entry.pattern.test(url))
        return { name: entry.name, category: entry.category };
    }

    return null;
  }
}
