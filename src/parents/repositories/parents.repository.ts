import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { EntityStatus } from '../../common/enums/entity-status.enum.js';
import { StudentParentEntity } from '../../students/entities/student-parent.entity.js';
import {
  LinkedParentStudentsQueryDto,
  ParentsQueryDto,
} from '../dto/parent-input.dto.js';
import type { ParentChildSummaryDto } from '../dto/parent-response.dto.js';
import { ParentEntity } from '../entities/parent.entity.js';

@Injectable()
export class ParentsRepository {
  constructor(
    @InjectRepository(ParentEntity)
    private readonly repository: Repository<ParentEntity>,
    @InjectRepository(StudentParentEntity)
    private readonly relationsRepository: Repository<StudentParentEntity>,
  ) {}

  findById(id: string, tenantId: string): Promise<ParentEntity | null> {
    return this.repository.findOne({ where: { id, tenantId } });
  }

  findByUserId(userId: string, tenantId: string): Promise<ParentEntity | null> {
    return this.repository.findOne({ where: { userId, tenantId } });
  }

  async findPage(
    tenantId: string,
    query: ParentsQueryDto,
  ): Promise<[ParentEntity[], number]> {
    const builder = this.repository
      .createQueryBuilder('parent')
      .where('parent.tenant_id = :tenantId', { tenantId });

    if (query.search) {
      builder.andWhere(
        '(parent.name LIKE :search OR parent.phone_number LIKE :search OR parent.contact_email LIKE :search)',
        { search: `%${query.search}%` },
      );
    }
    if (query.status) {
      builder.andWhere('parent.status = :status', { status: query.status });
    }

    return builder
      .orderBy('parent.created_at', 'DESC')
      .addOrderBy('parent.id', 'ASC')
      .skip((query.page - 1) * query.limit)
      .take(query.limit)
      .getManyAndCount();
  }

  findLinkedStudentNames(
    tenantId: string,
    parentIds: string[],
  ): Promise<(ParentChildSummaryDto & { parentId: string })[]> {
    if (parentIds.length === 0) return Promise.resolve([]);

    return this.relationsRepository
      .createQueryBuilder('membership')
      .innerJoin(
        'membership.student',
        'student',
        'student.tenantId = membership.tenantId',
      )
      .select('membership.parentId', 'parentId')
      .addSelect('student.id', 'id')
      .addSelect('student.name', 'name')
      .where('membership.tenantId = :tenantId', { tenantId })
      .andWhere('membership.parentId IN (:...parentIds)', { parentIds })
      .orderBy('student.name', 'ASC')
      .addOrderBy('student.id', 'ASC')
      .getRawMany<ParentChildSummaryDto & { parentId: string }>();
  }

  findLinkedStudents(
    tenantId: string,
    parentId: string,
    { page, limit }: LinkedParentStudentsQueryDto,
  ): Promise<[StudentParentEntity[], number]> {
    return this.relationsRepository.findAndCount({
      where: { tenantId, parentId, student: { tenantId } },
      relations: { student: true },
      select: {
        studentId: true,
        parentId: true,
        relationship: true,
        isPrimary: true,
        accessStatus: true,
        student: { id: true, studentCode: true, name: true, status: true },
      },
      order: { isPrimary: 'DESC', student: { name: 'ASC', id: 'ASC' } },
      skip: (page - 1) * limit,
      take: limit,
    });
  }

  findAccessibleStudents(
    tenantId: string,
    parentId: string,
    includeInactive = false,
  ): Promise<StudentParentEntity[]> {
    return this.relationsRepository.find({
      where: {
        tenantId,
        parentId,
        accessStatus: EntityStatus.Active,
        student: {
          tenantId,
          ...(includeInactive ? {} : { status: EntityStatus.Active }),
        },
      },
      relations: { student: true },
      order: { isPrimary: 'DESC', createdAt: 'ASC' },
    });
  }

  findAccessibleStudent(
    tenantId: string,
    parentId: string,
    studentId: string,
  ): Promise<StudentParentEntity | null> {
    return this.relationsRepository.findOne({
      where: {
        tenantId,
        parentId,
        studentId,
        accessStatus: EntityStatus.Active,
        student: { tenantId, status: EntityStatus.Active },
      },
      relations: { student: true },
    });
  }
}
