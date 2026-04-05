import { IsEmail, IsEnum } from 'class-validator';
import { SuppressionReason } from '../../entities/enums';

export class AddSuppressionDto {
  @IsEmail()
  email: string;

  @IsEnum(SuppressionReason)
  reason: SuppressionReason;
}
