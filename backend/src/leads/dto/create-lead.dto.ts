import {
  IsArray,
  IsEmail,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Max,
  Min,
  MinLength,
} from 'class-validator';
import { Jurisdiction, LeadSourceType } from '../../entities/enums';

export class CreateLeadDto {
  @IsString()
  @MinLength(1)
  companyName: string;

  @IsOptional()
  @IsString()
  productName?: string;

  @IsOptional()
  @IsString()
  domain?: string;

  @IsOptional()
  @IsString()
  industry?: string;

  @IsOptional()
  @IsString()
  location?: string;

  @IsUrl({ require_tld: false })
  sourceUrl: string;

  @IsEnum(LeadSourceType)
  sourceType: LeadSourceType;

  @IsArray()
  @IsEmail({}, { each: true })
  @IsString({ each: true })
  emails: string[];

  @IsOptional()
  @IsUrl({ require_tld: false })
  consentBasisUrl?: string;

  @IsOptional()
  @IsUrl({ require_tld: false })
  contactUrl?: string;

  /** Raw scraped blurb; overwritten after AI enrichment. */
  @IsOptional()
  @IsString()
  initialSummary?: string;

  @IsOptional()
  @IsEnum(Jurisdiction)
  jurisdiction?: Jurisdiction;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  score?: number;

  @IsOptional()
  @IsString()
  summary?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  poorFitSignals?: string[];
}
