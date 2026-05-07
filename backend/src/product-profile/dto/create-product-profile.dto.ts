import {
  IsArray,
  IsEnum,
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';
import { TargetCompanySize } from '../../entities/enums';

export class CreateProductProfileDto {
  @IsString()
  @MinLength(1)
  productName: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  productCategory?: string;

  @IsString()
  @MinLength(1)
  description: string;

  @IsArray()
  @IsString({ each: true })
  targetIndustries: string[];

  @IsArray()
  @IsString({ each: true })
  targetRegions: string[];

  @IsOptional()
  @IsEnum(TargetCompanySize)
  targetCompanySize?: TargetCompanySize;

  @IsArray()
  @IsString({ each: true })
  fitKeywords: string[];
}
