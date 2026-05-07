import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsOptional,
  IsString,
  IsUUID,
  MinLength,
} from 'class-validator';

export class TriggerOnDemandDto {
  @IsOptional()
  @IsString()
  @MinLength(3)
  domain?: string;

  @IsOptional()
  @IsUUID()
  contactId?: string;

  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  force?: boolean;
}
