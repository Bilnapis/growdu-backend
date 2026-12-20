import {
  ApiProperty,
  ApiPropertyOptional,
  IntersectionType,
  PartialType,
  PickType,
} from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { RecordInvoicePaymentDto } from './invoice-input.dto.js';
import { ParentCollectionQueryDto } from '../../parents/dto/parent-portal-query.dto.js';
import type { SubmissionStatus } from '../entities/payment-submission.entity.js';

// Accept optional legacy fields for older clients; submission time comes from
// the server and reference/note are no longer recorded for parent submissions.
export class CreatePaymentSubmissionDto extends IntersectionType(
  PickType(RecordInvoicePaymentDto, ['requestId', 'version'] as const),
  PartialType(
    PickType(RecordInvoicePaymentDto, ['paidAt', 'reference', 'note'] as const),
  ),
) {}

export class SubmissionQueryDto extends ParentCollectionQueryDto {
  @ApiPropertyOptional({
    enum: ['pending', 'approved', 'rejected', 'cancelled'],
  })
  @IsOptional()
  @IsIn(['pending', 'approved', 'rejected', 'cancelled'])
  status?: SubmissionStatus;
}

export class PaymentSubmissionResponseDto {
  @ApiProperty() id: string;
  @ApiProperty() invoiceId: string;
  @ApiProperty() invoiceNumber: string;
  @ApiProperty() studentId: string;
  @ApiProperty() studentName: string;
  @ApiProperty() amount: number;
  @ApiProperty({ description: 'Waktu pengiriman bukti yang dicatat server.' })
  paidAt: Date;
  @ApiProperty({ type: String, nullable: true }) reference: string | null;
  @ApiProperty({ type: String, nullable: true }) note: string | null;
  @ApiProperty() proofName: string;
  @ApiProperty({ enum: ['pending', 'approved', 'rejected', 'cancelled'] })
  status: SubmissionStatus;
  @ApiProperty({ type: String, nullable: true }) reason: string | null;
  @ApiProperty({ type: Date, nullable: true }) reviewedAt: Date | null;
  @ApiProperty() createdAt: Date;
}
