import { Transform } from 'class-transformer';
import {
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import { sanitizeShortText } from '../../common/sanitize-input';

export type QueryGenerationModeDto = 'standard' | 'extended';

export class GenerateQuerySetDto {
  @Transform(({ value }) => sanitizeShortText(value, 120))
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  productName: string;

  @Transform(({ value }) => sanitizeShortText(value, 120))
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  productCategory: string;

  @Transform(({ value }) => sanitizeShortText(value, 120))
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  region: string;

  @IsOptional()
  @Transform(({ value }) => sanitizeShortText(value, 120))
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  supplierCompanyName?: string;

  @IsOptional()
  @IsUUID()
  productProfileId?: string;

  @IsOptional()
  @IsIn(['standard', 'extended'])
  generationMode?: QueryGenerationModeDto;
}
