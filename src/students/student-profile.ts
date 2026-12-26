import { EntityStatus } from '../common/enums/entity-status.enum.js';
import type { CreateStudentDto } from './dto/student-input.dto.js';

export function newStudentProfile(tenantId: string, dto: CreateStudentDto) {
  const status = dto.status ?? EntityStatus.Active;
  return {
    tenantId,
    studentCode: dto.studentCode,
    name: dto.name,
    gender: dto.gender,
    educationLevel: dto.educationLevel,
    school: dto.school,
    phoneNumber: dto.phoneNumber ?? null,
    address: dto.address,
    status,
    administrativeStatus: status,
  };
}
