import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager, In } from 'typeorm';
import {
  createPaginationMeta,
  PaginatedResponse,
} from '../common/dto/pagination-query.dto.js';
import { EntityStatus } from '../common/enums/entity-status.enum.js';
import { StudentResponseDto } from '../students/dto/student-response.dto.js';
import {
  ParentRelationship,
  StudentParentEntity,
} from '../students/entities/student-parent.entity.js';
import { StudentEntity } from '../students/entities/student.entity.js';
import { UsersService } from '../users/users.service.js';
import { UserRole } from '../users/entities/user.entity.js';
import { ProfileAccountsService } from '../users/profile-accounts.service.js';
import {
  CreateParentDto,
  LinkedParentStudentsQueryDto,
  ParentsQueryDto,
  UpdateMyChildDto,
  UpdateMyParentProfileDto,
  UpdateParentDto,
} from './dto/parent-input.dto.js';
import {
  LinkedParentStudentResponseDto,
  ParentChildSummaryDto,
  ParentWithStudentsResponseDto,
  ParentResponseDto,
  ParentStudentResponseDto,
} from './dto/parent-response.dto.js';
import { ParentEntity } from './entities/parent.entity.js';
import { ParentsRepository } from './repositories/parents.repository.js';

@Injectable()
export class ParentsService {
  constructor(
    private readonly parentsRepository: ParentsRepository,
    private readonly usersService: UsersService,
    private readonly profileAccountsService: ProfileAccountsService,
    private readonly dataSource: DataSource,
  ) {}

  async findAll(
    tenantId: string,
    query: ParentsQueryDto,
  ): Promise<PaginatedResponse<ParentWithStudentsResponseDto>> {
    const [parents, total] = await this.parentsRepository.findPage(
      tenantId,
      query,
    );
    const linkedStudents = await this.parentsRepository.findLinkedStudentNames(
      tenantId,
      parents.map(({ id }) => id),
    );
    const studentsByParent = new Map<string, ParentChildSummaryDto[]>();
    for (const { parentId, id, name } of linkedStudents) {
      const students = studentsByParent.get(parentId) ?? [];
      students.push({ id, name });
      studentsByParent.set(parentId, students);
    }
    return {
      data: parents.map((parent) => ({
        ...ParentResponseDto.fromEntity(parent),
        students: studentsByParent.get(parent.id) ?? [],
      })),
      meta: createPaginationMeta(query.page, query.limit, total),
    };
  }

  async findOne(
    tenantId: string,
    id: string,
  ): Promise<ParentWithStudentsResponseDto> {
    const parent = await this.findEntity(tenantId, id);
    const students = await this.parentsRepository.findLinkedStudentNames(
      tenantId,
      [id],
    );
    return {
      ...ParentResponseDto.fromEntity(parent),
      students: students.map(({ id: studentId, name }) => ({
        id: studentId,
        name,
      })),
    };
  }

  async findLinkedStudents(
    tenantId: string,
    parentId: string,
    query: LinkedParentStudentsQueryDto,
  ): Promise<PaginatedResponse<LinkedParentStudentResponseDto>> {
    await this.findEntity(tenantId, parentId);
    const [relations, total] = await this.parentsRepository.findLinkedStudents(
      tenantId,
      parentId,
      query,
    );
    return {
      data: relations.map(
        ({ student, relationship, isPrimary, accessStatus }) => ({
          id: student.id,
          studentCode: student.studentCode,
          name: student.name,
          status: student.status,
          relationship,
          isPrimary,
          accessStatus,
        }),
      ),
      meta: createPaginationMeta(query.page, query.limit, total),
    };
  }

  async findMe(tenantId: string, userId: string): Promise<ParentResponseDto> {
    return ParentResponseDto.fromEntity(
      await this.findEntityByUser(tenantId, userId),
    );
  }

  async updateMe(
    tenantId: string,
    userId: string,
    dto: UpdateMyParentProfileDto,
  ): Promise<ParentResponseDto> {
    return this.dataSource.transaction(async (manager) => {
      const parent = await this.lockActiveProfile(manager, tenantId, userId);
      manager.merge(ParentEntity, parent, dto);
      return ParentResponseDto.fromEntity(await manager.save(parent));
    });
  }

  async findMyStudents(
    tenantId: string,
    userId: string,
    includeInactive = false,
  ): Promise<ParentStudentResponseDto[]> {
    const parent = await this.findEntityByUser(tenantId, userId);
    const relations = await this.parentsRepository.findAccessibleStudents(
      tenantId,
      parent.id,
      includeInactive,
    );
    return relations.map((relation) => ({
      student: StudentResponseDto.fromEntity(relation.student),
      relationship: relation.relationship,
      isPrimary: relation.isPrimary,
      accessStatus: relation.accessStatus,
    }));
  }

  async findMyStudent(
    tenantId: string,
    userId: string,
    studentId: string,
  ): Promise<ParentStudentResponseDto> {
    const parent = await this.findEntityByUser(tenantId, userId);
    const relation = await this.parentsRepository.findAccessibleStudent(
      tenantId,
      parent.id,
      studentId,
    );
    if (!relation) {
      throw new NotFoundException('Student not found');
    }
    return {
      student: StudentResponseDto.fromEntity(relation.student),
      relationship: relation.relationship,
      isPrimary: relation.isPrimary,
      accessStatus: relation.accessStatus,
    };
  }

  async updateMyStudent(
    tenantId: string,
    userId: string,
    studentId: string,
    dto: UpdateMyChildDto,
  ): Promise<ParentStudentResponseDto> {
    return this.dataSource.transaction(async (manager) => {
      const parent = await this.lockActiveProfile(manager, tenantId, userId);
      const student = await manager.findOne(StudentEntity, {
        where: { id: studentId, tenantId, status: EntityStatus.Active },
        lock: { mode: 'pessimistic_write' },
      });
      if (!student) throw new NotFoundException('Student not found');

      const relation = await manager.findOne(StudentParentEntity, {
        where: {
          tenantId,
          studentId,
          parentId: parent.id,
          accessStatus: EntityStatus.Active,
        },
        lock: { mode: 'pessimistic_write' },
      });
      if (!relation) throw new NotFoundException('Student not found');

      manager.merge(StudentEntity, student, dto);
      return {
        student: StudentResponseDto.fromEntity(await manager.save(student)),
        relationship: relation.relationship,
        isPrimary: relation.isPrimary,
        accessStatus: relation.accessStatus,
      };
    });
  }

  async create(
    tenantId: string,
    dto: CreateParentDto,
    role: UserRole,
  ): Promise<ParentResponseDto> {
    const { studentIds, portalPassword, ...profile } = dto;
    this.requirePortalAccountAccess(role, portalPassword);
    const parent = await this.dataSource.transaction(async (manager) => {
      const saved = await manager.save(
        manager.create(ParentEntity, {
          ...profile,
          tenantId,
          userId: null,
          status: profile.status ?? EntityStatus.Active,
        }),
      );
      if (studentIds?.length)
        await this.setLinkedStudents(manager, saved, studentIds);
      if (portalPassword !== undefined) {
        await this.profileAccountsService.setParentPortalPassword(
          manager,
          saved,
          portalPassword,
        );
        return manager.save(saved);
      }
      return saved;
    });
    return ParentResponseDto.fromEntity(parent);
  }

  async update(
    tenantId: string,
    id: string,
    dto: UpdateParentDto,
    role: UserRole,
  ): Promise<ParentResponseDto> {
    const { studentIds, portalPassword, ...profile } = dto;
    this.requirePortalAccountAccess(role, portalPassword);
    const saved = await this.dataSource.transaction(async (manager) => {
      const parent = await manager.findOne(ParentEntity, {
        where: { id, tenantId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!parent) throw new NotFoundException('Parent not found');
      if (studentIds !== undefined)
        await this.setLinkedStudents(manager, parent, studentIds);
      manager.merge(ParentEntity, parent, profile);
      if (portalPassword !== undefined) {
        await this.profileAccountsService.setParentPortalPassword(
          manager,
          parent,
          portalPassword,
        );
      }
      if (
        dto.status === EntityStatus.Inactive &&
        parent.userId &&
        portalPassword === undefined
      ) {
        await this.usersService.revokeAllSessions(parent.userId, manager);
      }
      return manager.save(parent);
    });
    return ParentResponseDto.fromEntity(saved);
  }

  private requirePortalAccountAccess(
    role: UserRole,
    password: string | undefined,
  ) {
    if (password !== undefined && role !== UserRole.Owner) {
      throw new ForbiddenException(
        'Only owners can manage parent portal credentials',
      );
    }
  }

  private async setLinkedStudents(
    manager: EntityManager,
    parent: ParentEntity,
    studentIds: string[],
  ): Promise<void> {
    const scope = { tenantId: parent.tenantId, parentId: parent.id };
    const relations = manager.getRepository(StudentParentEntity);
    const existing = await relations.find({
      where: scope,
      select: { studentId: true },
    });
    const existingIds = new Set(existing.map(({ studentId }) => studentId));
    const selectedIds = new Set(studentIds);
    const removedIds = [...existingIds].filter((id) => !selectedIds.has(id));
    const addedIds = studentIds.filter((id) => !existingIds.has(id));
    const changedIds = [...removedIds, ...addedIds];
    if (changedIds.length === 0) return;

    const students = await manager
      .getRepository(StudentEntity)
      .createQueryBuilder('student')
      .select('student.id')
      .where({ tenantId: scope.tenantId, id: In(changedIds) })
      .orderBy('student.id', 'ASC')
      .setLock('pessimistic_write')
      .getMany();
    const validIds = new Set(students.map(({ id }) => id));
    if (addedIds.some((id) => !validIds.has(id))) {
      throw new NotFoundException('Selected student not found');
    }

    if (removedIds.length)
      await relations.delete({ ...scope, studentId: In(removedIds) });
    if (addedIds.length === 0) return;

    const links = await relations
      .createQueryBuilder('relation')
      .select('relation.studentId', 'studentId')
      .addSelect('relation.parentId', 'parentId')
      .where({ tenantId: scope.tenantId, studentId: In(addedIds) })
      .andWhere(
        '(relation.parentId = :parentId OR relation.isPrimary = true)',
        { parentId: parent.id },
      )
      .setLock('pessimistic_write')
      .getRawMany<{ studentId: string; parentId: string }>();
    const alreadyLinked = new Set(
      links
        .filter(({ parentId }) => parentId === parent.id)
        .map(({ studentId }) => studentId),
    );
    const withPrimary = new Set(links.map(({ studentId }) => studentId));
    const newLinks = addedIds
      .filter((id) => !alreadyLinked.has(id))
      .map((studentId) => ({
        ...scope,
        studentId,
        relationship: ParentRelationship.Guardian,
        isPrimary: !withPrimary.has(studentId),
        accessStatus: EntityStatus.Active,
      }));
    if (newLinks.length) await relations.insert(newLinks);
  }

  private async findEntity(
    tenantId: string,
    id: string,
  ): Promise<ParentEntity> {
    const parent = await this.parentsRepository.findById(id, tenantId);
    if (!parent) {
      throw new NotFoundException('Parent not found');
    }
    return parent;
  }

  private async findEntityByUser(
    tenantId: string,
    userId: string,
  ): Promise<ParentEntity> {
    const parent = await this.parentsRepository.findByUserId(userId, tenantId);
    if (!parent) {
      throw new NotFoundException('Parent profile not found');
    }
    return parent;
  }

  private async lockActiveProfile(
    manager: EntityManager,
    tenantId: string,
    userId: string,
  ): Promise<ParentEntity> {
    const profile = await manager.findOne(ParentEntity, {
      where: { tenantId, userId, status: EntityStatus.Active },
      lock: { mode: 'pessimistic_write' },
    });
    if (!profile) throw new NotFoundException('Parent profile not found');
    return profile;
  }
}
