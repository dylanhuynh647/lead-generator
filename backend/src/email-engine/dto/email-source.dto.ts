import { IsEnum, IsObject, IsString, MinLength } from 'class-validator';
import { EmailSourceType } from '../../entities/enums';

export class EmailSourceDto {
  @IsString()
  @MinLength(1)
  id!: string;

  @IsEnum(EmailSourceType)
  type!: EmailSourceType;

  @IsObject()
  connection!: Record<string, unknown>;
}
