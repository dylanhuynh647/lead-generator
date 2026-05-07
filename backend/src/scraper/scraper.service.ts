import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { lookup } from 'dns/promises';
import { isIP } from 'net';
import robotsParser = require('robots-parser');
import { Repository } from 'typeorm';
import { ComplianceDecision } from '../entities/compliance-decision.entity';
import { PlatformSettings } from '../entities/platform-settings.entity';

const DEFAULT_UA =
  'LeadGeneratorBot/1.0 (+https://example.local; collection-only; contact admin@example.local)';

type RobotsTxt = {
  isAllowed(url: string, ua?: string): boolean | undefined;
};

const parseRobotsTxt = robotsParser as unknown as (
  url: string,
  robotstxt: string,
) => RobotsTxt;

function isPrivateIpAddress(address: string): boolean {
  if (isIP(address) === 4) {
    const parts = address.split('.').map((part) => Number.parseInt(part, 10));
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0 || (a === 169 && b === 254))
      return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }

  if (isIP(address) === 6) {
    const normalized = address.toLowerCase();
    return (
      normalized === '::1' ||
      normalized === '::' ||
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('fe80:')
    );
  }

  return false;
}

@Injectable()
export class ScraperService {
  private readonly logger = new Logger(ScraperService.name);
  private readonly userAgent: string;
  private readonly minDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly requireTermsAllow: boolean;
  private readonly requireAllowlist: boolean;
  private readonly complianceCache = new Map<
    string,
    { allowed: boolean; reason: string }
  >();

  constructor(
    private readonly config: ConfigService,
    @InjectRepository(ComplianceDecision)
    private readonly decisions: Repository<ComplianceDecision>,
    @InjectRepository(PlatformSettings)
    private readonly settingsRepo: Repository<PlatformSettings>,
  ) {
    this.userAgent =
      this.config.get<string>('SCRAPER_USER_AGENT') ?? DEFAULT_UA;
    this.minDelayMs = Number(this.config.get('SCRAPER_DELAY_MS_MIN') ?? 500);
    this.maxDelayMs = Number(this.config.get('SCRAPER_DELAY_MS_MAX') ?? 1500);
    this.requireTermsAllow =
      String(this.config.get('SCRAPER_REQUIRE_TERMS_ALLOW') ?? 'true') !==
      'false';
    this.requireAllowlist =
      String(this.config.get('SCRAPER_REQUIRE_DOMAIN_ALLOWLIST') ?? 'true') !==
      'false';
  }

  getUserAgent(): string {
    return this.userAgent;
  }

  getCompliancePolicy(): {
    requireAllowlist: boolean;
    requireTermsAllow: boolean;
  } {
    return {
      requireAllowlist: this.requireAllowlist,
      requireTermsAllow: this.requireTermsAllow,
    };
  }

  async perDomainDelay(): Promise<void> {
    const span = Math.max(0, this.maxDelayMs - this.minDelayMs);
    const ms = this.minDelayMs + Math.floor(Math.random() * (span + 1));
    await new Promise((r) => setTimeout(r, ms));
  }

  async isUrlAllowedByRobots(url: string): Promise<boolean> {
    try {
      const target = new URL(url);
      if (!(await this.isSafeNetworkTarget(target))) {
        this.logger.warn(`Blocked private or unsafe robots target: ${url}`);
        return false;
      }
      const robotsUrl = `${target.protocol}//${target.host}/robots.txt`;
      const res = await fetch(robotsUrl, {
        headers: { 'User-Agent': this.userAgent },
        signal: AbortSignal.timeout(15_000),
      });
      const body = res.ok ? await res.text() : '';
      const robots = parseRobotsTxt(robotsUrl, body);
      const allowed = robots.isAllowed(url, this.userAgent);
      if (allowed === false) {
        this.logger.warn(`robots.txt disallows ${url} for ${this.userAgent}`);
      }
      return allowed !== false;
    } catch (err) {
      this.logger.warn(`robots.txt fetch failed for ${url}: ${String(err)}`);
      return true;
    }
  }

  async isWebsiteCrawlAllowed(
    url: string,
  ): Promise<{ allowed: boolean; reason: string }> {
    let target: URL;
    try {
      target = new URL(url);
    } catch {
      return { allowed: false, reason: 'invalid_url' };
    }

    const host = `${target.protocol}//${target.host}`;
    const cached = this.complianceCache.get(host);
    if (cached) return cached;

    if (!(await this.isSafeNetworkTarget(target))) {
      const denied = {
        allowed: false,
        reason: 'unsafe_private_network_target',
      };
      this.complianceCache.set(host, denied);
      await this.recordDecision(host, url, denied.allowed, denied.reason);
      return denied;
    }

    if (!(await this.isHostAllowlisted(target.hostname))) {
      const denied = { allowed: false, reason: 'domain_not_allowlisted' };
      this.complianceCache.set(host, denied);
      await this.recordDecision(host, url, denied.allowed, denied.reason);
      return denied;
    }

    if (!(await this.isUrlAllowedByRobots(url))) {
      const denied = { allowed: false, reason: 'robots_disallow' };
      this.complianceCache.set(host, denied);
      await this.recordDecision(host, url, denied.allowed, denied.reason);
      return denied;
    }

    if (!this.requireTermsAllow) {
      const allowed = { allowed: true, reason: 'robots_allow_only' };
      this.complianceCache.set(host, allowed);
      await this.recordDecision(host, url, allowed.allowed, allowed.reason);
      return allowed;
    }

    const termsText = await this.fetchTermsText(host);
    if (!termsText) {
      const denied = { allowed: false, reason: 'terms_not_found' };
      this.complianceCache.set(host, denied);
      await this.recordDecision(host, url, denied.allowed, denied.reason);
      return denied;
    }

    const normalized = termsText.toLowerCase().replace(/\s+/g, ' ');
    if (this.isAutomationProhibited(normalized)) {
      const denied = { allowed: false, reason: 'terms_prohibit_automation' };
      this.complianceCache.set(host, denied);
      await this.recordDecision(host, url, denied.allowed, denied.reason);
      return denied;
    }

    const allowed = { allowed: true, reason: 'terms_allow_or_silent' };
    this.complianceCache.set(host, allowed);
    await this.recordDecision(host, url, allowed.allowed, allowed.reason);
    return allowed;
  }

  async listComplianceDecisions(limit = 100): Promise<ComplianceDecision[]> {
    const capped = Math.max(1, Math.min(500, Number(limit) || 100));
    return this.decisions.find({
      order: { createdAt: 'DESC' },
      take: capped,
    });
  }

  async addComplianceDecision(
    url: string,
    allowed: boolean,
    reason: string,
  ): Promise<void> {
    let host = 'discovery';
    try {
      const u = new URL(url);
      host = `${u.protocol}//${u.host}`;
    } catch {
      // Keep synthetic host for non-URL decisions.
    }
    await this.recordDecision(host, url, allowed, reason);
  }

  private async isHostAllowlisted(hostname: string): Promise<boolean> {
    if (!this.requireAllowlist) return true;
    const settings = await this.settingsRepo.findOne({ where: { id: 1 } });
    const domains = (settings?.crawlAllowlistDomains ?? [])
      .map((d) => d.trim().toLowerCase())
      .filter(Boolean);
    if (domains.length === 0) return false;

    const host = hostname.toLowerCase().replace(/^www\./, '');
    return domains.some((d) => host === d || host.endsWith(`.${d}`));
  }

  private async recordDecision(
    host: string,
    url: string,
    allowed: boolean,
    reason: string,
  ): Promise<void> {
    try {
      const row = this.decisions.create({ host, url, allowed, reason });
      await this.decisions.save(row);
    } catch (err) {
      this.logger.warn(
        `Failed to persist compliance decision for ${url}: ${String(err)}`,
      );
    }
  }

  private async fetchTermsText(host: string): Promise<string | null> {
    try {
      if (!(await this.isSafeNetworkTarget(new URL(host)))) return null;
    } catch {
      return null;
    }

    const candidates = [
      '/terms',
      '/terms-of-service',
      '/tos',
      '/legal/terms',
      '/conditions',
      '/terms-and-conditions',
    ].map((path) => `${host}${path}`);

    for (const url of candidates) {
      try {
        const res = await fetch(url, {
          headers: { 'User-Agent': this.userAgent },
          redirect: 'follow',
          signal: AbortSignal.timeout(12_000),
        });
        if (!res.ok) continue;
        const contentType =
          res.headers.get('content-type')?.toLowerCase() ?? '';
        if (
          !contentType.includes('text/html') &&
          !contentType.includes('text/plain')
        )
          continue;
        const body = await res.text();
        if (body.trim().length < 120) continue;
        return body;
      } catch {
        // Try next candidate URL.
      }
    }
    return null;
  }

  private isAutomationProhibited(terms: string): boolean {
    const patterns = [
      /(prohibit|forbid|must not|may not|not allowed|without prior written consent)[^\.]{0,120}(scrap|crawl|automated|bot|harvest|data mining)/i,
      /(scrap|crawl|automated|bot|harvest|data mining)[^\.]{0,120}(prohibit|forbid|must not|may not|not allowed|without prior written consent)/i,
      /no\s+robot|no\s+bot|no\s+crawler|unauthorized\s+automated\s+access/i,
    ];
    return patterns.some((rx) => rx.test(terms));
  }

  private async isSafeNetworkTarget(target: URL): Promise<boolean> {
    if (target.protocol !== 'http:' && target.protocol !== 'https:')
      return false;

    const hostname = target.hostname.toLowerCase().replace(/\.$/, '');
    if (
      !hostname ||
      hostname === 'localhost' ||
      hostname.endsWith('.localhost')
    )
      return false;
    if (isPrivateIpAddress(hostname)) return false;

    try {
      const records = await lookup(hostname, { all: true, verbatim: false });
      return (
        records.length > 0 &&
        records.every((record) => !isPrivateIpAddress(record.address))
      );
    } catch (err) {
      this.logger.warn(
        `DNS safety lookup failed for ${hostname}: ${String(err)}`,
      );
      return false;
    }
  }
}
