import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDefined,
  IsIn,
  IsInt,
  IsOptional,
  IsObject,
  IsString,
  IsUrl,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto.js';

export class NotificationQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: ['true', 'false'] })
  @IsOptional()
  @IsIn(['true', 'false'])
  unreadOnly?: string;
}

export class NotificationIdDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') id: string;
}

export class PushKeysDto {
  @ApiProperty() @IsString() @Matches(/^[A-Za-z0-9_-]{87}=?$/) p256dh: string;
  @ApiProperty() @IsString() @Matches(/^[A-Za-z0-9_-]{22}(==)?$/) auth: string;
}

export class PushSubscriptionDto {
  @ApiProperty()
  @IsUrl({
    protocols: ['https'],
    require_protocol: true,
    allow_fragments: false,
  })
  @MaxLength(2048)
  endpoint: string;
  @ApiProperty({ type: PushKeysDto })
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => PushKeysDto)
  keys: PushKeysDto;
  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(253_402_214_400_000)
  expirationTime?: number | null;
}
