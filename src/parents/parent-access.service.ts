import { Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type.js';
import { ParentEntity } from './entities/parent.entity.js';
import { StudentParentEntity } from '../students/entities/student-parent.entity.js';
import { EntityStatus } from '../common/enums/entity-status.enum.js';

@Injectable()
export class ParentAccessService {
  constructor(private readonly db: DataSource) {}

  async students(
    user: AuthenticatedUser,
    manager: EntityManager = this.db.manager,
  ) {
    const parent = await manager.findOneBy(ParentEntity, {
      tenantId: user.tenantId,
      userId: user.id,
      status: EntityStatus.Active,
    });
    if (!parent)
      throw new NotFoundException('Profil orang tua tidak ditemukan.');
    const relations = await manager.find(StudentParentEntity, {
      where: {
        tenantId: user.tenantId,
        parentId: parent.id,
        accessStatus: EntityStatus.Active,
      },
      relations: { student: true },
      order: { createdAt: 'ASC' },
    });
    return {
      parent,
      students: relations
        .filter((r) => r.student.tenantId === user.tenantId)
        .map((r) => r.student),
    };
  }

  async requireStudent(
    user: AuthenticatedUser,
    studentId: string,
    manager?: EntityManager,
  ) {
    const scope = await this.students(user, manager);
    const student = scope.students.find((s) => s.id === studentId);
    if (!student) throw new NotFoundException('Siswa tidak ditemukan.');
    return { parent: scope.parent, student };
  }

  async studentIds(user: AuthenticatedUser, studentId?: string) {
    const { students } = await this.students(user);
    if (studentId && !students.some((s) => s.id === studentId))
      throw new NotFoundException('Siswa tidak ditemukan.');
    return studentId ? [studentId] : students.map((s) => s.id);
  }
}
