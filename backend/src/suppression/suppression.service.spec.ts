import { SuppressionReason } from '../entities/enums';
import { SuppressionService } from './suppression.service';

describe('SuppressionService unsubscribe safety', () => {
  function buildService() {
    const entry = {
      id: 'suppression-id',
      email: 'buyer@acme.test',
      reason: SuppressionReason.OPTED_OUT,
      addedAt: new Date(),
    };
    const repo = {
      find: jest.fn(async () => [entry]),
      findOne: jest.fn(async () => null),
      create: jest.fn((value) => value),
      save: jest.fn(async (value) => ({ id: 'suppression-id', ...value })),
    };
    const affectedLead = {
      id: 'lead-id',
      emails: ['buyer@acme.test', 'sales@acme.test'],
    };
    const leads = {
      createQueryBuilder: jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        getMany: jest.fn(async () => [affectedLead]),
      })),
      save: jest.fn(async (lead) => lead),
    };

    return {
      service: new SuppressionService(repo as never, leads as never),
      repo,
      leads,
      affectedLead,
    };
  }

  it('filters suppressed addresses out of recipient lists', async () => {
    const { service } = buildService();

    await expect(
      service.filterAllowedEmails(['buyer@acme.test', 'sales@acme.test']),
    ).resolves.toEqual(['sales@acme.test']);
  });

  it('adds unsubscribed contacts and removes them from existing leads', async () => {
    const { service, repo, leads, affectedLead } = buildService();

    const result = await service.unsubscribeEmail(' BUYER@ACME.TEST ');

    expect(repo.create).toHaveBeenCalledWith({
      email: 'buyer@acme.test',
      reason: SuppressionReason.OPTED_OUT,
    });
    expect(affectedLead.emails).toEqual(['sales@acme.test']);
    expect(leads.save).toHaveBeenCalledWith(affectedLead);
    expect(result.email).toBe('buyer@acme.test');
  });
});
