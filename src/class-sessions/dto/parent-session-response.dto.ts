import { ApiProperty } from '@nestjs/swagger';

export class ParentSessionChildDto {
  @ApiProperty() id: string;
  @ApiProperty() name: string;
  @ApiProperty({
    type: String,
    nullable: true,
    enum: ['present', 'excused', 'sick', 'absent'],
  })
  attendance: string | null;
}

export class ParentSessionResponseDto {
  @ApiProperty() id: string;
  @ApiProperty() sessionDate: string;
  @ApiProperty() startTime: string;
  @ApiProperty() endTime: string;
  @ApiProperty() studyGroupName: string;
  @ApiProperty({ type: String, nullable: true }) subject: string | null;
  @ApiProperty() tutorName: string;
  @ApiProperty({ type: String, nullable: true }) roomName: string | null;
  @ApiProperty({ enum: ['scheduled', 'completed', 'cancelled'] })
  status: string;
  @ApiProperty({ type: [ParentSessionChildDto] })
  children: ParentSessionChildDto[];
}

export class ParentSessionDetailResponseDto extends ParentSessionResponseDto {
  @ApiProperty({ type: String, nullable: true }) topic: string | null;
  @ApiProperty({ type: String, nullable: true }) tutorNote: string | null;
}
