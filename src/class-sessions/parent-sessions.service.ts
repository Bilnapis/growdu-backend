import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, In } from 'typeorm';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type.js';
import { ParentAccessService } from '../parents/parent-access.service.js';
import type { ParentSessionsQueryDto } from '../parents/dto/parent-portal-query.dto.js';
import { createPaginationMeta } from '../common/dto/pagination-query.dto.js';
import { ClassSessionEntity } from './entities/class-session.entity.js';
import { ClassSessionStudentEntity } from './entities/class-session-student.entity.js';
import { TutorEntity } from '../tutors/entities/tutor.entity.js';
import { RoomEntity } from '../rooms/entities/room.entity.js';
import type { ParentSessionResponseDto } from './dto/parent-session-response.dto.js';

@Injectable()
export class ParentSessionsService {
  constructor(
    private readonly db: DataSource,
    private readonly access: ParentAccessService,
  ) {}

  private query(user: AuthenticatedUser, ids: string[]) {
    return this.db
      .getRepository(ClassSessionEntity)
      .createQueryBuilder('s')
      .where('s.tenant_id=:tenant', { tenant: user.tenantId })
      .andWhere(
        'EXISTS (SELECT 1 FROM class_session_students r WHERE r.session_id=s.id AND r.student_id IN (:...ids))',
        { ids: ids.length ? ids : [''] },
      );
  }

  async list(user: AuthenticatedUser, q: ParentSessionsQueryDto) {
    if (q.from && q.to && q.from > q.to)
      throw new BadRequestException('Rentang tanggal tidak valid.');
    const ids = await this.access.studentIds(user, q.studentId);
    const qb = this.query(user, ids);
    if (q.from) qb.andWhere('s.session_date>=:from', { from: q.from });
    if (q.to) qb.andWhere('s.session_date<=:to', { to: q.to });
    const [rows, total] = await qb
      .orderBy('s.session_date', 'ASC')
      .addOrderBy('s.start_time', 'ASC')
      .addOrderBy('s.id', 'ASC')
      .skip((q.page - 1) * q.limit)
      .take(q.limit)
      .getManyAndCount();
    return {
      data: await this.present(user, rows, ids),
      meta: createPaginationMeta(q.page, q.limit, total),
    };
  }

  async detail(user: AuthenticatedUser, id: string) {
    const ids = await this.access.studentIds(user);
    const row = await this.query(user, ids)
      .andWhere('s.id=:id', { id })
      .getOne();
    if (!row) throw new NotFoundException('Sesi tidak ditemukan.');
    const [item] = await this.present(user, [row], ids);
    return { ...item, topic: row.topic, tutorNote: row.tutorNote };
  }

  private async present(
    user: AuthenticatedUser,
    rows: ClassSessionEntity[],
    ids: string[],
  ): Promise<ParentSessionResponseDto[]> {
    if (!rows.length) return [];
    const [rosters, tutors, rooms] = await Promise.all([
      this.db.manager.find(ClassSessionStudentEntity, {
        where: { sessionId: In(rows.map((s) => s.id)), studentId: In(ids) },
        order: { name: 'ASC' },
      }),
      this.db.manager.find(TutorEntity, {
        where: { tenantId: user.tenantId, id: In(rows.map((s) => s.tutorId)) },
        select: { id: true, name: true },
      }),
      this.db.manager.find(RoomEntity, {
        where: {
          tenantId: user.tenantId,
          id: In(rows.flatMap((s) => (s.roomId ? [s.roomId] : []))),
        },
        select: { id: true, name: true },
      }),
    ]);
    return rows.map((s) => ({
      id: s.id,
      sessionDate: s.sessionDate,
      startTime: s.startTime.slice(0, 5),
      endTime: s.endTime.slice(0, 5),
      studyGroupName: s.studyGroupName,
      subject: s.subject,
      status: s.status,
      tutorName: tutors.find((t) => t.id === s.tutorId)?.name ?? '',
      roomName: rooms.find((r) => r.id === s.roomId)?.name ?? null,
      children: rosters
        .filter((r) => r.sessionId === s.id)
        .map((r) => ({ id: r.studentId, name: r.name, attendance: r.status })),
    }));
  }
}
