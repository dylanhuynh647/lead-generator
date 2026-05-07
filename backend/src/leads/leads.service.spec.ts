import { BadRequestException } from '@nestjs/common';
import { LeadSourceType, LeadStatus, SuppressionReason } from '../entities/enums';
import { LeadsService } from './leads.service';

function makeLead(overrides: Record<string, unknown> = {}) {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    companyName: 'Acme Testing',
    productName: 'Widget',
    domain: 'acme.test',
    industry: null,
    location: null,
    sourceUrl: 'https://acme.test',
    sourceType: LeadSourceType.WEBSITE,
    emails: ['buyer@acme.test'],
    consentBasisUrl: 'https://acme.test',
    contactUrl: 'https://acme.test/contact',
    status: LeadStatus.APPROVED,
    score: 80,
    summary: null,
    scrapedAt: new Date(),
    enrichedAt: null,
    tags: [],
    jurisdiction: null,
    poorFitSignals: null,
    isDuplicate: false,
    mergeCandidateOfId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe('LeadsService email safety', () => {
  function buildService(options?: {
    leads?: Array<ReturnType<typeof makeLead>>;
    suppressed?: string[];
  }) {
    const leads = options?.leads ?? [makeLead()];
    const repo = {
      find: jest.fn(async ({ where }: { where?: { id?: unknown } } = {}) => {
        const idFilter = where?.id as { _value?: string[] } | string[] | undefined;
        const ids =
          !Array.isArray(idFilter) && Array.isArray(idFilter?._value)
            ? idFilter._value
            : Array.isArray(idFilter)
              ? idFilter
              : null;
        return ids ? leads.filter((lead) => ids.includes(lead.id)) : leads;
      }),
      findOne: jest.fn(),
      create: jest.fn((value) => value),
      save: jest.fn(async (value) => value),
      createQueryBuilder: jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn(async () => null),
      })),
    };
    const suppression = {
      filterAllowedEmails: jest.fn(async (emails: string[]) =>
        emails.filter(
          (email) => !(options?.suppressed ?? []).includes(email.toLowerCase()),
        ),
      ),
      suppressedEmailSet: jest.fn(
        async () => new Set(options?.suppressed ?? []),
      ),
      addEmail: jest.fn(async (email: string) => ({
        id: 'suppression-id',
        email,
        reason: SuppressionReason.OPTED_OUT,
        addedAt: new Date(),
      })),
    };

    const service = new LeadsService(
      repo as never,
      {} as never,
      { add: jest.fn() } as never,
      {
        generateEmailDraftsBatch: jest.fn(async (rows) =>
          rows.map((row: { leadId: string; emails: string[] }) => ({
            leadId: row.leadId,
            subject: 'Test subject',
            body: 'Hello\n\nUnsubscribe: {{email}}',
            recipients: row.emails,
          })),
        ),
      } as never,
      {
        get: jest.fn((key: string) =>
          key === 'TEST_EMAIL_ALLOWED_DOMAINS'
            ? 'example.com,test.local'
            : undefined,
        ),
      } as never,
      suppression as never,
    );

    return { service, repo, suppression };
  }

  it('dry-runs a single approved lead to test recipients without sending', async () => {
    const { service } = buildService();

    const result = await service.testSendEmails({
      leadIds: ['11111111-1111-4111-8111-111111111111'],
      recipients: ['qa@example.com'],
    });

    expect(result).toEqual({
      dryRun: true,
      sent: 1,
      batches: [
        {
          leadId: '11111111-1111-4111-8111-111111111111',
          companyName: 'Acme Testing',
          recipients: ['qa@example.com'],
          status: 'queued_for_test',
        },
      ],
    });
  });

  it('dry-runs batch test sends and counts every test recipient', async () => {
    const { service } = buildService({
      leads: [
        makeLead({ id: '11111111-1111-4111-8111-111111111111' }),
        makeLead({
          id: '22222222-2222-4222-8222-222222222222',
          companyName: 'Beta Testing',
        }),
      ],
    });

    const result = await service.testSendEmails({
      leadIds: [
        '11111111-1111-4111-8111-111111111111',
        '22222222-2222-4222-8222-222222222222',
      ],
      recipients: ['qa@example.com', 'batch@test.local'],
    });

    expect(result.dryRun).toBe(true);
    expect(result.sent).toBe(4);
    expect(result.batches).toHaveLength(2);
  });

  it('rejects non-test recipients', async () => {
    const { service } = buildService();

    await expect(
      service.testSendEmails({
        leadIds: ['11111111-1111-4111-8111-111111111111'],
        recipients: ['real.customer@company.com'],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('blocks dry-run sends to suppressed test recipients', async () => {
    const { service } = buildService({ suppressed: ['qa@example.com'] });

    await expect(
      service.testSendEmails({
        leadIds: ['11111111-1111-4111-8111-111111111111'],
        recipients: ['qa@example.com'],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects dry-run sends for leads that are not approved', async () => {
    const { service } = buildService({
      leads: [makeLead({ status: LeadStatus.PENDING_REVIEW })],
    });

    await expect(
      service.testSendEmails({
        leadIds: ['11111111-1111-4111-8111-111111111111'],
        recipients: ['qa@example.com'],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses to create a lead when all emails are do-not-contact', async () => {
    const { service } = buildService({ suppressed: ['buyer@acme.test'] });

    await expect(
      service.create({
        companyName: 'Acme Testing',
        productName: 'Widget',
        domain: 'acme.test',
        sourceUrl: 'https://acme.test',
        sourceType: LeadSourceType.WEBSITE,
        emails: ['buyer@acme.test'],
        contactUrl: 'https://acme.test/contact',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('cleans page-title labels from company names and drops unrelated emails', async () => {
    const { service, repo } = buildService({ leads: [] });

    const result = await service.create(
      {
        companyName: 'Contact Us - Acme Tools',
        productName: 'Tool Kit',
        domain: 'acmetools.com',
        sourceUrl: 'https://acmetools.com/contact',
        sourceType: LeadSourceType.WEBSITE,
        emails: ['sales@acmetools.com', 'ads@unrelated.com'],
        contactUrl: 'https://acmetools.com/contact',
      },
      { skipEnrichmentQueue: true },
    );

    expect(result.companyName).toBe('Acme Tools');
    expect(result.emails).toEqual(['sales@acmetools.com']);
    expect(repo.save).toHaveBeenCalled();
  });

  it('adds recipient-specific unsubscribe links to generated drafts', async () => {
    const { service } = buildService();

    const result = await service.createEmailDrafts([
      '11111111-1111-4111-8111-111111111111',
    ]);

    expect(result.drafts[0].body).toContain('/suppression/unsubscribe?email=');
    expect(result.drafts[0].body).toContain('buyer%40acme.test');
  });
});
