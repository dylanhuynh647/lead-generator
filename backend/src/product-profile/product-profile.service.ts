import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Persona } from '../entities/persona.entity';
import { ProductProfile } from '../entities/product-profile.entity';
import { Query } from '../entities/query.entity';
import { QuerySet } from '../entities/query-set.entity';
import {
  LeadSourceType,
  PersonaSource,
  QuerySetStatus,
  QuerySourceOrigin,
  QuerySourceType,
} from '../entities/enums';
import {
  BuyerPersona,
  QueryGenerationMode,
  AiService,
  WholesaleQueryPlanMetadata,
} from '../ai/ai.service';
import { ScrapeJobsService } from '../scrape-jobs/scrape-jobs.service';
import { CreateProductProfileDto } from './dto/create-product-profile.dto';
import { GenerateLeadsDto } from './dto/generate-leads.dto';
import { GenerateQuerySetFromPersonasDto } from './dto/generate-query-set-from-personas.dto';
import { GenerateQuerySetDto } from './dto/generate-query-set.dto';
import { RegenerateQuerySetDto } from './dto/regenerate-query-set.dto';
import { UpdateQuerySetDto } from './dto/update-query-set.dto';

@Injectable()
export class ProductProfileService {
  constructor(
    @InjectRepository(ProductProfile)
    private readonly repo: Repository<ProductProfile>,
    @InjectRepository(QuerySet)
    private readonly querySets: Repository<QuerySet>,
    @InjectRepository(Persona)
    private readonly personas: Repository<Persona>,
    @InjectRepository(Query)
    private readonly queries: Repository<Query>,
    private readonly ai: AiService,
    private readonly scrapeJobs: ScrapeJobsService,
    private readonly config: ConfigService,
  ) {}

  private targetCompaniesPerProduct(): number {
    const raw = Number(
      this.config.get('SCRAPER_TARGET_COMPANIES_PER_PRODUCT') ?? 24,
    );
    if (!Number.isFinite(raw)) return 24;
    return Math.max(1, Math.min(500, Math.trunc(raw)));
  }

  private estimatedCompaniesPerQuery(): number {
    const raw = Number(this.config.get('SCRAPER_EST_COMPANIES_PER_QUERY') ?? 6);
    if (!Number.isFinite(raw)) return 6;
    return Math.max(1, Math.min(100, Math.trunc(raw)));
  }

  private maxQueriesPerPersonaForRun(): number {
    const raw = Number(this.config.get('SCRAPER_MAX_QUERIES_PER_PERSONA') ?? 2);
    if (!Number.isFinite(raw)) return 2;
    return Math.max(1, Math.min(20, Math.trunc(raw)));
  }

  private selectRunnableQueriesForProduct(
    personas: Persona[],
    queries: Query[],
  ): { selected: Query[]; budgetedMaxQueries: number } {
    const enabledPersonaIds = new Set(
      personas
        .filter((persona) => persona.enabled)
        .map((persona) => persona.id),
    );
    const runnable = queries.filter(
      (query) =>
        query.enabled &&
        enabledPersonaIds.has(query.personaId) &&
        !query.scrapeJobId,
    );
    if (!runnable.length) {
      return { selected: [], budgetedMaxQueries: 0 };
    }

    const targetCompanies = this.targetCompaniesPerProduct();
    const estPerQuery = this.estimatedCompaniesPerQuery();
    const perPersonaCap = this.maxQueriesPerPersonaForRun();
    const budgetedMaxQueries = Math.max(
      1,
      Math.ceil(targetCompanies / estPerQuery),
    );

    const byPersona = new Map<string, Query[]>();
    for (const query of runnable) {
      const list = byPersona.get(query.personaId) ?? [];
      list.push(query);
      byPersona.set(query.personaId, list);
    }
    for (const list of byPersona.values()) {
      list.sort((a, b) => {
        if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
        return a.createdAt.getTime() - b.createdAt.getTime();
      });
    }

    const personaOrder = personas
      .filter((persona) => persona.enabled)
      .map((persona) => persona.id)
      .filter((id) => byPersona.has(id));

    const selected: Query[] = [];
    const selectedIds = new Set<string>();
    const selectedQueryTexts = new Set<string>();
    let round = 0;
    while (selected.length < budgetedMaxQueries) {
      let progressed = false;
      for (const personaId of personaOrder) {
        const list = byPersona.get(personaId) ?? [];
        if (round >= perPersonaCap || round >= list.length) continue;
        const query = list[round];
        if (!query || selectedIds.has(query.id)) continue;
        const normalizedText = query.text.trim().toLowerCase();
        if (selectedQueryTexts.has(normalizedText)) continue;
        selected.push(query);
        selectedIds.add(query.id);
        selectedQueryTexts.add(normalizedText);
        progressed = true;
        if (selected.length >= budgetedMaxQueries) break;
      }
      if (!progressed) break;
      round += 1;
    }

    if (!selected.length) {
      return {
        selected: runnable.slice(0, budgetedMaxQueries),
        budgetedMaxQueries,
      };
    }

    return { selected, budgetedMaxQueries };
  }

  private mapQuerySourceType(sourceType: QuerySourceType): LeadSourceType {
    switch (sourceType) {
      case QuerySourceType.GOOGLE_SEARCH:
        return LeadSourceType.GOOGLE_SEARCH;
      case QuerySourceType.DIRECTORIES:
        return LeadSourceType.DIRECTORY;
      case QuerySourceType.OPEN_WEB:
      default:
        return LeadSourceType.WEBSITE;
    }
  }

  private normalizePersonaKey(value: string): string {
    return value
      .toLowerCase()
      .replace(/[^a-z0-9\s_]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private async recomputeQuerySetTotals(querySetId: string): Promise<void> {
    const [totalPersonas, totalQueries] = await Promise.all([
      this.personas.count({ where: { querySetId } }),
      this.queries.count({ where: { querySetId } }),
    ]);

    await this.querySets.update(
      { id: querySetId },
      { totalPersonas, totalQueries },
    );
  }

  private async resolveProfileForQuerySet(
    dto: GenerateQuerySetDto,
  ): Promise<ProductProfile> {
    const commercialFields = {
      pricePerUnit: dto.pricePerUnit?.trim() || null,
      sourcedFrom: dto.sourcedFrom?.trim() || null,
      availableQuantity: dto.availableQuantity?.trim() || null,
      minimumOrderQuantity: dto.minimumOrderQuantity?.trim() || null,
    };
    if (dto.productProfileId) {
      const profile = await this.repo.findOne({
        where: { id: dto.productProfileId },
      });
      if (!profile) {
        throw new NotFoundException('Product profile not found');
      }

      profile.productName = dto.productName.trim();
      profile.productCategory = dto.productCategory.trim();
      profile.targetRegions = Array.from(
        new Set([...(profile.targetRegions ?? []), dto.region.trim()]),
      );
      Object.assign(profile, commercialFields);
      return this.repo.save(profile);
    }

    const existing = await this.repo.findOne({
      where: { productName: dto.productName.trim() },
      order: { updatedAt: 'DESC' },
    });

    if (existing) {
      existing.productCategory = dto.productCategory.trim();
      existing.targetRegions = Array.from(
        new Set([...(existing.targetRegions ?? []), dto.region.trim()]),
      );
      Object.assign(existing, commercialFields);
      return this.repo.save(existing);
    }

    const fitKeywords = Array.from(
      new Set([
        dto.productName.trim(),
        dto.productCategory.trim(),
        'bulk procurement',
        'b2b buyer',
      ]),
    );

    return this.repo.save(
      this.repo.create({
        productName: dto.productName.trim(),
        productCategory: dto.productCategory.trim(),
        description: `B2B buyer profile for ${dto.productName.trim()} in ${dto.region.trim()}.`,
        targetIndustries: [],
        targetRegions: [dto.region.trim()],
        targetCompanySize: null,
        fitKeywords,
        ...commercialFields,
      }),
    );
  }

  private resolveGenerationMode(value?: string): QueryGenerationMode {
    return value === 'extended' ? 'extended' : 'standard';
  }

  private async persistGeneratedQuerySet(
    profile: ProductProfile,
    region: string,
    generated: Array<
      BuyerPersona & {
        googleSearch: string[];
        openWeb: string[];
        directories: string[];
      }
    >,
    metadata?: Partial<WholesaleQueryPlanMetadata>,
  ) {
    if (!generated.length) {
      throw new BadRequestException('No personas were generated');
    }

    const querySet = await this.querySets.save(
      this.querySets.create({
        productProfileId: profile.id,
        region,
        status: QuerySetStatus.DRAFT,
        totalPersonas: 0,
        totalQueries: 0,
        approvedAt: null,
        apolloFilters: metadata?.apolloFilters ?? null,
        icpScoringRubric: metadata?.icpScoringRubric ?? null,
        coldEmailTemplate: metadata?.coldEmailTemplate ?? null,
        coldEmailPersona: metadata?.coldEmailPersona ?? null,
      }),
    );

    for (const [personaIndex, persona] of generated.entries()) {
      const savedPersona = await this.personas.save(
        this.personas.create({
          querySetId: querySet.id,
          modelPersonaId: persona.id,
          name: persona.name,
          businessType: persona.businessType,
          reasoning: persona.reasoning,
          enabled: true,
          source: PersonaSource.AI_GENERATED,
          sortOrder: personaIndex,
        }),
      );

      const rows: Query[] = [];
      for (const [queryIndex, text] of persona.googleSearch.entries()) {
        rows.push(
          this.queries.create({
            querySetId: querySet.id,
            personaId: savedPersona.id,
            text,
            sourceType: QuerySourceType.GOOGLE_SEARCH,
            enabled: true,
            source: QuerySourceOrigin.AI_GENERATED,
            scrapeJobId: null,
            sortOrder: queryIndex,
          }),
        );
      }
      for (const [queryIndex, text] of persona.openWeb.entries()) {
        rows.push(
          this.queries.create({
            querySetId: querySet.id,
            personaId: savedPersona.id,
            text,
            sourceType: QuerySourceType.OPEN_WEB,
            enabled: true,
            source: QuerySourceOrigin.AI_GENERATED,
            scrapeJobId: null,
            sortOrder: queryIndex,
          }),
        );
      }
      for (const [queryIndex, text] of persona.directories.entries()) {
        rows.push(
          this.queries.create({
            querySetId: querySet.id,
            personaId: savedPersona.id,
            text,
            sourceType: QuerySourceType.DIRECTORIES,
            enabled: true,
            source: QuerySourceOrigin.AI_GENERATED,
            scrapeJobId: null,
            sortOrder: queryIndex,
          }),
        );
      }

      if (rows.length > 0) {
        await this.queries.save(rows);
      }
    }

    await this.recomputeQuerySetTotals(querySet.id);
    const saved = await this.querySets.findOne({ where: { id: querySet.id } });
    if (!saved)
      throw new NotFoundException('Query set not found after creation');
    return this.toQuerySetResponse(saved);
  }

  private async buildQueryPerformanceMap(): Promise<
    Map<
      string,
      {
        avgLeadsFound: number;
        runCount: number;
        quality: 'low' | 'neutral' | 'high';
      }
    >
  > {
    const recentJobs = (await this.scrapeJobs.findAll()).slice(0, 500);
    const aggregates = new Map<string, { leads: number; runs: number }>();

    for (const job of recentJobs) {
      const key = job.query.trim().toLowerCase();
      if (!key) continue;
      const current = aggregates.get(key) ?? { leads: 0, runs: 0 };
      current.leads += Number(job.leadsFound ?? 0);
      current.runs += 1;
      aggregates.set(key, current);
    }

    const out = new Map<
      string,
      {
        avgLeadsFound: number;
        runCount: number;
        quality: 'low' | 'neutral' | 'high';
      }
    >();
    for (const [key, value] of aggregates.entries()) {
      const avgLeadsFound = value.runs > 0 ? value.leads / value.runs : 0;
      const quality: 'low' | 'neutral' | 'high' =
        avgLeadsFound <= 2 ? 'low' : avgLeadsFound >= 8 ? 'high' : 'neutral';
      out.set(key, {
        avgLeadsFound,
        runCount: value.runs,
        quality,
      });
    }

    return out;
  }

  private async estimateTier2EscalationRate(): Promise<number> {
    const recentJobs = (await this.scrapeJobs.findAll()).slice(0, 300);
    const rates: number[] = [];

    for (const job of recentJobs) {
      const tier2Attempts =
        Number(job.tier2SuccessCount ?? 0) + Number(job.tier2SkipCount ?? 0);
      const totalAttempts = tier2Attempts + Number(job.tier1SuccessCount ?? 0);
      if (totalAttempts <= 0) continue;
      rates.push(tier2Attempts / totalAttempts);
    }

    if (!rates.length) {
      return 0.3;
    }

    const avg = rates.reduce((sum, value) => sum + value, 0) / rates.length;
    return Math.min(0.9, Math.max(0.05, avg));
  }

  private async toQuerySetResponse(querySet: QuerySet) {
    const profile = await this.repo.findOne({
      where: { id: querySet.productProfileId },
    });
    if (!profile) {
      throw new NotFoundException('Product profile not found for query set');
    }

    const [personas, queries, perfMap, tier2EscalationRate] = await Promise.all(
      [
        this.personas.find({
          where: { querySetId: querySet.id },
          order: { sortOrder: 'ASC', createdAt: 'ASC' },
        }),
        this.queries.find({
          where: { querySetId: querySet.id },
          order: { sortOrder: 'ASC', createdAt: 'ASC' },
        }),
        this.buildQueryPerformanceMap(),
        this.estimateTier2EscalationRate(),
      ],
    );

    const grouped = new Map<
      string,
      {
        googleSearch: Array<unknown>;
        openWeb: Array<unknown>;
        directories: Array<unknown>;
      }
    >();

    for (const persona of personas) {
      grouped.set(persona.id, {
        googleSearch: [],
        openWeb: [],
        directories: [],
      });
    }

    for (const query of queries) {
      const bucket = grouped.get(query.personaId);
      if (!bucket) continue;
      const perf = perfMap.get(query.text.trim().toLowerCase()) ?? null;
      const queryPayload = {
        id: query.id,
        text: query.text,
        sourceType: query.sourceType,
        enabled: query.enabled,
        source: query.source,
        scrapeJobId: query.scrapeJobId,
        performance: perf
          ? {
              avgLeadsFound: Number(perf.avgLeadsFound.toFixed(2)),
              runCount: perf.runCount,
              quality: perf.quality,
            }
          : null,
      };

      if (query.sourceType === QuerySourceType.GOOGLE_SEARCH) {
        bucket.googleSearch.push(queryPayload);
      } else if (query.sourceType === QuerySourceType.OPEN_WEB) {
        bucket.openWeb.push(queryPayload);
      } else {
        bucket.directories.push(queryPayload);
      }
    }

    const personaPayload = personas.map((persona) => ({
      id: persona.id,
      modelPersonaId: persona.modelPersonaId,
      name: persona.name,
      businessType: persona.businessType,
      reasoning: persona.reasoning,
      enabled: persona.enabled,
      source: persona.source,
      queries: grouped.get(persona.id) ?? {
        googleSearch: [],
        openWeb: [],
        directories: [],
      },
    }));

    const enabledPersonaIds = new Set(
      personas
        .filter((persona) => persona.enabled)
        .map((persona) => persona.id),
    );
    const enabledQueries = queries.filter(
      (query) => query.enabled && enabledPersonaIds.has(query.personaId),
    );
    const projected = this.selectRunnableQueriesForProduct(personas, queries);
    const estCompanies = Math.min(
      this.targetCompaniesPerProduct(),
      projected.selected.length * this.estimatedCompaniesPerQuery(),
    );
    const estTier2Calls = Math.round(estCompanies * tier2EscalationRate);
    const estOpenRouterTokens =
      projected.selected.length * 400 + estTier2Calls * 100;

    return {
      id: querySet.id,
      productProfileId: profile.id,
      product: profile.productName,
      category: profile.productCategory,
      pricePerUnit: profile.pricePerUnit,
      sourcedFrom: profile.sourcedFrom,
      availableQuantity: profile.availableQuantity,
      minimumOrderQuantity: profile.minimumOrderQuantity,
      region: querySet.region,
      status: querySet.status,
      createdAt: querySet.createdAt,
      approvedAt: querySet.approvedAt,
      totalPersonas: querySet.totalPersonas,
      totalQueries: querySet.totalQueries,
      apollo_filters: querySet.apolloFilters,
      icp_scoring_rubric: querySet.icpScoringRubric ?? [],
      cold_email_template: querySet.coldEmailTemplate,
      cold_email_persona: querySet.coldEmailPersona,
      personas: personaPayload,
      summary: {
        enabledPersonas: enabledPersonaIds.size,
        enabledQueries: enabledQueries.length,
        projectedQueriesToRun: projected.selected.length,
        targetCompaniesPerProduct: this.targetCompaniesPerProduct(),
        totalQueries: queries.length,
        estimatedCompanies: estCompanies,
        estimatedTier2Calls: estTier2Calls,
        estimatedOpenRouterTokens: estOpenRouterTokens,
        historicalTier2EscalationRate: Number(tier2EscalationRate.toFixed(3)),
      },
    };
  }

  findLatest(): Promise<ProductProfile | null> {
    return this.repo.findOne({ order: { updatedAt: 'DESC' } });
  }

  async create(dto: CreateProductProfileDto): Promise<ProductProfile> {
    const row = this.repo.create({
      productName: dto.productName,
      productCategory: dto.productCategory?.trim() || null,
      description: dto.description,
      targetIndustries: dto.targetIndustries,
      targetRegions: dto.targetRegions,
      targetCompanySize: dto.targetCompanySize ?? null,
      fitKeywords: dto.fitKeywords,
    });
    return this.repo.save(row);
  }

  async update(
    id: string,
    dto: CreateProductProfileDto,
  ): Promise<ProductProfile> {
    const row = await this.repo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Product profile not found');
    Object.assign(row, {
      productName: dto.productName,
      productCategory: dto.productCategory?.trim() || null,
      description: dto.description,
      targetIndustries: dto.targetIndustries,
      targetRegions: dto.targetRegions,
      targetCompanySize: dto.targetCompanySize ?? null,
      fitKeywords: dto.fitKeywords,
    });
    return this.repo.save(row);
  }

  async generateQuerySet(dto: GenerateQuerySetDto) {
    const region = dto.region.trim();
    const mode = this.resolveGenerationMode(dto.generationMode);
    const supplierCompanyName = dto.supplierCompanyName?.trim() || undefined;
    const profile = await this.resolveProfileForQuerySet(dto);

    const personas = await this.ai.reasonBuyerPersonas(
      profile.productName,
      profile.productCategory ?? dto.productCategory,
      region,
      supplierCompanyName,
    );
    const plan = await this.ai.generateQueriesForPersonasWithPlan(
      profile.productName,
      profile.productCategory ?? dto.productCategory,
      region,
      personas,
      mode,
      supplierCompanyName,
    );
    const byId = new Map(
      plan.querySets.map((row) => [row.id, row.queries] as const),
    );
    const generated = personas.map((persona) => {
      const queries = byId.get(persona.id) ?? {
        googleSearch: [],
        openWeb: [],
        directories: [],
      };
      return {
        ...persona,
        googleSearch: queries.googleSearch,
        openWeb: queries.openWeb,
        directories: queries.directories,
      };
    });

    return this.persistGeneratedQuerySet(profile, region, generated, plan);
  }

  async reasonQuerySetPersonas(dto: GenerateQuerySetDto) {
    const region = dto.region.trim();
    const supplierCompanyName = dto.supplierCompanyName?.trim() || undefined;
    const personas = await this.ai.reasonBuyerPersonas(
      dto.productName.trim(),
      dto.productCategory.trim(),
      region,
      supplierCompanyName,
    );

    return {
      productName: dto.productName.trim(),
      productCategory: dto.productCategory.trim(),
      region,
      supplierCompanyName: supplierCompanyName ?? null,
      generationMode: this.resolveGenerationMode(dto.generationMode),
      personas,
    };
  }

  async generateQuerySetFromPersonas(dto: GenerateQuerySetFromPersonasDto) {
    const region = dto.region.trim();
    const mode = this.resolveGenerationMode(dto.generationMode);
    const supplierCompanyName = dto.supplierCompanyName?.trim() || undefined;
    const profile = await this.resolveProfileForQuerySet(dto);

    const personas = dto.personas.map((row, index) => ({
      id: row.id?.trim() || `persona_${String(index + 1).padStart(3, '0')}`,
      name: row.name.trim(),
      businessType: row.businessType.trim(),
      reasoning: row.reasoning.trim(),
    }));

    const plan = await this.ai.generateQueriesForPersonasWithPlan(
      profile.productName,
      profile.productCategory ?? dto.productCategory,
      region,
      personas,
      mode,
      supplierCompanyName,
    );
    const byId = new Map(
      plan.querySets.map((row) => [row.id, row.queries] as const),
    );
    const generated = personas.map((persona) => {
      const queries = byId.get(persona.id) ?? {
        googleSearch: [],
        openWeb: [],
        directories: [],
      };
      return {
        ...persona,
        googleSearch: queries.googleSearch,
        openWeb: queries.openWeb,
        directories: queries.directories,
      };
    });

    return this.persistGeneratedQuerySet(profile, region, generated, plan);
  }

  async getQuerySet(id: string) {
    const querySet = await this.querySets.findOne({ where: { id } });
    if (!querySet) {
      throw new NotFoundException('Query set not found');
    }
    return this.toQuerySetResponse(querySet);
  }

  async updateQuerySet(id: string, dto: UpdateQuerySetDto) {
    const querySet = await this.querySets.findOne({ where: { id } });
    if (!querySet) {
      throw new NotFoundException('Query set not found');
    }

    const [existingPersonas, existingQueries] = await Promise.all([
      this.personas.find({ where: { querySetId: id } }),
      this.queries.find({ where: { querySetId: id } }),
    ]);

    const personaById = new Map(
      existingPersonas.map((row) => [row.id, row] as const),
    );
    const queryById = new Map(
      existingQueries.map((row) => [row.id, row] as const),
    );

    const keptPersonaIds = new Set<string>();
    const keptQueryIds = new Set<string>();

    for (const [personaIndex, personaPayload] of dto.personas.entries()) {
      const existing = personaPayload.id
        ? personaById.get(personaPayload.id)
        : null;
      const persona = existing
        ? existing
        : this.personas.create({
            querySetId: id,
            modelPersonaId:
              personaPayload.modelPersonaId?.trim() ||
              `persona_user_${personaIndex + 1}`,
            source: personaPayload.source ?? PersonaSource.USER_DEFINED,
          });

      persona.name = personaPayload.name.trim();
      persona.businessType = personaPayload.businessType.trim();
      persona.reasoning = personaPayload.reasoning.trim();
      persona.enabled = personaPayload.enabled;
      persona.sortOrder = personaIndex;
      if (personaPayload.source && !existing) {
        persona.source = personaPayload.source;
      }

      const savedPersona = await this.personas.save(persona);
      keptPersonaIds.add(savedPersona.id);

      for (const [
        queryIndex,
        queryPayload,
      ] of personaPayload.queries.entries()) {
        const text = queryPayload.text.trim();
        if (!text) continue;

        const previous = queryPayload.id
          ? queryById.get(queryPayload.id)
          : null;
        const query = previous
          ? previous
          : this.queries.create({
              querySetId: id,
              personaId: savedPersona.id,
              scrapeJobId: null,
              source: QuerySourceOrigin.USER_DEFINED,
            });

        query.personaId = savedPersona.id;
        query.text = text;
        query.sourceType = queryPayload.sourceType;
        query.enabled = queryPayload.enabled ?? true;
        query.sortOrder = queryIndex;

        if (queryPayload.source) {
          query.source = queryPayload.source;
        } else if (
          previous &&
          previous.text.trim().toLowerCase() !== text.toLowerCase()
        ) {
          query.source = QuerySourceOrigin.USER_EDITED;
        }

        const savedQuery = await this.queries.save(query);
        keptQueryIds.add(savedQuery.id);
      }
    }

    const queryIdsToDelete = existingQueries
      .filter((query) => !keptQueryIds.has(query.id))
      .map((query) => query.id);
    if (queryIdsToDelete.length > 0) {
      await this.queries.delete({ id: In(queryIdsToDelete) });
    }

    const personaIdsToDelete = existingPersonas
      .filter((persona) => !keptPersonaIds.has(persona.id))
      .map((persona) => persona.id);
    if (personaIdsToDelete.length > 0) {
      await this.queries.delete({ personaId: In(personaIdsToDelete) });
      await this.personas.delete({ id: In(personaIdsToDelete) });
    }

    await this.recomputeQuerySetTotals(id);
    const saved = await this.querySets.findOne({ where: { id } });
    if (!saved) {
      throw new NotFoundException('Query set not found after update');
    }
    return this.toQuerySetResponse(saved);
  }

  async regenerateQuerySet(id: string, dto: RegenerateQuerySetDto = {}) {
    const querySet = await this.querySets.findOne({ where: { id } });
    if (!querySet) {
      throw new NotFoundException('Query set not found');
    }

    const profile = await this.repo.findOne({
      where: { id: querySet.productProfileId },
    });
    if (!profile) {
      throw new NotFoundException('Product profile not found for query set');
    }

    const preserveManual = dto.preserveManualAdditions !== false;
    const [existingPersonas, existingQueries] = await Promise.all([
      this.personas.find({
        where: { querySetId: id },
        order: { sortOrder: 'ASC' },
      }),
      this.queries.find({
        where: { querySetId: id },
        order: { sortOrder: 'ASC' },
      }),
    ]);

    const manualPersonas = preserveManual
      ? existingPersonas.filter(
          (persona) => persona.source === PersonaSource.USER_DEFINED,
        )
      : [];
    const manualQueries = preserveManual
      ? existingQueries.filter(
          (query) => query.source !== QuerySourceOrigin.AI_GENERATED,
        )
      : [];

    const manualPersonaQueries = new Map<string, Query[]>();
    for (const query of manualQueries) {
      const list = manualPersonaQueries.get(query.personaId) ?? [];
      list.push(query);
      manualPersonaQueries.set(query.personaId, list);
    }

    await this.queries.delete({ querySetId: id });
    await this.personas.delete({ querySetId: id });

    const generated = await this.ai.generatePersonasAndQueries(
      profile.productName,
      profile.productCategory ?? profile.productName,
      querySet.region,
    );
    const regeneratedPlan = await this.ai.generateQueriesForPersonasWithPlan(
      profile.productName,
      profile.productCategory ?? profile.productName,
      querySet.region,
      generated.map((persona) => ({
        id: persona.id,
        name: persona.name,
        businessType: persona.businessType,
        reasoning: persona.reasoning,
      })),
    );

    const personaMapByKey = new Map<string, Persona>();
    for (const [personaIndex, persona] of generated.entries()) {
      const savedPersona = await this.personas.save(
        this.personas.create({
          querySetId: id,
          modelPersonaId: persona.id,
          name: persona.name,
          businessType: persona.businessType,
          reasoning: persona.reasoning,
          enabled: true,
          source: PersonaSource.AI_GENERATED,
          sortOrder: personaIndex,
        }),
      );
      personaMapByKey.set(
        this.normalizePersonaKey(savedPersona.modelPersonaId),
        savedPersona,
      );
      personaMapByKey.set(
        this.normalizePersonaKey(savedPersona.name),
        savedPersona,
      );

      const seedQueries: Query[] = [
        ...persona.googleSearch.map((text, index) =>
          this.queries.create({
            querySetId: id,
            personaId: savedPersona.id,
            text,
            sourceType: QuerySourceType.GOOGLE_SEARCH,
            enabled: true,
            source: QuerySourceOrigin.AI_GENERATED,
            scrapeJobId: null,
            sortOrder: index,
          }),
        ),
        ...persona.openWeb.map((text, index) =>
          this.queries.create({
            querySetId: id,
            personaId: savedPersona.id,
            text,
            sourceType: QuerySourceType.OPEN_WEB,
            enabled: true,
            source: QuerySourceOrigin.AI_GENERATED,
            scrapeJobId: null,
            sortOrder: index,
          }),
        ),
        ...persona.directories.map((text, index) =>
          this.queries.create({
            querySetId: id,
            personaId: savedPersona.id,
            text,
            sourceType: QuerySourceType.DIRECTORIES,
            enabled: true,
            source: QuerySourceOrigin.AI_GENERATED,
            scrapeJobId: null,
            sortOrder: index,
          }),
        ),
      ];

      if (seedQueries.length > 0) {
        await this.queries.save(seedQueries);
      }
    }

    if (preserveManual) {
      for (const [index, persona] of manualPersonas.entries()) {
        const savedPersona = await this.personas.save(
          this.personas.create({
            querySetId: id,
            modelPersonaId: persona.modelPersonaId,
            name: persona.name,
            businessType: persona.businessType,
            reasoning: persona.reasoning,
            enabled: persona.enabled,
            source: PersonaSource.USER_DEFINED,
            sortOrder: generated.length + index,
          }),
        );

        for (const manualQuery of manualPersonaQueries.get(persona.id) ?? []) {
          await this.queries.save(
            this.queries.create({
              querySetId: id,
              personaId: savedPersona.id,
              text: manualQuery.text,
              sourceType: manualQuery.sourceType,
              enabled: manualQuery.enabled,
              source: manualQuery.source,
              scrapeJobId: manualQuery.scrapeJobId,
              sortOrder: manualQuery.sortOrder,
            }),
          );
        }
      }

      for (const persona of existingPersonas.filter(
        (row) => row.source !== PersonaSource.USER_DEFINED,
      )) {
        const preserved = (manualPersonaQueries.get(persona.id) ?? []).filter(
          (query) => query.source !== QuerySourceOrigin.AI_GENERATED,
        );
        if (!preserved.length) continue;

        const targetPersona =
          personaMapByKey.get(
            this.normalizePersonaKey(persona.modelPersonaId),
          ) ?? personaMapByKey.get(this.normalizePersonaKey(persona.name));

        if (!targetPersona) continue;

        for (const query of preserved) {
          await this.queries.save(
            this.queries.create({
              querySetId: id,
              personaId: targetPersona.id,
              text: query.text,
              sourceType: query.sourceType,
              enabled: query.enabled,
              source: query.source,
              scrapeJobId: null,
              sortOrder: query.sortOrder,
            }),
          );
        }
      }
    }

    querySet.status = QuerySetStatus.DRAFT;
    querySet.approvedAt = null;
    querySet.apolloFilters = regeneratedPlan.apolloFilters;
    querySet.icpScoringRubric = regeneratedPlan.icpScoringRubric;
    querySet.coldEmailTemplate = regeneratedPlan.coldEmailTemplate;
    querySet.coldEmailPersona = regeneratedPlan.coldEmailPersona;
    await this.querySets.save(querySet);

    await this.recomputeQuerySetTotals(id);
    const saved = await this.querySets.findOne({ where: { id } });
    if (!saved) {
      throw new NotFoundException('Query set not found after regeneration');
    }
    return this.toQuerySetResponse(saved);
  }

  async startScrapingFromQuerySet(id: string) {
    const querySet = await this.querySets.findOne({ where: { id } });
    if (!querySet) {
      throw new NotFoundException('Query set not found');
    }

    const [personas, queries] = await Promise.all([
      this.personas.find({ where: { querySetId: id } }),
      this.queries.find({
        where: { querySetId: id },
        order: { sortOrder: 'ASC' },
      }),
    ]);

    const selection = this.selectRunnableQueriesForProduct(personas, queries);
    const runnableQueries = selection.selected;

    if (!runnableQueries.length) {
      throw new BadRequestException(
        'No enabled queries are available to start scraping',
      );
    }

    const jobs = [];
    const failures: Array<{ queryId: string; query: string; reason: string }> =
      [];
    for (const query of runnableQueries) {
      try {
        const job = await this.scrapeJobs.create({
          sourceType: this.mapQuerySourceType(query.sourceType),
          query: query.text,
          queryId: query.id,
          querySetId: id,
        });
        query.scrapeJobId = job.id;
        await this.queries.save(query);
        jobs.push(job);
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        failures.push({ queryId: query.id, query: query.text, reason });
      }
    }

    if (!jobs.length) {
      throw new BadRequestException(
        failures[0]?.reason ||
          'No enabled queries could be queued due to source restrictions.',
      );
    }

    querySet.status = QuerySetStatus.APPROVED;
    querySet.approvedAt = new Date();
    await this.querySets.save(querySet);

    const saved = await this.querySets.findOne({ where: { id } });
    if (!saved) {
      throw new NotFoundException('Query set not found after start scraping');
    }

    return {
      querySet: await this.toQuerySetResponse(saved),
      jobs,
      failures,
      runPlan: {
        targetCompaniesPerProduct: this.targetCompaniesPerProduct(),
        estimatedCompaniesPerQuery: this.estimatedCompaniesPerQuery(),
        maxQueriesPerPersona: this.maxQueriesPerPersonaForRun(),
        plannedQueries: runnableQueries.length,
        budgetedMaxQueries: selection.budgetedMaxQueries,
      },
    };
  }

  async generateAndSearch(dto: GenerateLeadsDto) {
    const sourceType = dto.sourceType ?? LeadSourceType.GOOGLE_SEARCH;
    const maxQueries = dto.maxQueries ?? 4;
    const targetRegion = dto.targetRegion?.trim() || 'Ontario, Canada';
    const targeting = await this.ai.suggestTargeting(
      dto.productName,
      maxQueries,
      targetRegion,
    );

    const profile = await this.create({
      productName: dto.productName.trim(),
      productCategory: undefined,
      description: targeting.description,
      targetIndustries: targeting.industries,
      targetRegions: [targetRegion],
      fitKeywords: Array.from(
        new Set([
          ...targeting.categories,
          ...targeting.keywords,
          'wholesale',
          'b2b procurement',
          'bulk purchasing',
          'distributor',
          'reseller',
        ]),
      ),
    });

    const uniqueQueries = Array.from(
      new Set(
        [
          ...targeting.queries,
          `${dto.productName} wholesale buyers ${targetRegion}`,
          `${dto.productName} distributors ${targetRegion}`,
          `${dto.productName} procurement teams ${targetRegion}`,
          `${targeting.categories[0] ?? dto.productName} resellers ${targetRegion}`,
          `${targeting.industries[0] ?? dto.productName} purchasing managers ${targetRegion}`,
          `${targeting.keywords[0] ?? dto.productName} bulk buyers ${targetRegion}`,
        ]
          .map((q) => q.trim())
          .filter((q) => q.length > 0),
      ),
    ).slice(0, maxQueries);

    const jobs = [];
    for (const query of uniqueQueries) {
      const job = await this.scrapeJobs.create({ sourceType, query });
      jobs.push(job);
    }

    return {
      profile,
      targeting,
      sourceType,
      jobs,
    };
  }
}
