import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  IsUUID,
} from 'class-validator';

export class TriggerBatchDto {
  @IsOptional()
  @IsUUID()
  scrapeJobId?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  domains?: string[];

  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  force?: boolean;
}
