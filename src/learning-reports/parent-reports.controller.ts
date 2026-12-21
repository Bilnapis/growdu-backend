import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  Res,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { TenantScoped } from '../auth/decorators/tenant-scoped.decorator.js';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type.js';
import { UserRole } from '../users/entities/user.entity.js';
import { ApiProtectedEndpointErrors } from '../common/swagger/api-error-responses.decorator.js';
import { ApiPaginatedResponse } from '../common/swagger/api-paginated-response.decorator.js';
import {
  ParentReportPeriodDto,
  ParentReportsQueryDto,
} from '../parents/dto/parent-portal-query.dto.js';
import {
  ParentReportDetailDto,
  ParentReportListDto,
} from './dto/parent-report-response.dto.js';
import { ParentReportsService } from './parent-reports.service.js';
import { ReportPdfService } from './report-pdf.service.js';

@ApiTags('Parent portal')
@ApiBearerAuth()
@ApiProtectedEndpointErrors()
@Roles(UserRole.Parent)
@TenantScoped()
@Controller('parents/me')
export class ParentReportsController {
  constructor(
    private readonly reports: ParentReportsService,
    private readonly pdf: ReportPdfService,
  ) {}
  @Get('reports')
  @ApiPaginatedResponse(ParentReportListDto)
  list(@CurrentUser() u: AuthenticatedUser, @Query() q: ParentReportsQueryDto) {
    return this.reports.list(u, q);
  }
  @Get('students/:studentId/reports/:groupId')
  @ApiOkResponse({ type: ParentReportDetailDto })
  detail(
    @CurrentUser() u: AuthenticatedUser,
    @Param('studentId', ParseUUIDPipe) studentId: string,
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @Query() q: ParentReportPeriodDto,
  ) {
    return this.reports.detail(u, studentId, groupId, q.period);
  }
  @Get('students/:studentId/reports/:groupId/pdf')
  @ApiProduces('application/pdf')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async download(
    @CurrentUser() u: AuthenticatedUser,
    @Param('studentId', ParseUUIDPipe) studentId: string,
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @Query() q: ParentReportPeriodDto,
    @Res() res: Response,
  ) {
    const detail = await this.reports.detail(u, studentId, groupId, q.period);
    const pdf = await this.pdf.render(
      u.tenantId,
      detail,
      groupId,
      q.period,
      studentId,
    );
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${pdf.filename}"`,
    );
    res.type('application/pdf').send(pdf.buffer);
  }
}
