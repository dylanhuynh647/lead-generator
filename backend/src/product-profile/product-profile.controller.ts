import { Body, Controller, Get, Post, Put, Param } from '@nestjs/common';
import { ProductProfileService } from './product-profile.service';
import { CreateProductProfileDto } from './dto/create-product-profile.dto';
import { GenerateLeadsDto } from './dto/generate-leads.dto';
import { GenerateQuerySetFromPersonasDto } from './dto/generate-query-set-from-personas.dto';
import { GenerateQuerySetDto } from './dto/generate-query-set.dto';
import { RegenerateQuerySetDto } from './dto/regenerate-query-set.dto';
import { UpdateQuerySetDto } from './dto/update-query-set.dto';

@Controller('product-profile')
export class ProductProfileController {
  constructor(private readonly service: ProductProfileService) {}

  @Get()
  list() {
    return this.service.findLatest();
  }

  @Post()
  create(@Body() dto: CreateProductProfileDto) {
    return this.service.create(dto);
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() dto: CreateProductProfileDto) {
    return this.service.update(id, dto);
  }

  @Post('generate-and-search')
  generateAndSearch(@Body() dto: GenerateLeadsDto) {
    return this.service.generateAndSearch(dto);
  }

  @Post('query-sets/generate')
  generateQuerySet(@Body() dto: GenerateQuerySetDto) {
    return this.service.generateQuerySet(dto);
  }

  @Post('query-sets/reason-personas')
  reasonPersonas(@Body() dto: GenerateQuerySetDto) {
    return this.service.reasonQuerySetPersonas(dto);
  }

  @Post('query-sets/generate-from-personas')
  generateFromPersonas(@Body() dto: GenerateQuerySetFromPersonasDto) {
    return this.service.generateQuerySetFromPersonas(dto);
  }

  @Get('query-sets/:id')
  getQuerySet(@Param('id') id: string) {
    return this.service.getQuerySet(id);
  }

  @Put('query-sets/:id')
  updateQuerySet(@Param('id') id: string, @Body() dto: UpdateQuerySetDto) {
    return this.service.updateQuerySet(id, dto);
  }

  @Post('query-sets/:id/regenerate')
  regenerateQuerySet(
    @Param('id') id: string,
    @Body() dto: RegenerateQuerySetDto,
  ) {
    return this.service.regenerateQuerySet(id, dto);
  }

  @Post('query-sets/:id/start-scraping')
  startScraping(@Param('id') id: string) {
    return this.service.startScrapingFromQuerySet(id);
  }
}
