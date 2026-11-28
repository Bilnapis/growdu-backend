import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';

export class MonthlySummaryQueryDto {
  @ApiProperty({
    example: '2026-11',
    pattern: '^[1-9]\\d{3}-(0[1-9]|1[0-2])$',
    description: 'Current or past calendar month in Asia/Jakarta.',
  })
  @Matches(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/)
  month: string;
}

export class MonthlyCountResponseDto {
  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Count at month end in Asia/Jakarta, or the live count for the current month. Null when historical tracking is unavailable.',
  })
  count: number | null;

  @ApiProperty({ type: Number, nullable: true })
  previousMonthCount: number | null;
}
