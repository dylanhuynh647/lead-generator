import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { PersonaSource, QuerySourceOrigin, QuerySourceType } from '../../entities/enums';

export class UpdateQueryDto {
  @IsOptional()
  @IsUUID()
  id?: string;

  @IsString()
  @MinLength(1)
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
  @IsString()
  @MinLength(1)
  modelPersonaId?: string;

  @IsString()
  @MinLength(1)
  name: string;

  @IsString()
  @MinLength(1)
  businessType: string;

  @IsString()
  @MinLength(1)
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
