import {
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Post,
  StreamableFile,
  UploadedFile,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiProduces,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { RequireMenuAccess } from '../auth/decorators/require-menu-access.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { TenantScoped } from '../auth/decorators/tenant-scoped.decorator.js';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type.js';
import { ApiProtectedEndpointErrors } from '../common/swagger/api-error-responses.decorator.js';
import { UploadWorkbook } from '../common/xlsx/upload-workbook.decorator.js';
import {
  xlsxMimeType,
  type WorkbookUpload,
} from '../common/xlsx/workbook-upload.js';
import { OperatorMenu } from '../operators/menu-permissions.js';
import { UserRole } from '../users/entities/user.entity.js';
import {
  ParentImportErrorDto,
  ParentImportPreviewDto,
  ParentImportResultDto,
} from './dto/parent-import.dto.js';
import { createParentImportTemplate } from './parent-import-workbook.js';
import { ParentImportService } from './parent-import.service.js';

@ApiTags('Parents')
@ApiBearerAuth()
@ApiProtectedEndpointErrors()
@Roles(UserRole.Owner, UserRole.Operator)
@TenantScoped()
@RequireMenuAccess(OperatorMenu.Students)
@Controller('parents/import')
export class ParentImportController {
  constructor(private readonly parentImportService: ParentImportService) {}

  @Get('template')
  @Header('Cache-Control', 'private, no-store')
  @ApiProduces(xlsxMimeType)
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async downloadTemplate(): Promise<StreamableFile> {
    return new StreamableFile(await createParentImportTemplate(), {
      type: xlsxMimeType,
      disposition: 'attachment; filename="template-orang-tua.xlsx"',
    });
  }

  @Post('preview')
  @HttpCode(HttpStatus.OK)
  @UploadWorkbook()
  @ApiOkResponse({ type: ParentImportPreviewDto })
  preview(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: WorkbookUpload | undefined,
  ): Promise<ParentImportPreviewDto> {
    return this.parentImportService.preview(user.tenantId, file);
  }

  @Post()
  @UploadWorkbook()
  @ApiCreatedResponse({ type: ParentImportResultDto })
  @ApiConflictResponse({ type: ParentImportErrorDto })
  @ApiUnprocessableEntityResponse({ type: ParentImportErrorDto })
  import(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: WorkbookUpload | undefined,
  ): Promise<ParentImportResultDto> {
    return this.parentImportService.import(user.tenantId, file);
  }
}
