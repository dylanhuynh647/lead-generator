import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

class IcpWeightsDto {
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(1)
  product_alignment: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(1)
  size: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(1)
  vertical: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(1)
  wholesale_posture: number;
}

export class UpsertIcpConfigDto {
  @IsString()
  @Matches(/^\d+\.\d+\.\d+$/)
  version: string;

  @IsString()
  @MinLength(1)
  product_name: string;

  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(200)
  target_categories: string[];

  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(300)
  use_case_keywords: string[];

  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(200)
  target_verticals: string[];

  @Type(() => Number)
  @IsNumber()
  @Min(1)
  headcount_min: number;

  @Type(() => Number)
  @IsNumber()
  @Min(1)
  headcount_max: number;

  @Type(() => Number)
  @IsNumber()
  @Min(1)
  headcount_ideal_min: number;

  @Type(() => Number)
  @IsNumber()
  @Min(1)
  headcount_ideal_max: number;

  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(200)
  competitor_tools: string[];

  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(200)
  compatible_tools: string[];

  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(300)
  wholesale_indicators: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(300)
  excluded_domains?: string[];

  @IsObject()
  @ValidateNested()
  @Type(() => IcpWeightsDto)
  weights: IcpWeightsDto;
}
