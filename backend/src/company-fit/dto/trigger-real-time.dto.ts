import {
  IsBoolean,
  IsISO8601,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

class SenderDto {
  @IsString()
  @IsNotEmpty()
  address: string;

  @IsString()
  @IsNotEmpty()
  canonical_id: string;
}

export class TriggerRealTimeDto {
  @IsOptional()
  @IsUUID()
  recordId?: string;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => SenderDto)
  sender?: SenderDto;

  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  is_automated?: boolean;

  @IsOptional()
  @IsISO8601()
  timestamp_received?: string;
}
