import {
  applyDecorators,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Post,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiPayloadTooLargeResponse,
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
import { OperatorMenu } from '../operators/menu-permissions.js';
import { UserRole } from '../users/entities/user.entity.js';
import {
  StudentImportErrorDto,
  StudentImportPreviewDto,
  StudentImportResultDto,
} from './dto/student-import.dto.js';
import {
  createStudentImportTemplate,
  studentImportMaxFileSize,
  studentImportMimeType,
  type StudentImportUpload,
} from './student-import-workbook.js';
import { StudentImportService } from './student-import.service.js';

function StudentWorkbookUpload() {
  return applyDecorators(
    UseInterceptors(
      FileInterceptor('file', {
        limits: { fileSize: studentImportMaxFileSize + 1, files: 1, fields: 0 },
      }),
    ),
    ApiConsumes('multipart/form-data'),
    ApiBody({
      schema: {
        type: 'object',
        required: ['file'],
        properties: { file: { type: 'string', format: 'binary' } },
      },
    }),
    ApiBadRequestResponse({
      description: 'File Excel atau template tidak valid.',
    }),
    ApiPayloadTooLargeResponse({
      description: 'File atau isi workbook melampaui batas ukuran.',
    }),
    Header('Cache-Control', 'private, no-store'),
  );
}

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
  @ApiProduces(studentImportMimeType)
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async downloadTemplate(): Promise<StreamableFile> {
    return new StreamableFile(await createStudentImportTemplate(), {
      type: studentImportMimeType,
      disposition: 'attachment; filename="template-siswa.xlsx"',
    });
  }

  @Post('preview')
  @HttpCode(HttpStatus.OK)
  @StudentWorkbookUpload()
  @ApiOkResponse({ type: StudentImportPreviewDto })
  preview(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: StudentImportUpload | undefined,
  ): Promise<StudentImportPreviewDto> {
    return this.studentImportService.preview(user.tenantId, file);
  }

  @Post()
  @StudentWorkbookUpload()
  @ApiCreatedResponse({ type: StudentImportResultDto })
  @ApiConflictResponse({ type: StudentImportErrorDto })
  @ApiUnprocessableEntityResponse({ type: StudentImportErrorDto })
  import(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: StudentImportUpload | undefined,
  ): Promise<StudentImportResultDto> {
    return this.studentImportService.import(user.tenantId, file);
  }
}
