import { ApiProperty } from '@nestjs/swagger';

export class NotificationResponseDto {
  @ApiProperty() id: string;
  @ApiProperty() type: string;
  @ApiProperty() title: string;
  @ApiProperty() body: string;
  @ApiProperty() createdAt: string;
  @ApiProperty({ type: String, nullable: true }) readAt: string | null;
}
export class NotificationDetailDto extends NotificationResponseDto {
  @ApiProperty({ type: String, nullable: true }) targetUrl: string | null;
}
export class NotificationPaginationDto {
  @ApiProperty() page: number;
  @ApiProperty() limit: number;
  @ApiProperty() total: number;
  @ApiProperty() totalPages: number;
}
export class NotificationPageDto {
  @ApiProperty({ type: [NotificationResponseDto] })
  data: NotificationResponseDto[];
  @ApiProperty({ type: NotificationPaginationDto })
  meta: NotificationPaginationDto;
}
export class UnreadCountDto {
  @ApiProperty() count: number;
}
export class PushConfigDto {
  @ApiProperty() enabled: boolean;
  @ApiProperty() pushEnabled: boolean;
  @ApiProperty({ type: String, nullable: true }) publicKey: string | null;
}
export class PushSubscriptionResponseDto {
  @ApiProperty() id: string;
}
