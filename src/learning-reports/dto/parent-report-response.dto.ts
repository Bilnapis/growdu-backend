import { ApiProperty } from '@nestjs/swagger';
import {
  ReportAttendanceDto,
  ReportRevisionDto,
} from './report-response.dto.js';

export class ParentReportListDto {
  @ApiProperty() studentId: string;
  @ApiProperty() studentName: string;
  @ApiProperty() groupId: string;
  @ApiProperty() groupName: string;
  @ApiProperty() period: string;
  @ApiProperty() published: number;
  @ApiProperty() required: number;
  @ApiProperty({ enum: ['published', 'partially_published'] }) status:
    'published' | 'partially_published';
}
export class ParentReportContributionDto {
  @ApiProperty() tutorId: string;
  @ApiProperty({ type: ReportRevisionDto }) published: ReportRevisionDto;
  @ApiProperty({ type: ReportAttendanceDto }) attendance: ReportAttendanceDto;
}
export class ParentReportDetailDto extends ParentReportListDto {
  @ApiProperty({ type: [ParentReportContributionDto] })
  contributions: ParentReportContributionDto[];
}
