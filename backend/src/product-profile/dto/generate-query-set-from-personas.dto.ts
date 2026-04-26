import { Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MinLength,
  ValidateNested,
} from 'class-validator';

class PersonaSeedDto {
  @IsString()
  @MinLength(1)
  id: string;

  @IsString()
  @MinLength(1)
  name: string;

  @IsString()
  @MinLength(1)
  businessType: string;

  @IsString()
  @MinLength(1)
  reasoning: string;
}

export class GenerateQuerySetFromPersonasDto {
  @IsString()
  @MinLength(1)
  productName: string;

  @IsString()
  @MinLength(1)
  productCategory: string;

  @IsString()
  @MinLength(2)
  region: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  supplierCompanyName?: string;

  @IsOptional()
  @IsUUID()
  productProfileId?: string;

  @IsOptional()
  @IsIn(['standard', 'extended'])
  generationMode?: 'standard' | 'extended';

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PersonaSeedDto)
  personas: PersonaSeedDto[];
}
