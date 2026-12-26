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
  StudentImportErrorDto,
  StudentImportPreviewDto,
  StudentImportResultDto,
} from './dto/student-import.dto.js';
import { createStudentImportTemplate } from './student-import-workbook.js';
import { StudentImportService } from './student-import.service.js';

@ApiTags('Students')
@ApiBearerAuth()
@ApiProtectedEndpointErrors()
@Roles(UserRole.Owner, UserRole.Operator)
@TenantScoped()
@RequireMenuAccess(OperatorMenu.Students)
@Controller('students/import')
export class StudentImportController {
  constructor(private readonly studentImportService: StudentImportService) {}

  @Get('template')
  @Header('Cache-Control', 'private, no-store')
  @ApiProduces(xlsxMimeType)
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async downloadTemplate(): Promise<StreamableFile> {
    return new StreamableFile(await createStudentImportTemplate(), {
      type: xlsxMimeType,
      disposition: 'attachment; filename="template-siswa.xlsx"',
    });
  }

  @Post('preview')
  @HttpCode(HttpStatus.OK)
  @UploadWorkbook()
  @ApiOkResponse({ type: StudentImportPreviewDto })
  preview(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: WorkbookUpload | undefined,
  ): Promise<StudentImportPreviewDto> {
    return this.studentImportService.preview(user.tenantId, file);
  }

  @Post()
  @UploadWorkbook()
  @ApiCreatedResponse({ type: StudentImportResultDto })
  @ApiConflictResponse({ type: StudentImportErrorDto })
  @ApiUnprocessableEntityResponse({ type: StudentImportErrorDto })
  import(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: WorkbookUpload | undefined,
  ): Promise<StudentImportResultDto> {
    return this.studentImportService.import(user.tenantId, file);
  }
}
