import { IsIn, IsOptional, IsString, IsUUID, MinLength } from 'class-validator';

export type QueryGenerationModeDto = 'standard' | 'extended';

export class GenerateQuerySetDto {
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
  generationMode?: QueryGenerationModeDto;
}
