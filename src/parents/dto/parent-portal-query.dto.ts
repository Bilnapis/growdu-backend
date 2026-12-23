import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsISO8601,
  IsOptional,
  IsUUID,
  Matches,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto.js';
import {
  invoicePaymentStatuses,
  type InvoicePaymentStatus,
} from '../../invoices/invoice-payment-status.js';

export class MyStudentsQueryDto {
  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @Transform(({ obj }: { obj: Record<string, unknown> }) =>
    obj.includeInactive === 'true'
      ? true
      : obj.includeInactive === 'false'
        ? false
        : obj.includeInactive,
  )
  @IsBoolean()
  includeInactive = false;
}

export class ParentCollectionQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  studentId?: string;
}

export class ParentSessionsQueryDto extends ParentCollectionQueryDto {
  @ApiPropertyOptional({ format: 'date' })
  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  from?: string;
  @ApiPropertyOptional({ format: 'date' })
  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  to?: string;
}

export class ParentReportPeriodDto {
  @ApiProperty({ example: '2026-12' })
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/)
  period: string;
}

export class ParentReportsQueryDto extends ParentCollectionQueryDto {
  @ApiPropertyOptional({
    example: '2026-12',
    description: 'Omit to list all periods',
  })
  @IsOptional()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/)
  period?: string;
}

export class ParentInvoicesQueryDto extends ParentCollectionQueryDto {
  @ApiPropertyOptional({ example: '2026-12' })
  @IsOptional()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/)
  period?: string;
  @ApiPropertyOptional({ enum: ['paid', 'unpaid', 'overdue'] })
  @IsOptional()
  @IsIn(['paid', 'unpaid', 'overdue'])
  status?: 'paid' | 'unpaid' | 'overdue';
  @ApiPropertyOptional({ enum: invoicePaymentStatuses })
  @IsOptional()
  @IsIn(invoicePaymentStatuses)
  paymentStatus?: InvoicePaymentStatus;
}
