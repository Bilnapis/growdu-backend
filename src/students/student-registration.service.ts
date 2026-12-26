import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { ConfigurationsService } from '../class-sessions/configurations.service.js';
import { ClassSessionsService } from '../class-sessions/class-sessions.service.js';
import { isDuplicateEntryError } from '../common/database/database-error.util.js';
import { EntityStatus } from '../common/enums/entity-status.enum.js';
import { PasswordHashService } from '../common/security/password-hash.service.js';
import { ParentEntity } from '../parents/entities/parent.entity.js';
import { UserEntity, UserRole } from '../users/entities/user.entity.js';
import {
  CreateStudentRegistrationDto,
  StudentParentSource,
  UpdateRegisteredParentDto,
  UpdateStudentRegistrationDto,
} from './dto/student-registration-input.dto.js';
import {
  StudentRegistrationResponseDto,
  UpdatedStudentRegistrationResponseDto,
} from './dto/student-registration-response.dto.js';
import { StudentResponseDto } from './dto/student-response.dto.js';
import {
  ParentRelationship,
  StudentParentEntity,
} from './entities/student-parent.entity.js';
import { StudentEntity } from './entities/student.entity.js';
import { setAdministrativeStatus } from './student-status.js';
import { setStudentMonthlyFee } from './student-billing.js';

@Injectable()
export class StudentRegistrationService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly passwordHashService: PasswordHashService,
    private readonly configurations: ConfigurationsService,
    private readonly sessions: ClassSessionsService,
  ) {}

  async create(
    tenantId: string,
    dto: CreateStudentRegistrationDto,
  ): Promise<StudentRegistrationResponseDto> {
    const passwordHash = dto.newParent
      ? await this.passwordHashService.hash(dto.newParent.password)
      : null;

    try {
      return await this.dataSource.transaction(async (manager) => {
        // Match scheduling writes: acquire the tenant lock before inserting related rows.
        if (dto.studyGroupId) await this.sessions.lockTenant(manager, tenantId);
        let parent: ParentEntity;

        if (dto.parentSource === StudentParentSource.New) {
          const input = dto.newParent;
          if (!input || !passwordHash) {
            throw new ConflictException('New parent data is required');
          }

          const email = input.email.trim().toLowerCase();
          const existingUser = await manager.findOne(UserEntity, {
            where: { email },
          });
          if (existingUser) {
            throw new ConflictException('Email is already registered');
          }

          const user = await manager.save(
            manager.create(UserEntity, {
              tenantId,
              email,
              passwordHash,
              role: UserRole.Parent,
              status: EntityStatus.Active,
              lastLoginAt: null,
            }),
          );
          parent = await manager.save(
            manager.create(ParentEntity, {
              tenantId,
              userId: user.id,
              name: input.name.trim(),
              phoneNumber: input.phoneNumber.trim(),
              contactEmail: email,
              status: EntityStatus.Active,
            }),
          );
        } else {
          const existingParent = await manager.findOne(ParentEntity, {
            where: {
              id: dto.parentId,
              tenantId,
              status: EntityStatus.Active,
            },
            lock: { mode: 'pessimistic_write' },
          });
          if (!existingParent) {
            throw new NotFoundException('Active parent not found');
          }
          parent = existingParent;
        }

        const newStudent = manager.create(StudentEntity, {
          tenantId,
          studentCode: `STD-${randomUUID().slice(0, 8).toUpperCase()}`,
          name: dto.name.trim(),
          gender: dto.gender,
          educationLevel: dto.educationLevel.trim(),
          school: dto.school.trim(),
          phoneNumber: dto.phoneNumber?.trim() || null,
          address: dto.address.trim(),
          status: dto.status ?? EntityStatus.Active,
          administrativeStatus: dto.status ?? EntityStatus.Active,
        });
        setStudentMonthlyFee(newStudent, dto.monthlyFee ?? null);
        const student = await manager.save(newStudent);

        if (dto.studyGroupId) {
          await this.configurations.enrollNewStudent(
            manager,
            student,
            dto.studyGroupId,
          );
        }

        await manager.save(
          manager.create(StudentParentEntity, {
            tenantId,
            studentId: student.id,
            parentId: parent.id,
            relationship: dto.relationship ?? ParentRelationship.Guardian,
            isPrimary: true,
            accessStatus: EntityStatus.Active,
          }),
        );

        return {
          student: StudentResponseDto.fromEntity(student),
          parentId: parent.id,
        };
      });
    } catch (error: unknown) {
      if (isDuplicateEntryError(error)) {
        throw new ConflictException(
          'Student code, parent profile, or email already exists',
        );
      }
      throw error;
    }
  }

  async update(
    tenantId: string,
    studentId: string,
    dto: UpdateStudentRegistrationDto,
  ): Promise<UpdatedStudentRegistrationResponseDto> {
    const {
      parent: parentInput,
      parentId,
      status,
      monthlyFee,
      ...identity
    } = dto;
    if (parentInput && parentId) {
      throw new BadRequestException('Provide either parent or parentId');
    }

    try {
      return await this.dataSource.transaction(async (manager) => {
        // Parent portal writes also lock the selected parent before the student.
        const selectedParent = parentId
          ? await manager.findOne(ParentEntity, {
              where: { id: parentId, tenantId, status: EntityStatus.Active },
              lock: { mode: 'pessimistic_write' },
            })
          : null;
        if (parentId && !selectedParent) {
          throw new NotFoundException('Active parent not found');
        }

        const student = await manager.findOne(StudentEntity, {
          where: { id: studentId, tenantId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!student) throw new NotFoundException('Student not found');

        const relation = await manager.findOne(StudentParentEntity, {
          where: { studentId, tenantId, isPrimary: true },
          lock: { mode: 'pessimistic_write' },
        });
        Object.assign(student, identity);
        if (status !== undefined) setAdministrativeStatus(student, status);
        if (monthlyFee !== undefined) setStudentMonthlyFee(student, monthlyFee);
        if (parentInput) {
          if (!relation) {
            throw new NotFoundException('Primary parent not found');
          }
          await this.updateParentProfile(manager, relation, parentInput);
        }
        if (selectedParent && selectedParent.id !== relation?.parentId) {
          await this.replacePrimaryParent(
            manager,
            student,
            relation,
            selectedParent,
          );
        }

        const savedStudent = await manager.save(student);
        return {
          student: StudentResponseDto.fromEntity(savedStudent),
          parentId: selectedParent?.id ?? relation?.parentId ?? null,
        };
      });
    } catch (error: unknown) {
      if (isDuplicateEntryError(error)) {
        throw new ConflictException(
          parentId
            ? 'Parent is already linked to this student'
            : 'Email is already registered',
        );
      }
      throw error;
    }
  }

  private async updateParentProfile(
    manager: EntityManager,
    relation: StudentParentEntity,
    input: UpdateRegisteredParentDto,
  ): Promise<void> {
    const { tenantId, parentId } = relation;
    const parent = await manager.findOne(ParentEntity, {
      where: { id: parentId, tenantId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!parent) throw new NotFoundException('Parent not found');

    parent.name = input.name;
    parent.phoneNumber = input.phoneNumber;
    parent.contactEmail = input.email;
    if (parent.userId) {
      const conflictingUser = await manager.findOne(UserEntity, {
        where: { email: input.email },
      });
      if (conflictingUser && conflictingUser.id !== parent.userId) {
        throw new ConflictException('Email is already registered');
      }
      const user = await manager.findOne(UserEntity, {
        where: { id: parent.userId, tenantId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!user) throw new NotFoundException('Parent account not found');
      user.email = input.email;
      await manager.save(user);
    }
    await manager.save(parent);
  }

  private async replacePrimaryParent(
    manager: EntityManager,
    student: StudentEntity,
    previous: StudentParentEntity | null,
    parent: ParentEntity,
  ): Promise<void> {
    const where = {
      tenantId: student.tenantId,
      studentId: student.id,
      parentId: parent.id,
    };
    const selected =
      (await manager.findOne(StudentParentEntity, {
        where,
        lock: { mode: 'pessimistic_write' },
      })) ??
      manager.create(StudentParentEntity, {
        ...where,
        relationship: ParentRelationship.Guardian,
      });

    if (previous) {
      previous.isPrimary = false;
      previous.accessStatus = EntityStatus.Inactive;
      await manager.save(previous);
    }
    selected.isPrimary = true;
    selected.accessStatus = EntityStatus.Active;
    await manager.save(selected);
  }
}
