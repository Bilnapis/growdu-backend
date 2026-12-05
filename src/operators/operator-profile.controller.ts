import { Body, Controller, Get, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type.js';
import { ApiProtectedEndpointErrors } from '../common/swagger/api-error-responses.decorator.js';
import { UserRole } from '../users/entities/user.entity.js';
import { UpdateOperatorProfileDto } from './dto/operator-input.dto.js';
import { OperatorResponseDto } from './dto/operator-response.dto.js';
import { OperatorsService } from './operators.service.js';

@ApiTags('Operators')
@ApiBearerAuth()
@ApiProtectedEndpointErrors()
@Roles(UserRole.Operator)
@Controller('operators/me')
export class OperatorProfileController {
  constructor(private readonly operatorsService: OperatorsService) {}

  @Get()
  @ApiOkResponse({ type: OperatorResponseDto })
  findMe(@CurrentUser() user: AuthenticatedUser): Promise<OperatorResponseDto> {
    return this.operatorsService.findMe(user.id, user.tenantId);
  }

  @Patch()
  @ApiOkResponse({ type: OperatorResponseDto })
  updateMe(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateOperatorProfileDto,
  ): Promise<OperatorResponseDto> {
    return this.operatorsService.updateMe(user.id, user.tenantId, dto);
  }
}
