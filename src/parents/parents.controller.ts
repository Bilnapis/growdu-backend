import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { TenantScoped } from '../auth/decorators/tenant-scoped.decorator.js';
import { RequireMenuAccess } from '../auth/decorators/require-menu-access.decorator.js';
import { OperatorMenu } from '../operators/menu-permissions.js';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type.js';
import { PaginatedResponse } from '../common/dto/pagination-query.dto.js';
import { ApiPaginatedResponse } from '../common/swagger/api-paginated-response.decorator.js';
import { ApiProtectedEndpointErrors } from '../common/swagger/api-error-responses.decorator.js';
import { CreateProfileAccountDto } from '../users/dto/user-input.dto.js';
import { UserResponseDto } from '../users/dto/user-response.dto.js';
import { UserRole } from '../users/entities/user.entity.js';
import { ProfileAccountsService } from '../users/profile-accounts.service.js';
import {
  CreateParentDto,
  LinkedParentStudentsQueryDto,
  ParentsQueryDto,
  UpdateMyChildDto,
  UpdateMyParentProfileDto,
  UpdateParentDto,
} from './dto/parent-input.dto.js';
import {
  LinkedParentStudentResponseDto,
  ParentWithStudentsResponseDto,
  ParentResponseDto,
  ParentStudentResponseDto,
} from './dto/parent-response.dto.js';
import { ParentsService } from './parents.service.js';
import { MyStudentsQueryDto } from './dto/parent-portal-query.dto.js';

@ApiTags('Parents')
@ApiBearerAuth()
@ApiProtectedEndpointErrors()
@Roles(UserRole.Owner, UserRole.Operator)
@TenantScoped()
@Controller('parents')
@RequireMenuAccess(OperatorMenu.Students)
export class ParentsController {
  constructor(
    private readonly parentsService: ParentsService,
    private readonly profileAccountsService: ProfileAccountsService,
  ) {}

  @Get('me')
  @Roles(UserRole.Parent)
  @ApiOkResponse({ type: ParentResponseDto })
  findMe(@CurrentUser() user: AuthenticatedUser): Promise<ParentResponseDto> {
    return this.parentsService.findMe(user.tenantId, user.id);
  }

  @Patch('me')
  @Roles(UserRole.Parent)
  @ApiOkResponse({ type: ParentResponseDto })
  @ApiNotFoundResponse({ description: 'Parent profile is unavailable.' })
  updateMe(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateMyParentProfileDto,
  ): Promise<ParentResponseDto> {
    return this.parentsService.updateMe(user.tenantId, user.id, dto);
  }

  @Get('me/students')
  @Roles(UserRole.Parent)
  @ApiOkResponse({ type: [ParentStudentResponseDto] })
  findMyStudents(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: MyStudentsQueryDto,
  ): Promise<ParentStudentResponseDto[]> {
    return this.parentsService.findMyStudents(
      user.tenantId,
      user.id,
      query.includeInactive,
    );
  }

  @Get('me/students/:studentId')
  @Roles(UserRole.Parent)
  @ApiOkResponse({ type: ParentStudentResponseDto })
  findMyStudent(
    @CurrentUser() user: AuthenticatedUser,
    @Param('studentId', ParseUUIDPipe) studentId: string,
  ): Promise<ParentStudentResponseDto> {
    return this.parentsService.findMyStudent(user.tenantId, user.id, studentId);
  }

  @Patch('me/students/:studentId')
  @Roles(UserRole.Parent)
  @ApiOkResponse({ type: ParentStudentResponseDto })
  @ApiNotFoundResponse({ description: 'Linked active student is unavailable.' })
  updateMyStudent(
    @CurrentUser() user: AuthenticatedUser,
    @Param('studentId', ParseUUIDPipe) studentId: string,
    @Body() dto: UpdateMyChildDto,
  ): Promise<ParentStudentResponseDto> {
    return this.parentsService.updateMyStudent(
      user.tenantId,
      user.id,
      studentId,
      dto,
    );
  }

  @Get()
  @ApiPaginatedResponse(ParentWithStudentsResponseDto)
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ParentsQueryDto,
  ): Promise<PaginatedResponse<ParentWithStudentsResponseDto>> {
    return this.parentsService.findAll(user.tenantId, query);
  }

  @Get(':id')
  @ApiOkResponse({ type: ParentWithStudentsResponseDto })
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ParentWithStudentsResponseDto> {
    return this.parentsService.findOne(user.tenantId, id);
  }

  @Post()
  @ApiCreatedResponse({ type: ParentResponseDto })
  @ApiConflictResponse({
    description:
      'Contact email is already used for a login, or the profile is inactive.',
  })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateParentDto,
  ): Promise<ParentResponseDto> {
    return this.parentsService.create(user.tenantId, dto, user.role);
  }

  @Get(':id/students')
  @ApiPaginatedResponse(LinkedParentStudentResponseDto)
  @ApiNotFoundResponse({ description: 'Parent profile is unavailable.' })
  findLinkedStudents(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: LinkedParentStudentsQueryDto,
  ): Promise<PaginatedResponse<LinkedParentStudentResponseDto>> {
    return this.parentsService.findLinkedStudents(user.tenantId, id, query);
  }

  @Patch(':id')
  @ApiOkResponse({ type: ParentResponseDto })
  @ApiConflictResponse({
    description:
      'Contact email is already used for a login, or the profile is inactive.',
  })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateParentDto,
  ): Promise<ParentResponseDto> {
    return this.parentsService.update(user.tenantId, id, dto, user.role);
  }

  @Post(':id/account')
  @Roles(UserRole.Owner)
  @ApiCreatedResponse({ type: UserResponseDto })
  createAccount(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateProfileAccountDto,
  ): Promise<UserResponseDto> {
    return this.profileAccountsService.createParentAccount(
      user.tenantId,
      id,
      dto,
    );
  }
}
