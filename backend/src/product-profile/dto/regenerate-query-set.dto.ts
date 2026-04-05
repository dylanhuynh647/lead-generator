import { IsBoolean, IsOptional } from 'class-validator';

export class RegenerateQuerySetDto {
  @IsOptional()
  @IsBoolean()
  preserveManualAdditions?: boolean;
}
