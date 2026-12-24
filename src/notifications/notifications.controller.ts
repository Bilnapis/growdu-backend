import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTooManyRequestsResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { AuthThrottlerGuard } from '../auth/guards/auth-throttler.guard.js';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type.js';
import { ApiProtectedEndpointErrors } from '../common/swagger/api-error-responses.decorator.js';
import { UserRole } from '../users/entities/user.entity.js';
import {
  NotificationIdDto,
  NotificationQueryDto,
  PushSubscriptionDto,
} from './dto/notification-input.dto.js';
import {
  NotificationDetailDto,
  NotificationPageDto,
  PushConfigDto,
  PushSubscriptionResponseDto,
  UnreadCountDto,
} from './dto/notification-response.dto.js';
import { NotificationsService } from './notifications.service.js';

@ApiTags('Notifications')
@ApiBearerAuth()
@ApiProtectedEndpointErrors()
@ApiTooManyRequestsResponse()
@Roles(UserRole.Tutor, UserRole.Parent)
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly service: NotificationsService) {}
  @Get()
  @ApiOkResponse({ type: NotificationPageDto })
  list(@CurrentUser() u: AuthenticatedUser, @Query() q: NotificationQueryDto) {
    return this.service.list(u, q);
  }
  @Get('unread-count')
  @ApiOkResponse({ type: UnreadCountDto })
  unreadCount(@CurrentUser() u: AuthenticatedUser) {
    return this.service.unreadCount(u);
  }
  @Patch('read-all')
  @HttpCode(204)
  @ApiNoContentResponse()
  readAll(@CurrentUser() u: AuthenticatedUser) {
    return this.service.markAllRead(u);
  }
  @Get('push/config')
  @ApiOkResponse({ type: PushConfigDto })
  configuration(@CurrentUser() user: AuthenticatedUser) {
    return this.service.configuration(user);
  }
  @Put('push/subscriptions')
  @ApiServiceUnavailableResponse({
    description: 'Push notification is disabled.',
  })
  @ApiOkResponse({ type: PushSubscriptionResponseDto })
  @UseGuards(AuthThrottlerGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  subscribe(
    @CurrentUser() u: AuthenticatedUser,
    @Body() d: PushSubscriptionDto,
  ) {
    return this.service.subscribe(u, d);
  }
  @Delete('push/subscriptions/:id')
  @HttpCode(204)
  @ApiNoContentResponse()
  unsubscribe(
    @CurrentUser() u: AuthenticatedUser,
    @Param() p: NotificationIdDto,
  ) {
    return this.service.unsubscribe(u, p.id);
  }
  @Post('push/subscriptions/:id/test')
  @ApiServiceUnavailableResponse({
    description:
      'Push notification is disabled or the provider is unavailable.',
  })
  @HttpCode(204)
  @ApiNoContentResponse()
  @UseGuards(AuthThrottlerGuard)
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  test(@CurrentUser() u: AuthenticatedUser, @Param() p: NotificationIdDto) {
    return this.service.testPush(u, p.id);
  }
  @Get(':id')
  @ApiOkResponse({ type: NotificationDetailDto })
  detail(@CurrentUser() u: AuthenticatedUser, @Param() p: NotificationIdDto) {
    return this.service.detail(u, p.id);
  }
  @Patch(':id/read')
  @HttpCode(204)
  @ApiNoContentResponse()
  read(@CurrentUser() u: AuthenticatedUser, @Param() p: NotificationIdDto) {
    return this.service.markRead(u, p.id);
  }
}
