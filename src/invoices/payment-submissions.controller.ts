import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiExtraModels,
  ApiOkResponse,
  ApiPayloadTooLargeResponse,
  ApiProduces,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { TenantScoped } from '../auth/decorators/tenant-scoped.decorator.js';
import { RequireMenuAccess } from '../auth/decorators/require-menu-access.decorator.js';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type.js';
import { UserRole } from '../users/entities/user.entity.js';
import { OperatorMenu } from '../operators/menu-permissions.js';
import { ApiProtectedEndpointErrors } from '../common/swagger/api-error-responses.decorator.js';
import { ApiPaginatedResponse } from '../common/swagger/api-paginated-response.decorator.js';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto.js';
import { ParentInvoicesQueryDto } from '../parents/dto/parent-portal-query.dto.js';
import {
  ParentInvoiceDetailDto,
  ParentInvoiceListDto,
} from './dto/parent-invoice-response.dto.js';
import {
  CreatePaymentSubmissionDto,
  PaymentSubmissionResponseDto,
  SubmissionQueryDto,
} from './dto/payment-submission.dto.js';
import { ReverseInvoicePaymentDto } from './dto/invoice-input.dto.js';
import { ParentInvoicesService } from './parent-invoices.service.js';
import { PaymentSubmissionsService } from './payment-submissions.service.js';
import { InvoicePdfService } from './invoice-pdf.service.js';
import {
  MAX_INVOICE_PROOF_BYTES,
  type InvoiceProofUpload,
} from './invoice-proof-storage.service.js';
import { PickType } from '@nestjs/swagger';

export class RejectPaymentSubmissionDto extends PickType(
  ReverseInvoicePaymentDto,
  ['reason'] as const,
) {}

@ApiTags('Parent portal')
@ApiBearerAuth()
@ApiProtectedEndpointErrors()
@Roles(UserRole.Parent)
@TenantScoped()
@Controller('parents/me/invoices')
export class ParentInvoicesController {
  constructor(
    private readonly invoices: ParentInvoicesService,
    private readonly submissions: PaymentSubmissionsService,
    private readonly pdf: InvoicePdfService,
  ) {}
  @Get()
  @ApiPaginatedResponse(ParentInvoiceListDto)
  list(
    @CurrentUser() u: AuthenticatedUser,
    @Query() q: ParentInvoicesQueryDto,
  ) {
    return this.invoices.list(u, q);
  }
  @Get(':id')
  @ApiOkResponse({ type: ParentInvoiceDetailDto })
  detail(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.invoices.detail(u, id);
  }
  @Get(':id/pdf')
  @ApiProduces('application/pdf')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async download(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
  ) {
    await this.invoices.require(u, id);
    const pdf = await this.pdf.generateForParent(u.tenantId, id);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${pdf.filename}"`,
    );
    res.type('application/pdf').send(pdf.buffer);
  }
  @Get(':id/payment-submissions')
  @ApiPaginatedResponse(PaymentSubmissionResponseDto)
  history(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() q: PaginationQueryDto,
  ) {
    return this.submissions.parentList(u, id, q);
  }
  @Post(':id/payment-submissions')
  @ApiCreatedResponse({ type: PaymentSubmissionResponseDto })
  @ApiConsumes('multipart/form-data')
  @ApiExtraModels(CreatePaymentSubmissionDto)
  @ApiBody({
    schema: {
      allOf: [
        { $ref: getSchemaPath(CreatePaymentSubmissionDto) },
        {
          type: 'object',
          required: ['file'],
          properties: { file: { type: 'string', format: 'binary' } },
        },
      ],
    },
  })
  @ApiPayloadTooLargeResponse({
    description: 'Bukti pembayaran maksimal 5 MB.',
  })
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_INVOICE_PROOF_BYTES, files: 1, fields: 6 },
    }),
  )
  submit(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreatePaymentSubmissionDto,
    @UploadedFile() file?: InvoiceProofUpload,
  ) {
    return this.submissions.submit(u, id, dto, file);
  }
  @Get(':id/payment-submissions/:submissionId/proof')
  @ApiProduces('image/png', 'image/jpeg')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async proof(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('submissionId', ParseUUIDPipe) submissionId: string,
    @Res() res: Response,
  ) {
    const proof = await this.submissions.proof(u, id, submissionId);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.type(proof.mime).send(proof.buffer);
  }
}

@ApiTags('Invoices')
@ApiBearerAuth()
@ApiProtectedEndpointErrors()
@Roles(UserRole.Owner, UserRole.Operator)
@RequireMenuAccess(OperatorMenu.Invoices)
@TenantScoped()
@Controller('invoices')
export class PaymentSubmissionsController {
  constructor(private readonly submissions: PaymentSubmissionsService) {}
  @Get('payment-submissions')
  @ApiPaginatedResponse(PaymentSubmissionResponseDto)
  list(@CurrentUser() u: AuthenticatedUser, @Query() q: SubmissionQueryDto) {
    return this.submissions.list(u, q);
  }
  @Get(':id/payment-submissions')
  @ApiPaginatedResponse(PaymentSubmissionResponseDto)
  history(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() q: SubmissionQueryDto,
  ) {
    return this.submissions.list(u, q, id);
  }
  @Get(':id/payment-submissions/:submissionId/proof')
  @ApiProduces('image/png', 'image/jpeg')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async proof(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('submissionId', ParseUUIDPipe) submissionId: string,
    @Res() res: Response,
  ) {
    const proof = await this.submissions.proof(u, id, submissionId);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.type(proof.mime).send(proof.buffer);
  }
  @Post(':id/payment-submissions/:submissionId/approvals')
  @ApiCreatedResponse({ type: PaymentSubmissionResponseDto })
  approve(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('submissionId', ParseUUIDPipe) submissionId: string,
  ) {
    return this.submissions.review(u, id, submissionId, 'approved');
  }
  @Post(':id/payment-submissions/:submissionId/rejections')
  @ApiCreatedResponse({ type: PaymentSubmissionResponseDto })
  reject(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('submissionId', ParseUUIDPipe) submissionId: string,
    @Body() dto: RejectPaymentSubmissionDto,
  ) {
    return this.submissions.review(u, id, submissionId, 'rejected', dto.reason);
  }
}
