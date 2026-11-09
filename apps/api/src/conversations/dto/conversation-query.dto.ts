import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

export class ConversationListQueryDto {
  @IsOptional()
  @IsUUID()
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 100;

  @IsOptional()
  @IsIn(['BOT', 'HUMAN'])
  mode?: 'BOT' | 'HUMAN';

  @IsOptional()
  @IsIn(['OPEN', 'CLOSED'])
  status?: 'OPEN' | 'CLOSED';

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @IsIn(['true', 'false'])
  handoffOnly?: 'true' | 'false';
}

export class ConversationMessagesQueryDto {
  @ValidateIf(
    (query: ConversationMessagesQueryDto) =>
      query.before !== undefined || query.beforeId !== undefined,
  )
  @IsISO8601({ strict: true })
  before?: string;

  @ValidateIf(
    (query: ConversationMessagesQueryDto) =>
      query.before !== undefined || query.beforeId !== undefined,
  )
  @IsUUID()
  beforeId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit = 100;
}
