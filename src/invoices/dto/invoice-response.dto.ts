import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { InvoiceBankAccountDto } from './invoice-input.dto.js';
import {
  invoicePaymentStatuses,
  type InvoicePaymentStatus,
} from '../invoice-payment-status.js';
import type {
  InvoiceBankAccount,
  InvoiceItemKind,
  InvoiceSnapshot,
  InvoiceStatus,
  PaymentMethod,
} from '../entities/invoice.entity.js';

export class InvoiceSettingsResponseDto {
  @ApiProperty({ default: 1 }) dueDay: number;
  @ApiProperty({ default: 0 }) graceDays: number;
  @ApiProperty({ type: InvoiceBankAccountDto, nullable: true })
  bankAccount: InvoiceBankAccount | null;
}
export class BillingProfileResponseDto {
  @ApiProperty() studentId: string;
  @ApiProperty({ type: Number, nullable: true }) monthlyFee: number | null;
  @ApiProperty({ type: String, nullable: true }) nextInvoicePeriod:
    string | null;
}
export class InvoiceStudentOptionResponseDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() studentCode: string;
  @ApiProperty() name: string;
  @ApiProperty({ type: Number, nullable: true }) monthlyFee: number | null;
}
export class InvoiceGroupResponseDto {
  @ApiProperty() id: string;
  @ApiProperty() name: string;
}
export class InvoiceSnapshotResponseDto {
  @ApiProperty() tenantName: string;
  @ApiProperty({ type: String, nullable: true }) tenantAddress: string | null;
  @ApiProperty() studentCode: string;
  @ApiProperty() studentName: string;
  @ApiProperty() educationLevel: string;
  @ApiProperty() school: string;
  @ApiProperty() address: string;
  @ApiProperty({ type: String, nullable: true }) parentName: string | null;
  @ApiProperty({ type: String, nullable: true }) parentPhone: string | null;
  @ApiProperty({ type: String, nullable: true }) parentEmail: string | null;
  @ApiProperty({ type: [InvoiceGroupResponseDto] })
  groups: InvoiceGroupResponseDto[];
  @ApiProperty({
    type: InvoiceBankAccountDto,
    nullable: true,
    description:
      'Rekening tersimpan; invoice belum lunas tanpa rekening memakai rekening bimbel terbaru.',
  })
  bankAccount: InvoiceBankAccount | null;
}
export class InvoiceListResponseDto {
  @ApiProperty() id: string;
  @ApiProperty() studentId: string;
  @ApiProperty() number: string;
  @ApiProperty({ example: '2026-11' }) period: string;
  @ApiProperty() studentName: string;
  @ApiProperty({ type: [InvoiceGroupResponseDto] }) groups: {
    id: string;
    name: string;
  }[];
  @ApiProperty({ format: 'date' }) issuedDate: string;
  @ApiProperty({ format: 'date' }) dueDate: string;
  @ApiProperty({ format: 'date' }) suspensionDate: string;
  @ApiProperty() total: number;
  @ApiProperty({ enum: ['paid', 'unpaid', 'overdue'] }) status: InvoiceStatus;
  @ApiProperty({
    enum: invoicePaymentStatuses,
    description:
      'Status alur pembayaran: lunas, bukti terbaru pending, bukti terbaru ditolak, lalu status jatuh tempo. Status tagihan tetap tersedia pada status.',
  })
  paymentStatus: InvoicePaymentStatus;
  @ApiProperty() version: number;
  @ApiProperty() updatedAt: Date;
}
export class InvoiceItemResponseDto {
  @ApiProperty() id: string;
  @ApiProperty({ enum: ['tuition', 'charge', 'discount'] })
  kind: InvoiceItemKind;
  @ApiProperty() description: string;
  @ApiProperty() quantity: number;
  @ApiProperty() unitAmount: number;
  @ApiProperty() subtotal: number;
}
export class InvoicePaymentResponseDto {
  @ApiProperty() id: string;
  @ApiProperty() amount: number;
  @ApiProperty({ format: 'date-time' }) paidAt: Date;
  @ApiProperty({ enum: ['cash', 'bank_transfer'] }) method: PaymentMethod;
  @ApiProperty({ type: String, nullable: true }) reference: string | null;
  @ApiProperty({ type: String, nullable: true }) note: string | null;
  @ApiProperty() recordedByName: string;
  @ApiProperty({ type: String, nullable: true }) proofName: string | null;
  @ApiProperty({ type: String, nullable: true }) reversedAt: Date | null;
  @ApiProperty({ type: String, nullable: true }) reversalReason: string | null;
}
export class InvoiceEventResponseDto {
  @ApiProperty() id: string;
  @ApiProperty() type: string;
  @ApiProperty({ type: String, nullable: true }) actorId: string | null;
  @ApiProperty({ type: Object }) details: Record<string, unknown>;
  @ApiProperty() createdAt: Date;
}
export class InvoiceDetailResponseDto extends InvoiceListResponseDto {
  @ApiProperty({ type: InvoiceSnapshotResponseDto }) snapshot: InvoiceSnapshot;
  @ApiProperty({ type: [InvoiceItemResponseDto] })
  items: InvoiceItemResponseDto[];
  @ApiProperty({ type: [InvoicePaymentResponseDto] })
  payments: InvoicePaymentResponseDto[];
  @ApiProperty({ type: [InvoiceEventResponseDto] })
  events: InvoiceEventResponseDto[];
  @ApiProperty() billingBlocked: boolean;
  @ApiProperty({ enum: ['active', 'inactive'] }) studentStatus: string;
}
export class InvoicePaymentStatusCountsDto {
  @ApiProperty() unpaid: number;
  @ApiProperty() verifying: number;
  @ApiProperty() paid: number;
  @ApiProperty() rejected: number;
  @ApiProperty() overdue: number;
}
export class InvoiceSummaryResponseDto {
  @ApiProperty({ type: InvoicePaymentStatusCountsDto })
  paymentStatusCounts: InvoicePaymentStatusCountsDto;
  @ApiProperty() totalAmount: number;
  @ApiProperty({
    description:
      'Total value of settled invoices in the selected billing period.',
  })
  paidAmount: number;
  @ApiProperty() unpaidAmount: number;
  @ApiProperty() overdueAmount: number;
  @ApiProperty() total: number;
  @ApiProperty() paid: number;
  @ApiProperty() unpaid: number;
  @ApiProperty() overdue: number;
  @ApiProperty() pending: number;
}
export class InvoiceMonthlySummaryResponseDto extends InvoiceSummaryResponseDto {
  @ApiProperty({
    description:
      'Non-reversed payments received during the selected calendar month in Asia/Jakarta, regardless of invoice billing period.',
  })
  receivedAmount: number;
}
export class InvoiceRevenueMonthDto {
  @ApiProperty({ type: 'integer', minimum: 1, maximum: 12 })
  month: number;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Total non-reversed payments received in IDR during this WIB month, or null for a future month.',
  })
  receivedAmount: number | null;
}
export class InvoiceYearlyRevenueResponseDto {
  @ApiProperty({ type: 'integer', example: 2025 })
  year: number;

  @ApiProperty({ type: [InvoiceRevenueMonthDto], minItems: 12, maxItems: 12 })
  months: InvoiceRevenueMonthDto[];
}
export class InvoiceGenerationResponseDto {
  @ApiProperty() created: number;
  @ApiProperty() skippedExisting: number;
  @ApiProperty() skippedMissingFee: number;
  @ApiPropertyOptional() period: string;
}
export class InvoiceOptionsResponseDto {
  @ApiProperty({ type: [InvoiceGroupResponseDto] }) groups: {
    id: string;
    name: string;
  }[];
}
