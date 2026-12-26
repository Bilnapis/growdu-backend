import { ApiProperty, OmitType } from '@nestjs/swagger';
import { EntityStatus } from '../../common/enums/entity-status.enum.js';
import { StudentGender } from '../entities/student.entity.js';
import { CreateStudentDto } from './student-input.dto.js';

export class StudentImportProfileDto extends OmitType(CreateStudentDto, [
  'studentCode',
] as const) {}

export class StudentImportIssueDto {
  @ApiProperty({ example: 3 })
  row: number;

  @ApiProperty({ type: String, nullable: true, example: 'Nomor HP' })
  column: string | null;

  @ApiProperty()
  message: string;
}

export class StudentImportSampleDto {
  @ApiProperty()
  row: number;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: StudentGender })
  gender: StudentGender;

  @ApiProperty()
  school: string;

  @ApiProperty()
  educationLevel: string;

  @ApiProperty()
  address: string;

  @ApiProperty({ type: String, nullable: true })
  phoneNumber: string | null;

  @ApiProperty({ enum: EntityStatus })
  status: EntityStatus;
}

export class StudentImportPreviewDto {
  @ApiProperty()
  totalCount: number;

  @ApiProperty()
  validCount: number;

  @ApiProperty()
  invalidCount: number;

  @ApiProperty({
    type: [StudentImportSampleDto],
    description: 'First 10 valid rows.',
  })
  sample: StudentImportSampleDto[];

  @ApiProperty({
    type: [StudentImportSampleDto],
    description: 'All valid rows in workbook order, up to 500.',
  })
  rows: StudentImportSampleDto[];

  @ApiProperty({ type: [StudentImportIssueDto] })
  issues: StudentImportIssueDto[];
}

export class StudentImportErrorDto {
  @ApiProperty()
  message: string;

  @ApiProperty({ type: StudentImportPreviewDto })
  details: StudentImportPreviewDto;
}

export class StudentImportResultDto {
  @ApiProperty()
  importedCount: number;
}
