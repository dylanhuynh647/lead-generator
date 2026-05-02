import { Transform } from 'class-transformer';
import { IsString, IsOptional, MaxLength } from 'class-validator';
import {
  sanitizeLongText,
  sanitizeShortText,
} from '../../common/sanitize-input';

export class UpdateListDto {
  @IsOptional()
  @Transform(({ value }) => sanitizeShortText(value, 255))
  @IsString()
  @MaxLength(255)
  name?: string;

  @IsOptional()
  @Transform(({ value }) => sanitizeLongText(value, 1000))
  @IsString()
  @MaxLength(1000)
  description?: string | null;
}
