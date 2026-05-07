import { LeadSourceType } from '../entities/enums';
import { ScrapeRunnerService } from './scrape-runner.service';

describe('ScrapeRunnerService wholesale fit gates', () => {
  function service() {
    const leads = {
      create: jest.fn(async (dto) => ({ id: 'lead-id', ...dto })),
    };
    const fitVerifier = {
      beginRun: jest.fn(),
      verify: jest.fn(),
    };
    const config = { get: jest.fn(() => undefined) };
    const runner = new ScrapeRunnerService(
      {} as never,
      {} as never,
      {} as never,
      leads as never,
      {} as never,
      fitVerifier as never,
      config as never,
      {} as never,
    ) as ScrapeRunnerService & {
      __leads: typeof leads;
      __fitVerifier: typeof fitVerifier;
    };
    runner.__leads = leads;
    runner.__fitVerifier = fitVerifier;
    return runner as unknown as {
      evaluateWholesaleFit(
        payload: Record<string, unknown>,
        profile: Record<string, unknown> | null,
      ): { accepted: boolean; reason: string };
      persistLead(
        payload: Record<string, unknown>,
        profile: Record<string, unknown> | null,
        scrapeJobId: string,
      ): Promise<{ persisted: boolean; score: number; leadId?: string }>;
      __leads: typeof leads;
      __fitVerifier: typeof fitVerifier;
    };
  }

  const clothingProfile = {
    productName: 'Button Down Dress Shirts',
    productCategory: 'Professional Clothing',
    description: 'Wholesale professional apparel buyer profile.',
    fitKeywords: ['Button Down Dress Shirts', 'Professional Clothing'],
    targetIndustries: ['corporate apparel distributors'],
    targetRegions: ['Ontario, Canada'],
  };

  it('rejects unrelated service companies for a clothing profile', () => {
    const result = service().evaluateWholesaleFit(
      {
        companyName: 'Northstar Security Services',
        industry: 'Security services',
        initialSummary: 'Security guard services and surveillance for commercial properties.',
        sourceUrl: 'https://northstar-security.example',
        contactUrl: 'https://northstar-security.example/contact',
        emails: ['sales@northstar-security.example'],
        location: 'Toronto, Ontario, Canada',
        sourceType: LeadSourceType.WEBSITE,
        searchQuery: 'professional clothing wholesale buyers Ontario',
      },
      clothingProfile,
    );

    expect(result).toEqual({
      accepted: false,
      reason: 'outside_professional_clothing_category_service_vertical',
    });
  });

  it('accepts direct apparel wholesale evidence for the same clothing profile', () => {
    const result = service().evaluateWholesaleFit(
      {
        companyName: 'Metro Corporate Apparel Distributors',
        industry: 'Wholesale apparel',
        initialSummary:
          'Distributor of dress shirts, uniforms, and corporate apparel with wholesale accounts for retailers.',
        sourceUrl: 'https://metro-apparel.example',
        contactUrl: 'https://metro-apparel.example/wholesale',
        emails: ['wholesale@metro-apparel.example'],
        location: 'Toronto, Ontario, Canada',
        sourceType: LeadSourceType.WEBSITE,
        searchQuery: 'dress shirt corporate apparel distributors Ontario',
      },
      clothingProfile,
    );

    expect(result.accepted).toBe(true);
  });

  it('uses cleaning-specific tuning instead of accepting apparel drift', () => {
    const result = service().evaluateWholesaleFit(
      {
        companyName: 'Fashion District Apparel Buyers',
        industry: 'Wholesale apparel',
        initialSummary: 'Distributor of garments and fashion accessories for boutiques.',
        sourceUrl: 'https://fashion-district.example',
        contactUrl: 'https://fashion-district.example/wholesale',
        emails: ['wholesale@fashion-district.example'],
        location: 'Toronto, Ontario, Canada',
        sourceType: LeadSourceType.WEBSITE,
        searchQuery: 'commercial disinfectant cleaning wipes wholesale Ontario',
      },
      {
        productName: 'Commercial Disinfectant Wipes',
        productCategory: 'Cleaning Supplies',
        description: 'Wholesale cleaning and sanitation supplies.',
        fitKeywords: ['disinfectant wipes', 'cleaning supplies', 'sanitation'],
        targetIndustries: ['janitorial supply distributors'],
        targetRegions: ['Ontario, Canada'],
      },
    );

    expect(result).toEqual({
      accepted: false,
      reason: 'outside_cleaning_category_service_vertical',
    });
  });

  it('accepts direct cleaning wholesale evidence for a cleaning profile', () => {
    const result = service().evaluateWholesaleFit(
      {
        companyName: 'Ontario Janitorial Supply Wholesale',
        industry: 'Janitorial supplies',
        initialSummary:
          'Wholesale distributor of cleaning wipes, disinfectants, mops, and sanitation supplies for facilities.',
        sourceUrl: 'https://ontario-janitorial.example',
        contactUrl: 'https://ontario-janitorial.example/wholesale',
        emails: ['sales@ontario-janitorial.example'],
        location: 'Toronto, Ontario, Canada',
        sourceType: LeadSourceType.WEBSITE,
        searchQuery: 'commercial disinfectant cleaning wipes wholesale Ontario',
      },
      {
        productName: 'Commercial Disinfectant Wipes',
        productCategory: 'Cleaning Supplies',
        description: 'Wholesale cleaning and sanitation supplies.',
        fitKeywords: ['disinfectant wipes', 'cleaning supplies', 'sanitation'],
        targetIndustries: ['janitorial supply distributors'],
        targetRegions: ['Ontario, Canada'],
      },
    );

    expect(result.accepted).toBe(true);
  });

  it('rejects low-score soft fit verifier failures instead of saving poor leads', async () => {
    const runner = service();
    runner.__fitVerifier.verify.mockResolvedValueOnce({
      accepted: false,
      score: 31,
      summary: 'Weak but reviewable apparel buyer evidence.',
      industry: 'Apparel retail',
      poorFitSignals: ['missing_buyer_channel_signal'],
      reason: 'ai_fit_rejected',
      aiUsed: true,
      cacheHit: false,
    });

    const result = await runner.persistLead(
      {
        companyName: 'Main Street Apparel Co',
        industry: 'Apparel retail',
        initialSummary:
          'Clothing retailer with apparel catalog and business contact page.',
        sourceUrl: 'https://mainstreet-apparel.example',
        contactUrl: 'https://mainstreet-apparel.example/contact',
        emails: [],
        location: 'Toronto, Ontario, Canada',
        sourceType: LeadSourceType.WEBSITE,
        searchQuery: 'button down dress shirts apparel retailers Ontario',
      },
      clothingProfile,
      'scrape-job-id',
    );

    expect(result.persisted).toBe(false);
    expect(runner.__leads.create).not.toHaveBeenCalled();
  });

  it('hard rejects dictionary and encyclopedia domains before scoring', async () => {
    const runner = service();

    const result = await runner.persistLead(
      {
        companyName: 'Britannica',
        domain: 'britannica.com',
        industry: 'Reference',
        initialSummary:
          'Encyclopedia article about button-down shirts and clothing terminology.',
        sourceUrl: 'https://www.britannica.com/topic/shirt',
        contactUrl: 'https://www.britannica.com/contact',
        emails: ['info@britannica.com'],
        location: 'Toronto, Ontario, Canada',
        sourceType: LeadSourceType.WEBSITE,
        searchQuery: 'button down dress shirts apparel retailers Ontario',
      },
      clothingProfile,
      'scrape-job-id',
    );

    expect(result.persisted).toBe(false);
    expect(runner.__fitVerifier.verify).not.toHaveBeenCalled();
    expect(runner.__leads.create).not.toHaveBeenCalled();
  });

  it('hard rejects travel domains before scoring', async () => {
    const runner = service();

    const result = await runner.persistLead(
      {
        companyName: 'Tripadvisor',
        domain: 'tripadvisor.com',
        industry: 'Travel',
        initialSummary:
          'Travel guide and review page mentioning clothing stores in Ontario.',
        sourceUrl: 'https://www.tripadvisor.com/Attractions-g154979-Activities-c26-Ontario.html',
        contactUrl: 'https://www.tripadvisor.com/contact',
        emails: ['info@tripadvisor.com'],
        location: 'Toronto, Ontario, Canada',
        sourceType: LeadSourceType.WEBSITE,
        searchQuery: 'button down dress shirts apparel retailers Ontario',
      },
      clothingProfile,
      'scrape-job-id',
    );

    expect(result.persisted).toBe(false);
    expect(runner.__fitVerifier.verify).not.toHaveBeenCalled();
    expect(runner.__leads.create).not.toHaveBeenCalled();
  });

  it.each([
    ['China Dragon Travel', 'chinadragontravel.com', 'https://www.chinadragontravel.com/china-guide'],
    ['Facts and Details', 'factsanddetails.com', 'https://factsanddetails.com/world/cat57/sub374/item2182.html'],
    ['WorldAtlas', 'worldatlas.com', 'https://www.worldatlas.com/articles/major-industries.html'],
    ['NEXT IAS', 'nextias.com', 'https://www.nextias.com/current-affairs'],
    ['Commonwealth Autism', 'commonwealthautism.org', 'https://commonwealthautism.org/resources'],
    ['New World Encyclopedia', 'newworldencyclopedia.org', 'https://www.newworldencyclopedia.org/entry/Textile'],
    ['Dayton Hoopla', 'beta.daytonhoopla.com', 'https://beta.daytonhoopla.com/events'],
    ['Surgical Mart', 'surgicalmart.com', 'https://surgicalmart.com/products'],
    ['Kotaku', 'kotaku.com', 'https://kotaku.com/latest-news'],
    ['TechSpot', 'techspot.com', 'https://www.techspot.com/reviews/'],
    ['Apple App Store', null, 'https://apps.apple.com/ca/app/example/id123'],
  ])('hard rejects non-wholesale content domain %s before scoring', async (companyName, domain, sourceUrl) => {
    const runner = service();

    const result = await runner.persistLead(
      {
        companyName,
        domain,
        industry: 'Information',
        initialSummary:
          'Reference, news, software, travel guide, or educational content page that mentions retail categories but is not a wholesale buyer.',
        sourceUrl,
        contactUrl: sourceUrl,
        emails: domain ? [`info@${domain}`] : [],
        location: 'Toronto, Ontario, Canada',
        sourceType: LeadSourceType.WEBSITE,
        searchQuery: 'button down dress shirts apparel retailers Ontario',
      },
      clothingProfile,
      'scrape-job-id',
    );

    expect(result.persisted).toBe(false);
    expect(runner.__fitVerifier.verify).not.toHaveBeenCalled();
    expect(runner.__leads.create).not.toHaveBeenCalled();
  });

  it('hard rejects government sites before scoring', async () => {
    const runner = service();

    const result = await runner.persistLead(
      {
        companyName: 'Ontario Ministry of Economic Development',
        domain: 'ontario.ca',
        industry: 'Government',
        initialSummary:
          'Government information page with resources for Ontario apparel businesses.',
        sourceUrl: 'https://www.ontario.ca/page/business-resources',
        contactUrl: 'https://www.ontario.ca/contact-us',
        emails: ['info@ontario.ca'],
        location: 'Toronto, Ontario, Canada',
        sourceType: LeadSourceType.WEBSITE,
        searchQuery: 'button down dress shirts apparel retailers Ontario',
      },
      clothingProfile,
      'scrape-job-id',
    );

    expect(result.persisted).toBe(false);
    expect(runner.__fitVerifier.verify).not.toHaveBeenCalled();
    expect(runner.__leads.create).not.toHaveBeenCalled();
  });

  it('hard rejects non-commercial associations without buyer-channel evidence', async () => {
    const runner = service();

    const result = await runner.persistLead(
      {
        companyName: 'Ontario Fashion Association',
        domain: 'ontariofashionassociation.example',
        industry: 'Industry association',
        initialSummary:
          'Non-profit association and member directory for fashion professionals and industry events.',
        sourceUrl: 'https://ontariofashionassociation.example/members',
        contactUrl: 'https://ontariofashionassociation.example/contact',
        emails: ['info@ontariofashionassociation.example'],
        location: 'Toronto, Ontario, Canada',
        sourceType: LeadSourceType.WEBSITE,
        searchQuery: 'button down dress shirts apparel retailers Ontario',
      },
      clothingProfile,
      'scrape-job-id',
    );

    expect(result.persisted).toBe(false);
    expect(runner.__fitVerifier.verify).not.toHaveBeenCalled();
    expect(runner.__leads.create).not.toHaveBeenCalled();
  });

  it('persists medium-score heuristic apparel matches for manual review', async () => {
    const runner = service();
    runner.__fitVerifier.verify.mockResolvedValueOnce({
      accepted: false,
      score: 39,
      summary: 'Likely apparel retail category buyer, but buyer channel is not explicit.',
      industry: 'Apparel retail',
      poorFitSignals: ['missing_buyer_channel_signal'],
      reason: 'ai_fit_rejected',
      aiUsed: true,
      cacheHit: false,
    });

    const result = await runner.persistLead(
      {
        companyName: 'Main Street Apparel Co',
        industry: 'Apparel retail',
        initialSummary:
          'Clothing retail store and boutique selling dress shirts, professional clothing, menswear, and womenswear apparel.',
        sourceUrl: 'https://mainstreet-apparel.example',
        contactUrl: 'https://mainstreet-apparel.example/contact',
        emails: [],
        location: 'Toronto, Ontario, Canada',
        sourceType: LeadSourceType.WEBSITE,
        searchQuery: 'button down dress shirts apparel retailers Ontario',
      },
      clothingProfile,
      'scrape-job-id',
    );

    expect(result.persisted).toBe(true);
    expect(runner.__leads.create).toHaveBeenCalledWith(
      expect.objectContaining({
        companyName: 'Main Street Apparel Co',
        score: 39,
        poorFitSignals: expect.arrayContaining([
          'missing_buyer_channel_signal',
          'manual_review_recommended',
        ]),
      }),
    );
  });

  it('keeps query-only category matches for manual review when verifier is positive', async () => {
    const runner = service();
    runner.__fitVerifier.verify.mockResolvedValueOnce({
      accepted: true,
      score: 46,
      summary: 'Directory result has limited text but enough context to review.',
      industry: 'Retail',
      poorFitSignals: ['missing_professional_clothing_category_signal'],
      reason: 'heuristic_only',
      aiUsed: false,
      cacheHit: false,
    });

    const result = await runner.persistLead(
      {
        companyName: 'Main Street Retail Co',
        industry: 'Retail',
        initialSummary: 'Retail company with business contact page.',
        sourceUrl: 'https://mainstreetretail.ca',
        contactUrl: 'https://mainstreetretail.ca/contact',
        emails: [],
        location: undefined,
        sourceType: LeadSourceType.WEBSITE,
        searchQuery: 'button down dress shirts apparel retailers Ontario',
      },
      clothingProfile,
      'scrape-job-id',
    );

    expect(result.persisted).toBe(true);
    expect(runner.__fitVerifier.verify).toHaveBeenCalled();
    expect(runner.__leads.create).toHaveBeenCalledWith(
      expect.objectContaining({
        companyName: 'Main Street Retail Co',
        score: 46,
      }),
    );
  });

  it('persists strong heuristic matches without waiting for AI verification', async () => {
    const runner = service();

    const result = await runner.persistLead(
      {
        companyName: 'Metro Apparel Wholesale',
        domain: 'metroapparel.ca',
        industry: 'Wholesale apparel',
        initialSummary:
          'Wholesale apparel distributor supplying dress shirts, professional clothing, menswear, and womenswear to retail stores and boutiques.',
        sourceUrl: 'https://metroapparel.ca',
        contactUrl: 'https://metroapparel.ca/wholesale',
        emails: ['wholesale@metroapparel.ca'],
        location: 'Toronto, Ontario, Canada',
        sourceType: LeadSourceType.WEBSITE,
        searchQuery: 'button down dress shirts apparel distributors Ontario',
      },
      clothingProfile,
      'scrape-job-id',
    );

    expect(result.persisted).toBe(true);
    expect(runner.__fitVerifier.verify).not.toHaveBeenCalled();
    expect(runner.__leads.create).toHaveBeenCalledWith(
      expect.objectContaining({
        companyName: 'Metro Apparel Wholesale',
        score: expect.any(Number),
      }),
    );
  });

  it('accepts apparel retail buyers as product-channel leads', () => {
    const result = service().evaluateWholesaleFit(
      {
        companyName: 'Main Street Apparel Co',
        industry: 'Apparel retail',
        initialSummary:
          'Clothing retail store and boutique selling dress shirts, professional clothing, menswear, and womenswear apparel.',
        sourceUrl: 'https://mainstreet-apparel.example',
        contactUrl: 'https://mainstreet-apparel.example/contact',
        emails: ['info@mainstreet-apparel.example'],
        location: 'Toronto, Ontario, Canada',
        sourceType: LeadSourceType.WEBSITE,
        searchQuery: 'button down dress shirts apparel retailers Ontario',
      },
      clothingProfile,
    );

    expect(result.accepted).toBe(true);
  });

  it('falls back to domain company identity for clothing product-page titles', async () => {
    const runner = service();
    runner.__fitVerifier.verify.mockResolvedValueOnce({
      accepted: true,
      score: 48,
      summary: 'Canadian apparel retailer with dress shirt category evidence.',
      industry: 'Apparel retail',
      poorFitSignals: [],
      reason: 'ai_fit_accepted',
      aiUsed: true,
      cacheHit: false,
    });

    const result = await runner.persistLead(
      {
        companyName: "Men's Dress Shirts",
        domain: 'harryrosen.com',
        industry: 'Apparel retail',
        initialSummary:
          'Canadian clothing retailer selling dress shirts, professional clothing, menswear, and apparel.',
        sourceUrl: 'https://www.harryrosen.com/en/shop/dress-shirts',
        contactUrl: 'https://www.harryrosen.com/en/contact-us',
        emails: [],
        location: undefined,
        sourceType: LeadSourceType.GOOGLE_SEARCH,
        searchQuery: 'men button down dress shirts professional ontario',
      },
      clothingProfile,
      'scrape-job-id',
    );

    expect(result.persisted).toBe(true);
    expect(runner.__leads.create).toHaveBeenCalledWith(
      expect.objectContaining({
        companyName: 'Harryrosen',
        domain: 'harryrosen.com',
      }),
    );
  });

  it('uses the URL-implied company name when the scraped name is a mismatched page title', async () => {
    const runner = service();
    runner.__fitVerifier.verify.mockResolvedValueOnce({
      accepted: true,
      score: 51,
      summary: 'Canadian apparel retailer with dress shirt category evidence.',
      industry: 'Apparel retail',
      poorFitSignals: [],
      reason: 'ai_fit_accepted',
      aiUsed: true,
      cacheHit: false,
    });

    const result = await runner.persistLead(
      {
        companyName: 'Best Button Down Shirt Stores in Ontario',
        domain: 'metroapparel.ca',
        industry: 'Apparel retail',
        initialSummary:
          'Canadian clothing retailer selling dress shirts, professional clothing, menswear, and apparel.',
        sourceUrl: 'https://www.metroapparel.ca/collections/dress-shirts',
        contactUrl: 'https://www.metroapparel.ca/contact',
        emails: [],
        location: undefined,
        sourceType: LeadSourceType.GOOGLE_SEARCH,
        searchQuery: 'men button down dress shirts professional ontario',
      },
      clothingProfile,
      'scrape-job-id',
    );

    expect(result.persisted).toBe(true);
    expect(runner.__leads.create).toHaveBeenCalledWith(
      expect.objectContaining({
        companyName: 'Metroapparel',
        domain: 'metroapparel.ca',
      }),
    );
  });

  it('does not reject Apify fallback summaries as fake search-result companies', async () => {
    const runner = service();
    runner.__fitVerifier.verify.mockResolvedValueOnce({
      accepted: true,
      score: 47,
      summary: 'Canadian apparel retailer with product category evidence.',
      industry: 'Apparel retail',
      poorFitSignals: [],
      reason: 'ai_fit_accepted',
      aiUsed: true,
      cacheHit: false,
    });

    const result = await runner.persistLead(
      {
        companyName: 'Premium Dress Shirts in Slim & Modern Fits Since 1909',
        domain: null,
        industry: undefined,
        initialSummary:
          'Apify Google Search result captured for query: men button down dress shirts professional ontario | Canadian clothing retailer selling dress shirts and menswear.',
        sourceUrl: 'https://www.tiptop.ca/collections/dress-shirts',
        contactUrl: 'https://www.tiptop.ca/contact-us',
        emails: [],
        location: undefined,
        sourceType: LeadSourceType.GOOGLE_SEARCH,
        searchQuery: 'men button down dress shirts professional ontario',
      },
      clothingProfile,
      'scrape-job-id',
    );

    expect(result.persisted).toBe(true);
    expect(runner.__leads.create).toHaveBeenCalledWith(
      expect.objectContaining({
        companyName: 'Tiptop',
        domain: undefined,
      }),
    );
  });

  it('rejects product-name-only clothing matches without buyer-channel evidence', async () => {
    const runner = service();
    runner.__fitVerifier.verify.mockResolvedValueOnce({
      accepted: true,
      score: 68,
      summary: 'Product page mentions button down dress shirts.',
      industry: 'Apparel retail',
      poorFitSignals: [],
      reason: 'ai_fit_accepted',
      aiUsed: true,
      cacheHit: false,
    });

    const result = await runner.persistLead(
      {
        companyName: 'Button Down Dress Shirts',
        domain: null,
        industry: undefined,
        initialSummary:
          'Product page for men button down dress shirts with size chart and checkout.',
        sourceUrl: 'https://example-clothing.ca/collections/button-down-dress-shirts',
        contactUrl: 'https://example-clothing.ca/contact',
        emails: [],
        location: undefined,
        sourceType: LeadSourceType.GOOGLE_SEARCH,
        searchQuery: 'men button down dress shirts professional ontario',
      },
      clothingProfile,
      'scrape-job-id',
    );

    expect(result.persisted).toBe(false);
    expect(runner.__leads.create).not.toHaveBeenCalled();
  });

  it('scores query-set scrape jobs with their owning product profile instead of the latest profile', async () => {
    const leads = {
      create: jest.fn(async (dto) => ({ id: 'lead-id', ...dto })),
    };
    const fitVerifier = {
      beginRun: jest.fn(),
      verify: jest.fn(),
    };
    const googleSearch = {
      searchToLeads: jest.fn(async () => [
        {
          companyName: 'Metro Apparel Wholesale',
          domain: 'metroapparel.ca',
          industry: 'Wholesale apparel',
          initialSummary:
            'Wholesale apparel distributor supplying dress shirts, professional clothing, menswear, and womenswear to retail stores and boutiques.',
          sourceUrl: 'https://metroapparel.ca',
          contactUrl: 'https://metroapparel.ca/wholesale',
          emails: ['wholesale@metroapparel.ca'],
          location: 'Toronto, Ontario, Canada',
          sourceType: LeadSourceType.GOOGLE_SEARCH,
          searchQuery: 'button down dress shirts apparel distributors Ontario',
        },
      ]),
    };
    const profiles = {
      findOne: jest.fn(async ({ where }) =>
        where.id === 'clothing-profile-id' ? clothingProfile : null,
      ),
      find: jest.fn(async () => [
        {
          productName: 'Commercial Disinfectant Wipes',
          productCategory: 'Cleaning Supplies',
          description: 'Latest profile that should not be used.',
          fitKeywords: ['disinfectant wipes'],
          targetIndustries: ['janitorial supply distributors'],
          targetRegions: ['Ontario, Canada'],
        },
      ]),
    };
    const querySets = {
      findOne: jest.fn(async () => ({
        id: 'query-set-id',
        productProfileId: 'clothing-profile-id',
      })),
    };
    const runner = new ScrapeRunnerService(
      {} as never,
      googleSearch as never,
      {} as never,
      leads as never,
      {} as never,
      fitVerifier as never,
      { get: jest.fn(() => undefined) } as never,
      profiles as never,
      querySets as never,
    );

    const result = await runner.execute({
      id: 'scrape-job-id',
      querySetId: 'query-set-id',
      sourceType: LeadSourceType.GOOGLE_SEARCH,
      query: 'button down dress shirts apparel distributors Ontario',
    } as never);

    expect(result.leadsFound).toBe(1);
    expect(profiles.findOne).toHaveBeenCalledWith({
      where: { id: 'clothing-profile-id' },
    });
    expect(profiles.find).not.toHaveBeenCalled();
    expect(leads.create).toHaveBeenCalledWith(
      expect.objectContaining({
        companyName: 'Metro Apparel Wholesale',
        productName: 'Button Down Dress Shirts',
      }),
    );
  });

  it('runs Google search candidates without emails through Tier 2 before persisting', async () => {
    const leads = {
      create: jest.fn(async (dto) => ({ id: 'lead-id', ...dto })),
    };
    const fitVerifier = {
      beginRun: jest.fn(),
      verify: jest.fn(),
    };
    const googleSearch = {
      searchToLeads: jest.fn(async () => [
        {
          companyName: 'Metro Apparel Wholesale',
          domain: 'metroapparel.ca',
          industry: 'Wholesale apparel',
          initialSummary:
            'Wholesale apparel distributor supplying dress shirts and professional clothing to retail stores.',
          sourceUrl: 'https://metroapparel.ca',
          contactUrl: 'https://metroapparel.ca/contact',
          emails: [],
          location: 'Toronto, Ontario, Canada',
          sourceType: LeadSourceType.GOOGLE_SEARCH,
          searchQuery: 'button down dress shirts apparel distributors Ontario',
        },
      ]),
    };
    const tier2Agent = {
      run: jest.fn(async ({ seed, persistLead }) =>
        persistLead({
          ...seed,
          emails: ['sales@metroapparel.ca'],
          contactUrl: 'https://metroapparel.ca/contact',
        }),
      ),
    };
    const profiles = {
      find: jest.fn(async () => [clothingProfile]),
    };
    const runner = new ScrapeRunnerService(
      {} as never,
      googleSearch as never,
      {} as never,
      leads as never,
      tier2Agent as never,
      fitVerifier as never,
      { get: jest.fn(() => undefined) } as never,
      profiles as never,
    );

    const result = await runner.execute({
      id: 'scrape-job-id',
      sourceType: LeadSourceType.GOOGLE_SEARCH,
      query: 'button down dress shirts apparel distributors Ontario',
    } as never);

    expect(result.leadsFound).toBe(1);
    expect(result.tier2SuccessCount).toBe(1);
    expect(tier2Agent.run).toHaveBeenCalledTimes(1);
    expect(leads.create).toHaveBeenCalledWith(
      expect.objectContaining({
        companyName: 'Metro Apparel Wholesale',
        emails: ['sales@metroapparel.ca'],
      }),
    );
  });
});
