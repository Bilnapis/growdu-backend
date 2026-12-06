import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { TenantScoped } from '../auth/decorators/tenant-scoped.decorator.js';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type.js';
import { UserRole } from '../users/entities/user.entity.js';
import { ApiPaginatedResponse } from '../common/swagger/api-paginated-response.decorator.js';
import { ApiProtectedEndpointErrors } from '../common/swagger/api-error-responses.decorator.js';
import { ParentSessionsQueryDto } from '../parents/dto/parent-portal-query.dto.js';
import {
  ParentSessionResponseDto,
  ParentSessionDetailResponseDto,
} from './dto/parent-session-response.dto.js';
import { ParentSessionsService } from './parent-sessions.service.js';

@ApiTags('Parent portal')
@ApiBearerAuth()
@ApiProtectedEndpointErrors()
@Roles(UserRole.Parent)
@TenantScoped()
@Controller('parents/me/sessions')
export class ParentSessionsController {
  constructor(private readonly sessions: ParentSessionsService) {}
  @Get()
  @ApiPaginatedResponse(ParentSessionResponseDto)
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ParentSessionsQueryDto,
  ) {
    return this.sessions.list(user, query);
  }
  @Get(':id')
  @ApiOkResponse({ type: ParentSessionDetailResponseDto })
  detail(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.sessions.detail(user, id);
  }
}
