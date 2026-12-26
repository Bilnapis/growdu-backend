import { ApiProperty } from '@nestjs/swagger';
import { StudentResponseDto } from './student-response.dto.js';

export class StudentRegistrationResponseDto {
  @ApiProperty({ type: StudentResponseDto })
  student: StudentResponseDto;

  @ApiProperty({ format: 'uuid' })
  parentId: string;
}

export class UpdatedStudentRegistrationResponseDto {
  @ApiProperty({ type: StudentResponseDto })
  student: StudentResponseDto;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  parentId: string | null;
}
