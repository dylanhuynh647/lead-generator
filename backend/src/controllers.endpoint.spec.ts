import { BadRequestException } from '@nestjs/common';
import { AppController } from './app.controller';
import { CompanyFitController } from './company-fit/company-fit.controller';
import { EmailEngineController } from './email-engine/email-engine.controller';
import { LeadsController } from './leads/leads.controller';
import { ListsController } from './lists/lists.controller';
import { ProductProfileController } from './product-profile/product-profile.controller';
import { ScrapeJobsController } from './scrape-jobs/scrape-jobs.controller';
import { SettingsController } from './settings/settings.controller';
import { SuppressionController } from './suppression/suppression.controller';

const ok = { ok: true };

describe('endpoint controller delegation', () => {
  it('covers app health and admin endpoints', () => {
    const service = {
      health: jest.fn(() => ok),
      processHealth: jest.fn(() => ok),
      clearDatabase: jest.fn(() => ok),
    };
    const controller = new AppController(service as never);

    expect(controller.health()).toBe(ok);
    expect(controller.processHealth()).toBe(ok);
    expect(controller.clearDatabase()).toBe(ok);
  });

  it('covers lead endpoints including dry-run test emails', async () => {
    const leads = {
      findFiltered: jest.fn(() => ok),
      listExportRows: jest.fn(async () => []),
      create: jest.fn(() => ok),
      bulkAction: jest.fn(() => ok),
      createEmailDrafts: jest.fn(() => ok),
      testSendEmails: jest.fn(() => ok),
      findAgentRuns: jest.fn(() => ok),
      findOne: jest.fn(() => ok),
      updateStatus: jest.fn(() => ok),
      updateTags: jest.fn(() => ok),
      reEnrich: jest.fn(() => ok),
      reEnrichAll: jest.fn(() => ok),
    };
    const apolloCsv = { ingestUploadedFile: jest.fn(() => ok) };
    const controller = new LeadsController(leads as never, apolloCsv as never);
    const res = { setHeader: jest.fn(), send: jest.fn() };

    expect(controller.list({} as never)).toBe(ok);
    await controller.export('json', res as never);
    expect(res.send).toHaveBeenCalledWith('[]');
    expect(controller.create({ companyName: 'Acme' } as never)).toBe(ok);
    expect(controller.bulk({ ids: [] } as never)).toBe(ok);
    expect(controller.createEmailDrafts({ leadIds: ['lead-id'] })).toBe(ok);
    expect(
      controller.testSendEmails({
        leadIds: ['lead-id'],
        recipients: ['qa@example.com'],
      }),
    ).toBe(ok);
    expect(controller.uploadApolloCsv({ originalname: 'leads.csv' } as never)).toBe(
      ok,
    );
    expect(controller.agentRuns('lead-id')).toBe(ok);
    expect(controller.getOne('lead-id')).toBe(ok);
    expect(controller.setStatus('lead-id', { status: 'approved' } as never)).toBe(
      ok,
    );
    expect(controller.setTags('lead-id', { tags: ['priority'] })).toBe(ok);
    expect(controller.reEnrich('lead-id')).toBe(ok);
    expect(controller.reEnrichAll()).toBe(ok);
  });

  it('covers suppression endpoints and validates unsubscribe email input', async () => {
    const service = {
      findAll: jest.fn(() => ok),
      add: jest.fn(() => ok),
      unsubscribeEmail: jest.fn(async () => ok),
    };
    const controller = new SuppressionController(service as never);
    const res = { setHeader: jest.fn(), send: jest.fn() };

    expect(controller.list()).toBe(ok);
    expect(controller.add({ email: 'buyer@acme.test' } as never)).toBe(ok);
    await controller.unsubscribe('Buyer@Acme.test', res as never);
    expect(service.unsubscribeEmail).toHaveBeenCalledWith('buyer@acme.test');
    expect(res.send).toHaveBeenCalledWith(expect.stringContaining('buyer@acme.test'));
    await expect(
      controller.unsubscribe('not-an-email', res as never),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('covers list management endpoints', async () => {
    const service = {
      createList: jest.fn(() => ok),
      getAllLists: jest.fn(() => ok),
      getListsForLead: jest.fn(() => ok),
      getListWithItems: jest.fn(() => ok),
      updateList: jest.fn(() => ok),
      deleteList: jest.fn(async () => undefined),
      addItemsToList: jest.fn(() => ok),
      removeItemFromList: jest.fn(async () => undefined),
      updateListItem: jest.fn(() => ok),
    };
    const controller = new ListsController(service as never);

    expect(controller.createList({ name: 'Buyers' })).toBe(ok);
    expect(controller.getAllLists()).toBe(ok);
    expect(controller.getListsForLead('lead-id')).toBe(ok);
    expect(controller.getListWithItems('list-id')).toBe(ok);
    expect(controller.updateList('list-id', { name: 'Updated' })).toBe(ok);
    await expect(controller.deleteList('list-id')).resolves.toEqual({
      success: true,
    });
    expect(controller.addItemsToList('list-id', { leadIds: ['lead-id'] })).toBe(
      ok,
    );
    await expect(
      controller.removeItemFromList('list-id', 'lead-id'),
    ).resolves.toEqual({ success: true });
    expect(
      controller.updateListItem('list-id', 'lead-id', { notes: 'Ready' }),
    ).toBe(ok);
  });

  it('covers product profile and query-set endpoints', () => {
    const service = {
      findLatest: jest.fn(() => ok),
      create: jest.fn(() => ok),
      update: jest.fn(() => ok),
      generateAndSearch: jest.fn(() => ok),
      generateQuerySet: jest.fn(() => ok),
      reasonQuerySetPersonas: jest.fn(() => ok),
      generateQuerySetFromPersonas: jest.fn(() => ok),
      getQuerySet: jest.fn(() => ok),
      updateQuerySet: jest.fn(() => ok),
      regenerateQuerySet: jest.fn(() => ok),
      startScrapingFromQuerySet: jest.fn(() => ok),
    };
    const controller = new ProductProfileController(service as never);

    expect(controller.list()).toBe(ok);
    expect(controller.create({ productName: 'Widget' } as never)).toBe(ok);
    expect(controller.update('profile-id', { productName: 'Widget' } as never)).toBe(
      ok,
    );
    expect(controller.generateAndSearch({} as never)).toBe(ok);
    expect(controller.generateQuerySet({} as never)).toBe(ok);
    expect(controller.reasonPersonas({} as never)).toBe(ok);
    expect(controller.generateFromPersonas({} as never)).toBe(ok);
    expect(controller.getQuerySet('query-set-id')).toBe(ok);
    expect(controller.updateQuerySet('query-set-id', {} as never)).toBe(ok);
    expect(controller.regenerateQuerySet('query-set-id', {} as never)).toBe(ok);
    expect(controller.startScraping('query-set-id')).toBe(ok);
  });

  it('covers scrape job endpoints', async () => {
    const service = {
      findAll: jest.fn(() => ok),
      findAgentRuns: jest.fn(() => ok),
      findOne: jest.fn(async (id: string) => (id === 'missing' ? null : ok)),
      create: jest.fn(() => ok),
    };
    const controller = new ScrapeJobsController(service as never);

    expect(controller.list()).toBe(ok);
    expect(controller.agentRuns('job-id')).toBe(ok);
    await expect(controller.getOne('job-id')).resolves.toBe(ok);
    await expect(controller.getOne('missing')).resolves.toEqual({
      error: 'not_found',
    });
    expect(controller.create({ query: 'buyers' } as never)).toBe(ok);
  });

  it('covers settings endpoints', async () => {
    const settings = {
      get: jest.fn(async () => ({ directoryTosAcknowledged: true })),
      acknowledgeDirectoryTos: jest.fn(() => ok),
      setCrawlAllowlist: jest.fn(() => ok),
    };
    const scraper = {
      getCompliancePolicy: jest.fn(() => ({ allowDirectoryScraping: false })),
      listComplianceDecisions: jest.fn(() => ok),
    };
    const controller = new SettingsController(settings as never, scraper as never);

    await expect(controller.get()).resolves.toEqual({
      directoryTosAcknowledged: true,
      compliancePolicy: { allowDirectoryScraping: false },
    });
    expect(controller.acknowledgeDirectoryTos()).toBe(ok);
    expect(controller.setCrawlAllowlist({ domains: ['example.com'] })).toBe(ok);
    expect(controller.listComplianceDecisions(10)).toBe(ok);
  });

  it('covers email engine endpoints', async () => {
    const service = {
      map: jest.fn(async () => ok),
      createCrawlJob: jest.fn(async () => ok),
      batchScrape: jest.fn(async () => ok),
      getJob: jest.fn(async () => ok),
      pauseJob: jest.fn(async () => ok),
      resumeJob: jest.fn(async () => ok),
      cancelJob: jest.fn(async () => ok),
      listRecords: jest.fn(async () => ok),
    };
    const controller = new EmailEngineController(service as never);

    await expect(controller.map({} as never)).resolves.toBe(ok);
    await expect(controller.crawl({} as never)).resolves.toBe(ok);
    await expect(controller.batchScrape({} as never)).resolves.toBe(ok);
    await expect(controller.getJob('job-id')).resolves.toBe(ok);
    await expect(controller.pauseJob('job-id')).resolves.toBe(ok);
    await expect(controller.resumeJob('job-id')).resolves.toBe(ok);
    await expect(controller.cancelJob('job-id')).resolves.toBe(ok);
    await expect(controller.records({} as never)).resolves.toBe(ok);
  });

  it('covers company fit endpoints', async () => {
    const service = {
      listRecords: jest.fn(async () => ok),
      getRecordByDomain: jest.fn(async () => ok),
      getActiveIcp: jest.fn(async () => ok),
      listIcpConfigs: jest.fn(async () => ok),
      upsertIcpConfig: jest.fn(async () => ok),
      enqueueOnDemand: jest.fn(async () => ok),
      enqueueRealTime: jest.fn(async () => ok),
      enqueueBatch: jest.fn(async () => ok),
      enqueueScheduled: jest.fn(async () => ok),
    };
    const controller = new CompanyFitController(service as never);

    await expect(controller.list({} as never)).resolves.toBe(ok);
    await expect(controller.getByDomain('acme.test')).resolves.toBe(ok);
    await expect(controller.getActiveIcp()).resolves.toBe(ok);
    await expect(controller.listIcpVersions()).resolves.toBe(ok);
    await expect(controller.upsertIcp({} as never)).resolves.toBe(ok);
    await expect(controller.triggerOnDemand({} as never)).resolves.toBe(ok);
    await expect(controller.triggerRealTime({} as never)).resolves.toBe(ok);
    await expect(controller.triggerBatch({} as never)).resolves.toBe(ok);
    await expect(controller.triggerScheduled({} as never)).resolves.toBe(ok);
  });
});
