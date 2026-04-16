import {
  IsArray,
  IsBoolean,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUrl,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { DateRangeDto } from './date-range.dto';

export class CrawlJobConfigDto {
  @IsOptional()
  @ValidateNested()
  @Type(() => DateRangeDto)
  date_range?: DateRangeDto;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  folder_include?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  folder_exclude?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  sender_allowlist?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  sender_blocklist?: string[];

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500000)
  max_messages?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  max_thread_depth?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(32)
  concurrency?: number;

  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  extract_attachments?: boolean;

  @IsOptional()
  @IsObject()
  extraction_schema?: Record<string, unknown>;

  @IsOptional()
  @IsUrl({ require_tld: false })
  webhook_url?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  cache_ttl_ms?: number;
}
