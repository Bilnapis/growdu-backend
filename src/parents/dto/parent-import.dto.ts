import { ApiProperty, PickType } from '@nestjs/swagger';
import { EntityStatus } from '../../common/enums/entity-status.enum.js';
import { CreateParentDto } from './parent-input.dto.js';

export class ParentImportProfileDto extends PickType(CreateParentDto, [
  'name',
  'phoneNumber',
  'contactEmail',
  'status',
] as const) {}

export class ParentImportIssueDto {
  @ApiProperty({ example: 3 })
  row: number;

  @ApiProperty({ type: String, nullable: true, example: 'Email Kontak' })
  column: string | null;

  @ApiProperty()
  message: string;
}

export class ParentImportRowDto extends PickType(CreateParentDto, [
  'name',
  'phoneNumber',
  'contactEmail',
] as const) {
  @ApiProperty()
  row: number;

  @ApiProperty({ enum: EntityStatus })
  status: EntityStatus;
}

export class ParentImportPreviewDto {
  @ApiProperty()
  totalCount: number;

  @ApiProperty()
  validCount: number;

  @ApiProperty()
  invalidCount: number;

  @ApiProperty({
    type: [ParentImportRowDto],
    description: 'First 10 valid rows.',
  })
  sample: ParentImportRowDto[];

  @ApiProperty({
    type: [ParentImportRowDto],
    description: 'All valid rows in workbook order, up to 500.',
  })
  rows: ParentImportRowDto[];

  @ApiProperty({ type: [ParentImportIssueDto] })
  issues: ParentImportIssueDto[];
}

export class ParentImportErrorDto {
  @ApiProperty()
  message: string;

  @ApiProperty({ type: ParentImportPreviewDto })
  details: ParentImportPreviewDto;
}

export class ParentImportResultDto {
  @ApiProperty()
  importedCount: number;
}
