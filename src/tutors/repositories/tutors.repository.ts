import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { StudyGroupScheduleEntity } from '../../study-groups/entities/study-group-schedule.entity.js';
import { latestStudyGroupConfigurationId } from '../../study-groups/repositories/latest-study-group-configuration.js';
import { TutorsQueryDto } from '../dto/tutor-input.dto.js';
import { TutorEntity } from '../entities/tutor.entity.js';

@Injectable()
export class TutorsRepository {
  constructor(
    @InjectRepository(TutorEntity)
    private readonly repository: Repository<TutorEntity>,
  ) {}

  create(input: Partial<TutorEntity>): TutorEntity {
    return this.repository.create(input);
  }

  save(tutor: TutorEntity): Promise<TutorEntity> {
    return this.repository.save(tutor);
  }

  findById(id: string, tenantId: string): Promise<TutorEntity | null> {
    return this.repository.findOne({ where: { id, tenantId } });
  }

  findByUserId(userId: string, tenantId: string): Promise<TutorEntity | null> {
    return this.repository.findOne({ where: { userId, tenantId } });
  }

  async findPage(
    tenantId: string,
    query: TutorsQueryDto,
  ): Promise<[TutorEntity[], number]> {
    const builder = this.repository
      .createQueryBuilder('tutor')
      .where('tutor.tenant_id = :tenantId', { tenantId });

    if (query.search) {
      builder.andWhere(
        '(tutor.name LIKE :search OR tutor.phone_number LIKE :search)',
        { search: `%${query.search}%` },
      );
    }
    if (query.status) {
      builder.andWhere('tutor.status = :status', { status: query.status });
    }

    return builder
      .orderBy('tutor.created_at', 'DESC')
      .skip((query.page - 1) * query.limit)
      .take(query.limit)
      .getManyAndCount();
  }

  async findStudyGroupsByTutorIds(tenantId: string, tutorIds: string[]) {
    const groupsByTutor = new Map<string, { id: string; name: string }[]>();
    if (tutorIds.length === 0) return groupsByTutor;

    const rows = await this.repository.manager
      .createQueryBuilder(StudyGroupScheduleEntity, 'schedule')
      .innerJoin(
        'schedule.studyGroup',
        'studyGroup',
        'studyGroup.tenant_id = schedule.tenant_id',
      )
      .where('schedule.tenant_id = :tenantId', { tenantId })
      .andWhere('schedule.tutor_id IN (:...tutorIds)', { tutorIds })
      .andWhere(
        `schedule.configuration_id <=> ${latestStudyGroupConfigurationId('studyGroup')}`,
      )
      .select('schedule.tutor_id', 'tutorId')
      .addSelect('studyGroup.id', 'id')
      .addSelect('studyGroup.name', 'name')
      .distinct(true)
      .orderBy('studyGroup.name', 'ASC')
      .addOrderBy('studyGroup.id', 'ASC')
      .getRawMany<{ tutorId: string; id: string; name: string }>();

    for (const { tutorId, id, name } of rows) {
      const groups = groupsByTutor.get(tutorId);
      if (groups) groups.push({ id, name });
      else groupsByTutor.set(tutorId, [{ id, name }]);
    }

    return groupsByTutor;
  }
}
