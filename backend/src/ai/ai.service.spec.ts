import { AiService } from './ai.service';
import { QuerySourceType } from '../entities/enums';

describe('AiService persona targeting heuristics', () => {
  function service() {
    return new AiService({ get: jest.fn(() => undefined) } as never);
  }

  it('anchors construction hand tools to industrial buyer channels', () => {
    const ai = service() as unknown as {
      detectProductFamily(input: string): string;
      buildPersonaDiversityBrief(
        productName: string,
        productCategory: string,
        region: string,
        supplierCompanyName?: string,
      ): { anchors: Array<{ businessType: string }> };
      fallbackBuyerPersonas(
        productName: string,
        productCategory: string,
        supplierCompanyName?: string,
        diversityBrief?: { anchors: Array<{ businessType: string }> },
      ): Array<{ businessType: string; reasoning: string }>;
      refinePersonas(
        personas: Array<{ id: string; name: string; businessType: string; reasoning: string }>,
        productName: string,
        productCategory: string,
      ): Array<{ businessType: string; reasoning: string }>;
    };

    expect(
      ai.detectProductFamily('Snap-On Nano/Axcess Tool Kit Hand Tools / Construction'),
    ).toBe('industrial');

    const brief = ai.buildPersonaDiversityBrief(
      'Snap-On Nano/Axcess Tool Kit',
      'Hand Tools / Construction',
      'Ontario, Canada',
      'GWSConnect24',
    );
    const anchorText = brief.anchors.map((anchor) => anchor.businessType).join(' ');

    expect(anchorText).toMatch(/tool|industrial|contractor|construction|hardware|mro|automotive/i);
    expect(anchorText).not.toMatch(/healthcare|clinic|foodservice|restaurant|grocery/i);

    const personas = ai.refinePersonas(
      ai.fallbackBuyerPersonas(
        'Snap-On Nano/Axcess Tool Kit',
        'Hand Tools / Construction',
        'GWSConnect24',
        brief,
      ).map((persona, index) => ({
        id: `persona_${index}`,
        name: persona.businessType,
        businessType: persona.businessType,
        reasoning: persona.reasoning,
      })),
      'Snap-On Nano/Axcess Tool Kit',
      'Hand Tools / Construction',
    );
    const personaText = personas
      .map((persona) => `${persona.businessType} ${persona.reasoning}`)
      .join(' ');

    expect(personaText).toMatch(/tool|industrial|contractor|construction|hardware|mro|automotive/i);
    expect(personaText).not.toMatch(/healthcare|clinic|foodservice|restaurant|grocery/i);
  });

  it('detects the supported physical product families', () => {
    const ai = service() as unknown as {
      detectProductFamily(input: string): string;
    };

    const examples: Array<[string, string]> = [
      ['commercial disinfectant cleaning wipes', 'cleaning'],
      ['laundry detergent for linen service', 'laundry'],
      ['wireless bluetooth headphones electronics', 'electronics'],
      ['gaming controller for esports arcade', 'gaming'],
      ['cotton hoodie casual clothing', 'casual_clothing'],
      ['button down dress shirts professional clothing', 'professional_clothing'],
      ['waterproof work boots footwear', 'footwear'],
      ['yoga fitness sports equipment', 'sports'],
      ['stainless steel cookware home kitchen', 'home_kitchen'],
      ['hotel bedding sheet set', 'bedding'],
      ['office notebooks and folders', 'office'],
      ['countertop blender small appliance', 'small_appliances'],
      ['first aid medical clinic supplies healthcare', 'healthcare'],
      ['salon skincare beauty products', 'beauty'],
      ['auto detailing automotive kit', 'automotive'],
      ['coffee beverage grocery snack', 'food_beverage'],
      ['educational toy puzzle set', 'toys'],
      ['office chair furniture', 'furniture'],
      ['dog grooming pet supplies', 'pets'],
      ['greenhouse farming irrigation supplies', 'farming'],
    ];

    for (const [input, expected] of examples) {
      expect(ai.detectProductFamily(input)).toBe(expected);
    }
  });

  it('keeps professional clothing personas in apparel and wholesale channels', () => {
    const ai = service() as unknown as {
      buildPersonaDiversityBrief(
        productName: string,
        productCategory: string,
        region: string,
        supplierCompanyName?: string,
      ): { anchors: Array<{ businessType: string }> };
      assessPersonaAlignment(
        personas: Array<{ id: string; name: string; businessType: string; reasoning: string }>,
        productName: string,
        productCategory: string,
      ): { valid: boolean; feedback: string[] };
      refinePersonas(
        personas: Array<{ id: string; name: string; businessType: string; reasoning: string }>,
        productName: string,
        productCategory: string,
      ): Array<{ businessType: string; reasoning: string }>;
      fallbackBuyerPersonas(
        productName: string,
        productCategory: string,
        supplierCompanyName?: string,
      ): Array<{ businessType: string; reasoning: string }>;
      sanitizeQueryBySource(
        sourceType: QuerySourceType,
        value: string,
        region: string,
        persona: { id: string; name: string; businessType: string; reasoning: string },
        productName: string,
      ): string;
    };

    const brief = ai.buildPersonaDiversityBrief(
      'Button Down Dress Shirts',
      'Professional Clothing',
      'Ontario, Canada',
      'GWSConnect24',
    );
    const anchorText = brief.anchors.map((anchor) => anchor.businessType).join(' ');

    expect(anchorText).toMatch(/apparel|clothing|shirt|retail|boutique|marketplace|distributor|outfitter|private label|womenswear|menswear/i);
    expect(anchorText).not.toMatch(/janitorial|cleaning|sanitation|cybersecurity|managed service|security service|hospitality|hotel|restaurant|foodservice/i);

    const assessment = ai.assessPersonaAlignment(
      [
        {
          id: 'persona_000',
          name: 'Hospitality Operator',
          businessType: 'hospitality operators and outfitters',
          reasoning:
            'Hospitality operators purchase guest-facing supplies for restaurants and hotels.',
        },
        {
          id: 'persona_001',
          name: 'Security Services Buyer',
          businessType: 'security services companies',
          reasoning:
            'Security services companies buy generic office supplies for staff operations and may occasionally need vendor purchasing.',
        },
        {
          id: 'persona_002',
          name: 'Janitorial Distributor',
          businessType: 'janitorial supply distributors',
          reasoning:
            'Janitorial distributors buy in bulk with MOQ concerns for facility supply resale.',
        },
        {
          id: 'persona_003',
          name: 'Power Tool Distributor',
          businessType: 'power tool and hardware distributors',
          reasoning:
            'Hardware distributors buy hand tools in bulk for contractor resale with margin and reorder requirements.',
        },
        {
          id: 'persona_004',
          name: 'Laundry Supplier',
          businessType: 'commercial laundry and linen service suppliers',
          reasoning:
            'Laundry suppliers buy linen and detergent products in bulk for route service accounts.',
        },
      ],
      'Button Down Dress Shirts',
      'Professional Clothing',
    );

    expect(assessment.valid).toBe(false);
    expect(assessment.feedback.join(' ')).toMatch(/off-family|professional_clothing|drifts/i);

    const refined = ai.refinePersonas(
      [
        {
          id: 'persona_001',
          name: 'Power Tool Distributor',
          businessType: 'power tool and hardware distributors',
          reasoning:
            'Hardware distributors buy hand tools in bulk for contractor resale with margin and reorder requirements.',
        },
        {
          id: 'persona_002',
          name: 'Professional Apparel Distributor',
          businessType: 'professional apparel distributors',
          reasoning:
            'Professional apparel distributors buy Button Down Dress Shirts in case-pack volumes for resale, margin stability, and repeat replenishment.',
        },
      ],
      'Button Down Dress Shirts',
      'Professional Clothing',
    );
    expect(refined).toHaveLength(1);
    expect(refined[0].businessType).toMatch(/apparel/i);

    const fallbackText = ai
      .fallbackBuyerPersonas(
        'Button Down Dress Shirts',
        'Professional Clothing',
        'GWSConnect24',
      )
      .map((persona) => `${persona.businessType} ${persona.reasoning}`)
      .join(' ');
    expect(fallbackText).toMatch(/retail|retailer|boutique|shopify|apparel|shirt|professionalwear|menswear|womenswear|private label/i);
    expect(fallbackText).not.toMatch(/power tool|hardware|laundry|janitorial|hospitality|uniform|workwear/i);

    expect(
      ai.sanitizeQueryBySource(
        QuerySourceType.DIRECTORIES,
        'professional clothing retailers and',
        '',
        {
          id: 'persona_001',
          name: 'Apparel Retail Buyer',
          businessType: 'apparel retail buyers',
          reasoning: 'Retail buyers source Button Down Dress Shirts for resale.',
        },
        'Button Down Dress Shirts',
      ),
    ).toBe('professional clothing retailers');
  });

  it('anchors cleaning and laundry products to sanitation and laundry buyer channels', async () => {
    const ai = service() as unknown as {
      buildPersonaDiversityBrief(
        productName: string,
        productCategory: string,
        region: string,
        supplierCompanyName?: string,
      ): { anchors: Array<{ businessType: string }> };
      reasonBuyerPersonas(
        productName: string,
        productCategory: string,
        region: string,
        supplierCompanyName?: string,
      ): Promise<Array<{ businessType: string; reasoning: string }>>;
    };

    const brief = ai.buildPersonaDiversityBrief(
      'Commercial Cleaning and Laundry Supplies',
      'Cleaning and Laundry',
      'Ontario, Canada',
      'GWSConnect24',
    );
    const anchorText = brief.anchors.map((anchor) => anchor.businessType).join(' ');

    expect(anchorText).toMatch(/clean|janitorial|sanit|laundry|linen|facility|housekeeping/i);
    expect(anchorText).not.toMatch(/healthcare|clinic|medical|foodservice|restaurant|grocery/i);

    const personas = await ai.reasonBuyerPersonas(
      'Commercial Cleaning and Laundry Supplies',
      'Cleaning and Laundry',
      'Ontario, Canada',
      'GWSConnect24',
    );
    const personaText = personas
      .map((persona) => `${persona.businessType} ${persona.reasoning}`)
      .join(' ');

    expect(personaText).toMatch(/clean|janitorial|sanit|laundry|linen|facility|housekeeping/i);
    expect(personaText).not.toMatch(/healthcare|clinic|medical|foodservice|restaurant|grocery/i);
  });

  it('does not leak laundry or cleaning personas into pet and farming products', () => {
    const ai = service() as unknown as {
      buildPersonaDiversityBrief(
        productName: string,
        productCategory: string,
        region: string,
        supplierCompanyName?: string,
      ): { anchors: Array<{ businessType: string }> };
      assessPersonaAlignment(
        personas: Array<{ id: string; name: string; businessType: string; reasoning: string }>,
        productName: string,
        productCategory: string,
      ): { valid: boolean; feedback: string[] };
      refinePersonas(
        personas: Array<{ id: string; name: string; businessType: string; reasoning: string }>,
        productName: string,
        productCategory: string,
      ): Array<{ businessType: string; reasoning: string }>;
      fallbackBuyerPersonas(
        productName: string,
        productCategory: string,
        supplierCompanyName?: string,
      ): Array<{ businessType: string; reasoning: string }>;
    };

    const productName = 'Dog Feed Storage Bins';
    const productCategory = 'Farming and Pet Supplies';
    const brief = ai.buildPersonaDiversityBrief(
      productName,
      productCategory,
      'Ontario, Canada',
      'GWSConnect24',
    );
    const anchorText = brief.anchors.map((anchor) => anchor.businessType).join(' ');

    expect(anchorText).toMatch(/pet|dog|cat|animal|grooming|kennel|aquarium/i);
    expect(anchorText).not.toMatch(/laundry|laundromat|linen|janitorial|cleaning|sanitation/i);

    const assessment = ai.assessPersonaAlignment(
      [
        {
          id: 'persona_001',
          name: 'Laundromat Operator',
          businessType: 'multi-location laundromat operators',
          reasoning:
            'Laundromat operators purchase laundry consumables for vending and back-of-house operations.',
        },
        {
          id: 'persona_002',
          name: 'Pet Supply Distributor',
          businessType: 'pet supply distributors',
          reasoning:
            'Pet supply distributors buy Dog Feed Storage Bins in bulk for pet stores and animal-care accounts with MOQ and reorder requirements.',
        },
        {
          id: 'persona_003',
          name: 'Farm Supply Dealer',
          businessType: 'farm and ranch supply dealers',
          reasoning:
            'Farm supply dealers buy Dog Feed Storage Bins for rural resale channels with seasonal replenishment and margin considerations.',
        },
      ],
      productName,
      productCategory,
    );

    expect(assessment.valid).toBe(false);
    expect(assessment.feedback.join(' ')).toMatch(/off-family|pets|laundry|laundromat/i);

    const refined = ai.refinePersonas(
      [
        {
          id: 'persona_001',
          name: 'Laundromat Operator',
          businessType: 'multi-location laundromat operators',
          reasoning:
            'Laundromat operators purchase laundry consumables for vending and back-of-house operations.',
        },
        {
          id: 'persona_002',
          name: 'Pet Supply Distributor',
          businessType: 'pet supply distributors',
          reasoning:
            'Pet supply distributors buy Dog Feed Storage Bins in bulk for pet stores and animal-care accounts with MOQ and reorder requirements.',
        },
      ],
      productName,
      productCategory,
    );

    expect(refined).toHaveLength(1);
    expect(refined[0].businessType).toMatch(/pet/i);

    const fallbackText = ai
      .fallbackBuyerPersonas(productName, productCategory, 'GWSConnect24')
      .map((persona) => `${persona.businessType} ${persona.reasoning}`)
      .join(' ');
    expect(fallbackText).toMatch(/pet|dog|animal|grooming|kennel|pet supply/i);
    expect(fallbackText).not.toMatch(/laundry|laundromat|linen|janitorial|cleaning|sanitation/i);
  });

  it('renames off-family persona labels and avoids duplicated pet category prefixes', () => {
    const ai = service() as unknown as {
      refinePersonas(
        personas: Array<{
          id: string;
          name: string;
          businessType: string;
          reasoning: string;
        }>,
        productName: string,
        productCategory: string,
      ): Array<{ name: string; businessType: string; reasoning: string }>;
      fallbackBuyerPersonas(
        productName: string,
        productCategory: string,
        supplierCompanyName?: string,
      ): Array<{ name: string; businessType: string; reasoning: string }>;
    };

    const refined = ai.refinePersonas(
      [
        {
          id: 'persona_001',
          name: 'Industrial Supply House',
          businessType: 'pets pet supply distributors',
          reasoning:
            'Pet supply distributors buy Dog Feed Storage Bins in bulk for pet stores and animal-care accounts with MOQ and reorder requirements.',
        },
      ],
      'Dog Feed Storage Bins',
      'Pets',
    );

    expect(refined).toHaveLength(1);
    expect(refined[0].name).toBe('Pet Supply Distributor');
    expect(refined[0].businessType).toBe('pet supply distributors');

    const fallbackText = ai
      .fallbackBuyerPersonas('Dog Feed Storage Bins', 'Pets', 'GWSConnect24')
      .map((persona) => `${persona.name} ${persona.businessType}`)
      .join(' ');

    expect(fallbackText).not.toMatch(/\bpets pet supply/i);
    expect(fallbackText).not.toMatch(/Industrial Supply House/i);
  });

  it('does not allow apparel retail personas when the product is not clothing', () => {
    const ai = service() as unknown as {
      detectProductFamily(input: string): string;
      buildPersonaDiversityBrief(
        productName: string,
        productCategory: string,
        region: string,
        supplierCompanyName?: string,
      ): { anchors: Array<{ businessType: string }> };
      refinePersonas(
        personas: Array<{
          id: string;
          name: string;
          businessType: string;
          reasoning: string;
        }>,
        productName: string,
        productCategory: string,
      ): Array<{ name: string; businessType: string; reasoning: string }>;
    };

    const productName = 'Dog Feed Storage Bins';
    const productCategory = 'Pet Supplies';

    expect(ai.detectProductFamily(`${productName} ${productCategory}`)).toBe(
      'pets',
    );

    const brief = ai.buildPersonaDiversityBrief(
      productName,
      productCategory,
      'Ontario, Canada',
      'GWSConnect24',
    );
    const anchorText = brief.anchors
      .map((anchor) => anchor.businessType)
      .join(' ');
    expect(anchorText).not.toMatch(/apparel|clothing|fashion|menswear|womenswear/i);

    const refined = ai.refinePersonas(
      [
        {
          id: 'persona_001',
          name: 'Clothing Retail Category Buyer',
          businessType: 'clothing retail category buyers',
          reasoning:
            'Clothing retail buyers source apparel for seasonal assortments and boutique replenishment.',
        },
        {
          id: 'persona_002',
          name: 'Pet Supply Distributor',
          businessType: 'pet supply distributors',
          reasoning:
            'Pet supply distributors buy Dog Feed Storage Bins in bulk for pet stores and animal-care accounts with MOQ and reorder requirements.',
        },
      ],
      productName,
      productCategory,
    );

    expect(refined).toHaveLength(1);
    expect(refined[0].businessType).toMatch(/pet/i);
    expect(refined[0].businessType).not.toMatch(/apparel|clothing/i);
  });

  it('retunes persona names to match sports buyer channels', () => {
    const ai = service() as unknown as {
      refinePersonas(
        personas: Array<{
          id: string;
          name: string;
          businessType: string;
          reasoning: string;
        }>,
        productName: string,
        productCategory: string,
      ): Array<{ name: string; businessType: string; reasoning: string }>;
    };

    const refined = ai.refinePersonas(
      [
        {
          id: 'persona_001',
          name: 'Hospitality Linen Buyer',
          businessType: 'sporting goods distributors',
          reasoning:
            'Sporting goods distributors buy Yoga Resistance Bands for resale to gyms, clubs, schools, and retailers with MOQ and replenishment requirements.',
        },
        {
          id: 'persona_002',
          name: 'Clothing Retail Category Buyer',
          businessType: 'fitness and athletic retail category buyers',
          reasoning:
            'Fitness and athletic retail category buyers buy Yoga Resistance Bands for store assortments and training demand.',
        },
      ],
      'Yoga Resistance Bands',
      'Sports',
    );

    expect(refined).toHaveLength(2);
    expect(refined.map((persona) => persona.name)).toEqual([
      'Sporting Goods Distributor',
      'Fitness Retail Buyer',
    ]);
    expect(refined.map((persona) => persona.name).join(' ')).not.toMatch(
      /hospitality|linen|clothing/i,
    );
  });

  it('uses product-specific livestock personas for farm mineral and feed products', () => {
    const ai = service() as unknown as {
      detectProductFamily(input: string): string;
      buildPersonaDiversityBrief(
        productName: string,
        productCategory: string,
        region: string,
        supplierCompanyName?: string,
      ): { anchors: Array<{ businessType: string }> };
      fallbackBuyerPersonas(
        productName: string,
        productCategory: string,
        supplierCompanyName?: string,
      ): Array<{ businessType: string; reasoning: string }>;
      assessPersonaAlignment(
        personas: Array<{ id: string; name: string; businessType: string; reasoning: string }>,
        productName: string,
        productCategory: string,
      ): { valid: boolean; feedback: string[] };
    };

    const productName = 'Himalayan Salt Lick Mineral Blocks';
    const productCategory = 'Pet and Farming Supplies';

    expect(ai.detectProductFamily(`${productName} ${productCategory}`)).toBe(
      'farming',
    );
    expect(ai.detectProductFamily('Himalayan Animal Lick Salt')).toBe(
      'farming',
    );

    const anchorText = ai
      .buildPersonaDiversityBrief(
        productName,
        productCategory,
        'Ontario, Canada',
        'GWSConnect24',
      )
      .anchors.map((anchor) => anchor.businessType)
      .join(' ');
    expect(anchorText).toMatch(/farm|ranch|livestock|agricultural|feed/i);
    expect(anchorText).toMatch(/pet supply|pet retail|pet store/i);
    expect(anchorText).not.toMatch(/grooming|kennel|aquarium/i);

    const fallbackText = ai
      .fallbackBuyerPersonas(productName, productCategory, 'GWSConnect24')
      .map((persona) => `${persona.businessType} ${persona.reasoning}`)
      .join(' ');
    expect(fallbackText).toMatch(/livestock|ranch|feed|mineral|equine|farm/i);
    expect(fallbackText).toMatch(/pet stores|pet supply|farm animal/i);
    expect(fallbackText).not.toMatch(/grooming|kennel|aquarium|greenhouse|irrigation|tractor/i);

    const assessment = ai.assessPersonaAlignment(
      [
        {
          id: 'persona_001',
          name: 'Grooming and Kennel Buyer',
          businessType: 'pet grooming and kennel supply buyers',
          reasoning:
            'Grooming salons and kennel operators purchase pet grooming supplies for animal-care workflows.',
        },
        {
          id: 'persona_002',
          name: 'Farm Supply Dealer',
          businessType: 'livestock feed and farm supply dealers',
          reasoning:
            'Livestock feed and farm supply dealers buy Himalayan Salt Lick Mineral Blocks in bulk for ranch and animal feed customers with MOQ and reorder needs.',
        },
        {
          id: 'persona_003',
          name: 'Agricultural Co-op Feed Buyer',
          businessType: 'agricultural co-op feed buyers',
          reasoning:
            'Agricultural co-op feed buyers aggregate livestock mineral block demand for farm members and manage seasonal replenishment.',
        },
      ],
      productName,
      productCategory,
    );

    expect(assessment.valid).toBe(false);
    expect(assessment.feedback.join(' ')).toMatch(/livestock|feed|mineral|off-family/i);
  });

  it('keeps fallback personas biased toward their own product family', () => {
    const ai = service() as unknown as {
      detectProductFamily(input: string): string;
      fallbackBuyerPersonas(
        productName: string,
        productCategory: string,
        supplierCompanyName?: string,
      ): Array<{ businessType: string; reasoning: string }>;
    };

    const examples: Array<{
      product: string;
      category: string;
      family: string;
      own: RegExp;
      disallowed: RegExp;
    }> = [
      {
        product: 'Bluetooth Phone Chargers',
        category: 'Electronics',
        family: 'electronics',
        own: /electronics|charger|device|accessor/i,
        disallowed: /laundry|janitorial|pet|farm|beauty|automotive repair/i,
      },
      {
        product: 'Console Game Controllers',
        category: 'Gaming',
        family: 'gaming',
        own: /gaming|video game|console|controller|esports/i,
        disallowed: /laundry|janitorial|pet|farm|beauty|automotive repair/i,
      },
      {
        product: 'Waterproof Work Boots',
        category: 'Footwear',
        family: 'footwear',
        own: /footwear|shoe|boot/i,
        disallowed: /software|laundry|janitorial|restaurant|clinic|farm/i,
      },
      {
        product: 'Yoga Resistance Bands',
        category: 'Sports',
        family: 'sports',
        own: /sport|fitness|athletic|team|outdoor/i,
        disallowed: /software|laundry|janitorial|restaurant|clinic|beauty/i,
      },
      {
        product: 'Stainless Steel Cookware Set',
        category: 'Kitchen Appliances',
        family: 'home_kitchen',
        own: /kitchen|cookware|housewares|restaurant supply/i,
        disallowed: /software|janitorial|clinic|automotive|farm|pet grooming/i,
      },
      {
        product: 'Hotel Sheet Sets',
        category: 'Bedding',
        family: 'bedding',
        own: /bedding|textile|linen|hotel/i,
        disallowed: /software|janitorial|automotive|farm|pet grooming/i,
      },
      {
        product: 'Office Notebooks',
        category: 'Office Supplies',
        family: 'office',
        own: /office|stationery|corporate|education/i,
        disallowed: /restaurant|beauty|automotive|farm|laundromat|pet grooming/i,
      },
      {
        product: 'Countertop Blenders',
        category: 'Small Appliances',
        family: 'small_appliances',
        own: /appliance|blender|kitchen|hospitality/i,
        disallowed: /janitorial|clinic|fashion|farm|automotive repair|gaming/i,
      },
      {
        product: 'First Aid Bandage Kits',
        category: 'Healthcare Supplies',
        family: 'healthcare',
        own: /healthcare|clinic|medical|wellness/i,
        disallowed: /fashion|restaurant|cybersecurity|automotive|farm|gaming/i,
      },
      {
        product: 'Salon Skincare Serums',
        category: 'Beauty',
        family: 'beauty',
        own: /beauty|salon|spa|skincare/i,
        disallowed: /janitorial|industrial|automotive|restaurant|farm|gaming/i,
      },
      {
        product: 'Auto Detailing Kits',
        category: 'Automotive',
        family: 'automotive',
        own: /automotive|auto|garage|fleet|vehicle/i,
        disallowed: /fashion|restaurant|clinic|beauty salon|software|pet grooming|laundry/i,
      },
      {
        product: 'Packaged Coffee Drinks',
        category: 'Food and Beverage',
        family: 'food_beverage',
        own: /food|beverage|grocery|cafe|restaurant/i,
        disallowed: /fashion|software|automotive|clinic|pet grooming|janitorial/i,
      },
      {
        product: 'Educational Puzzle Toys',
        category: 'Toys',
        family: 'toys',
        own: /toy|children|education|gift/i,
        disallowed: /janitorial|automotive|clinic|laundromat|farm|beauty/i,
      },
      {
        product: 'Office Chairs',
        category: 'Furniture',
        family: 'furniture',
        own: /furniture|office|hospitality|chair/i,
        disallowed: /janitorial|cybersecurity|clinic|pet grooming|farm|laundry/i,
      },
      {
        product: 'Dog Grooming Brushes',
        category: 'Pet Supplies',
        family: 'pets',
        own: /pet|dog|grooming|animal|kennel/i,
        disallowed: /laundry|laundromat|janitorial|cleaning|software|foodservice/i,
      },
      {
        product: 'Greenhouse Irrigation Hose',
        category: 'Farming',
        family: 'farming',
        own: /farm|agricultural|greenhouse|livestock|garden/i,
        disallowed: /laundry|laundromat|janitorial|software|fashion|clinic|beauty/i,
      },
      {
        product: 'Contractor Hand Tool Kits',
        category: 'Industrial Tools',
        family: 'industrial',
        own: /industrial|tool|hardware|contractor|mro/i,
        disallowed: /healthcare|restaurant|fashion|school|grocery/i,
      },
    ];

    for (const row of examples) {
      expect(ai.detectProductFamily(`${row.product} ${row.category}`)).toBe(
        row.family,
      );
      const text = ai
        .fallbackBuyerPersonas(row.product, row.category, 'GWSConnect24')
        .map((persona) => `${persona.businessType} ${persona.reasoning}`)
        .join(' ');

      expect(text).toMatch(row.own);
      expect(text).not.toMatch(row.disallowed);
    }
  });

  it('treats comma-separated categories as separate query options', async () => {
    const ai = service() as unknown as {
      inferCategoryContext(productName: string, productCategory: string): string;
      generateQueriesForPersonasWithPlan(
        productName: string,
        productCategory: string,
        region: string,
        personas: Array<{ id: string; name: string; businessType: string; reasoning: string }>,
      ): Promise<{
        querySets: Array<{
          queries: {
            googleSearch: string[];
            openWeb: string[];
            directories: string[];
          };
        }>;
      }>;
    };

    const productName = 'Button Down Dress Shirts';
    const categories = 'Professional Clothing, Electronics, Kitchen Appliances';

    expect(ai.inferCategoryContext(productName, categories)).toBe(
      'button down dress shirts professional clothing',
    );

    const plan = await ai.generateQueriesForPersonasWithPlan(
      productName,
      categories,
      'Ontario, Canada',
      [
        {
          id: 'persona_001',
          name: 'Apparel Wholesale Distributor',
          businessType: 'apparel wholesale distributors',
          reasoning:
            'Apparel wholesale distributors buy Button Down Dress Shirts for resale with MOQ, margin, and replenishment requirements.',
        },
      ],
    );
    const text = plan.querySets
      .flatMap((row) => [
        ...row.queries.googleSearch,
        ...row.queries.openWeb,
        ...row.queries.directories,
      ])
      .join(' ');

    expect(text).toMatch(/button down dress shirts/i);
    expect(text).toMatch(/professional clothing|apparel/i);
    expect(text).not.toMatch(/professional clothing electronics/i);
    expect(text).not.toMatch(/electronics kitchen appliances/i);
    expect(text).not.toMatch(/kitchen appliances electronics/i);
  });
});
