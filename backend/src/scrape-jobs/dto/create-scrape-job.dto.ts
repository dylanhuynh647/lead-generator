import {
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MinLength,
} from 'class-validator';
import { LeadSourceType } from '../../entities/enums';

export class CreateScrapeJobDto {
  @IsEnum(LeadSourceType)
  sourceType: LeadSourceType;

  @IsString()
  @MinLength(1)
  query: string;

  @IsOptional()
  @IsUUID()
  queryId?: string;

  @IsOptional()
  @IsUUID()
  querySetId?: string;
}
