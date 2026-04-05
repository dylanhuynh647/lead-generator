import { IsArray, IsString } from 'class-validator';

export class UpdateLeadTagsDto {
  @IsArray()
  @IsString({ each: true })
  tags: string[];
}
