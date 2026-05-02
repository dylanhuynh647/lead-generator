import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';
import { CrawlJobConfigDto } from './crawl-job-config.dto';
import { EmailSourceDto } from './email-source.dto';

export class EmailBatchScrapeDto extends CrawlJobConfigDto {
  @ValidateNested()
  @Type(() => EmailSourceDto)
  source!: EmailSourceDto;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20000)
  @IsString({ each: true })
  message_ids!: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  provider_message_keys?: string[];
}
