import { ApiProperty, PickType } from '@nestjs/swagger';
import {
  InvoiceItemResponseDto,
  InvoiceListResponseDto,
  InvoicePaymentResponseDto,
} from './invoice-response.dto.js';
import { InvoiceBankAccountDto } from './invoice-input.dto.js';
import type { SubmissionStatus } from '../entities/payment-submission.entity.js';

export class ParentInvoiceListDto extends InvoiceListResponseDto {
  @ApiProperty({
    type: String,
    nullable: true,
    enum: ['pending', 'approved', 'rejected', 'cancelled'],
  })
  submissionStatus: SubmissionStatus | null;
}
export class ParentInvoicePaymentDto extends PickType(
  InvoicePaymentResponseDto,
  ['id', 'amount', 'paidAt', 'method', 'reference', 'reversedAt'] as const,
) {}
export class ParentInvoiceDetailDto extends ParentInvoiceListDto {
  @ApiProperty() tenantName: string;
  @ApiProperty() studentCode: string;
  @ApiProperty({
    type: InvoiceBankAccountDto,
    nullable: true,
    description:
      'Rekening tersimpan; invoice belum lunas tanpa rekening memakai rekening bimbel terbaru.',
  })
  bankAccount: InvoiceBankAccountDto | null;
  @ApiProperty({ type: [InvoiceItemResponseDto] })
  items: InvoiceItemResponseDto[];
  @ApiProperty({ type: [ParentInvoicePaymentDto] })
  payments: ParentInvoicePaymentDto[];
  @ApiProperty() billingBlocked: boolean;
}
