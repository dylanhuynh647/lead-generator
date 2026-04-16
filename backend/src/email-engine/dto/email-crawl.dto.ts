import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, ValidateNested } from 'class-validator';
import { CrawlJobConfigDto } from './crawl-job-config.dto';
import { EmailSourceDto } from './email-source.dto';

export class EmailCrawlDto extends CrawlJobConfigDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => EmailSourceDto)
  sources!: EmailSourceDto[];
}
