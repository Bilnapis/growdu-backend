import { ApiProperty, ApiPropertyOptional, PickType } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { RecordInvoicePaymentDto } from './invoice-input.dto.js';
import { ParentCollectionQueryDto } from '../../parents/dto/parent-portal-query.dto.js';
import type { SubmissionStatus } from '../entities/payment-submission.entity.js';

export class CreatePaymentSubmissionDto extends PickType(
  RecordInvoicePaymentDto,
  ['requestId', 'version', 'paidAt', 'reference', 'note'] as const,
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
  @ApiProperty() paidAt: Date;
  @ApiProperty({ type: String, nullable: true }) reference: string | null;
  @ApiProperty({ type: String, nullable: true }) note: string | null;
  @ApiProperty() proofName: string;
  @ApiProperty({ enum: ['pending', 'approved', 'rejected', 'cancelled'] })
  status: SubmissionStatus;
  @ApiProperty({ type: String, nullable: true }) reason: string | null;
  @ApiProperty({ type: Date, nullable: true }) reviewedAt: Date | null;
  @ApiProperty() createdAt: Date;
}
