import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import {
  PersonaSource,
  QuerySourceOrigin,
  QuerySourceType,
} from '../../entities/enums';
import {
  sanitizeLongText,
  sanitizeShortText,
} from '../../common/sanitize-input';

export class UpdateQueryDto {
  @IsOptional()
  @IsUUID()
  id?: string;

  @Transform(({ value }) => sanitizeShortText(value, 255))
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  text: string;

  @IsEnum(QuerySourceType)
  sourceType: QuerySourceType;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsEnum(QuerySourceOrigin)
  source?: QuerySourceOrigin;
}

export class UpdatePersonaDto {
  @IsOptional()
  @IsUUID()
  id?: string;

  @IsOptional()
  @Transform(({ value }) => sanitizeShortText(value, 120))
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  modelPersonaId?: string;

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

  @IsBoolean()
  enabled: boolean;

  @IsOptional()
  @IsEnum(PersonaSource)
  source?: PersonaSource;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UpdateQueryDto)
  queries: UpdateQueryDto[];
}

export class UpdateQuerySetDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UpdatePersonaDto)
  personas: UpdatePersonaDto[];
}
