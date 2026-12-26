import { ApiProperty } from '@nestjs/swagger';
import { StudentGender } from '../entities/student.entity.js';
import { StudentStudyGroupResponseDto } from './student-response.dto.js';

export class TutorStudentResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  school: string;

  @ApiProperty()
  educationLevel: string;

  @ApiProperty({ type: [StudentStudyGroupResponseDto] })
  studyGroups: StudentStudyGroupResponseDto[];
}

export class TutorStudentDetailResponseDto extends TutorStudentResponseDto {
  @ApiProperty({ enum: StudentGender })
  gender: StudentGender;
}
