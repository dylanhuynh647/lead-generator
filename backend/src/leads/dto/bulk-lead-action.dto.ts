import { ArrayMinSize, IsArray, IsIn, IsUUID } from 'class-validator';

export class BulkLeadActionDto {
  @IsArray()
  @ArrayMinSize(1)
  @IsUUID('4', { each: true })
  ids: string[];

  @IsIn(['approve', 'reject', 'delete'])
  action: 'approve' | 'reject' | 'delete';
}
