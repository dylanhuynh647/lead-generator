import {
  IsEnum,
  IsString,
  MinLength,
  IsOptional,
  Max,
  Min,
  IsInt,
} from 'class-validator';
import { LeadSourceType } from '../../entities/enums';

export class GenerateLeadsDto {
  @IsString()
  @MinLength(1)
  productName: string;

  @IsOptional()
  @IsEnum(LeadSourceType)
  sourceType?: LeadSourceType;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(8)
  maxQueries?: number;

  @IsOptional()
  @IsString()
  @MinLength(2)
  targetRegion?: string;
}
