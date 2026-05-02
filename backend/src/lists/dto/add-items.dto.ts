import { Transform } from 'class-transformer';
import {
  IsArray,
  IsUUID,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { sanitizeLongText } from '../../common/sanitize-input';

export class AddItemsToListDto {
  @IsArray()
  @IsUUID('4', { each: true })
  leadIds: string[];
}

export class UpdateListItemDto {
  @IsOptional()
  @Transform(({ value }) => sanitizeLongText(value, 1000))
  @IsString()
  @MaxLength(1000)
  notes?: string | null;
}
