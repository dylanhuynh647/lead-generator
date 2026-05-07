import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  sanitizeLongText,
  sanitizeShortText,
} from '../../common/sanitize-input';

class PersonaSeedDto {
  @Transform(({ value }) => sanitizeShortText(value, 120))
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  id: string;

  @Transform(({ value }) => sanitizeShortText(value, 120))
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name: string;

  @Transform(({ value }) => sanitizeShortText(value, 120))
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  businessType: string;

  @Transform(({ value }) => sanitizeLongText(value, 2000))
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  reasoning: string;
}

export class GenerateQuerySetFromPersonasDto {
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
  generationMode?: 'standard' | 'extended';

  @IsOptional()
  @Transform(({ value }) => sanitizeShortText(value, 80))
  @IsString()
  @MaxLength(80)
  pricePerUnit?: string;

  @IsOptional()
  @Transform(({ value }) => sanitizeShortText(value, 120))
  @IsString()
  @MaxLength(120)
  sourcedFrom?: string;

  @IsOptional()
  @Transform(({ value }) => sanitizeShortText(value, 80))
  @IsString()
  @MaxLength(80)
  availableQuantity?: string;

  @IsOptional()
  @Transform(({ value }) => sanitizeShortText(value, 80))
  @IsString()
  @MaxLength(80)
  minimumOrderQuantity?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PersonaSeedDto)
  personas: PersonaSeedDto[];
}
