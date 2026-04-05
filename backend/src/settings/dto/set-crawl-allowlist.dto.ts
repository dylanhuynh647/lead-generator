import { ArrayMaxSize, IsArray, IsString, MaxLength } from 'class-validator';

export class SetCrawlAllowlistDto {
  @IsArray()
  @ArrayMaxSize(500)
  @IsString({ each: true })
  @MaxLength(255, { each: true })
  domains: string[];
}
