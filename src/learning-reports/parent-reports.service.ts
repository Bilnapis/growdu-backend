import { Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, In } from 'typeorm';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type.js';
import { ParentAccessService } from '../parents/parent-access.service.js';
import type { ParentReportsQueryDto } from '../parents/dto/parent-portal-query.dto.js';
import { createPaginationMeta } from '../common/dto/pagination-query.dto.js';
import { StudentEntity } from '../students/entities/student.entity.js';
import {
  LearningReportEntity,
  LearningReportRevisionEntity,
  LearningReportStudentNoteEntity,
} from './entities/learning-report.entity.js';
import { attendance, shiftMonth, studentProjection } from './report-rules.js';
import type {
  ParentReportDetailDto,
  ParentReportListDto,
} from './dto/parent-report-response.dto.js';

const containsChild =
  "JSON_CONTAINS(JSON_EXTRACT(rev.snapshot,'$.sessions[*].students[*].id'),JSON_QUOTE(child.id))";

@Injectable()
export class ParentReportsService {
  constructor(
    private readonly db: DataSource,
    private readonly access: ParentAccessService,
  ) {}

  async list(user: AuthenticatedUser, q: ParentReportsQueryDto) {
    const ids = await this.access.studentIds(user, q.studentId);
    const qb = this.db
      .getRepository(LearningReportEntity)
      .createQueryBuilder('r')
      .innerJoin(
        LearningReportRevisionEntity,
        'rev',
        'rev.id=r.published_revision_id AND rev.published_at IS NOT NULL',
      )
      .innerJoin(
        StudentEntity,
        'child',
        `child.tenant_id=r.tenant_id AND child.id IN (:...ids) AND ${containsChild}`,
        { ids: ids.length ? ids : [''] },
      )
      .where('r.tenant_id=:tenant', { tenant: user.tenantId })
      .select('child.id', 'studentId')
      .addSelect('child.name', 'studentName')
      .addSelect('r.study_group_id', 'groupId')
      .addSelect('r.period', 'period')
      .addSelect(
        "MAX(JSON_UNQUOTE(JSON_EXTRACT(rev.snapshot,'$.groupName')))",
        'groupName',
      )
      .addSelect('COUNT(DISTINCT r.tutor_id)', 'published')
      .addSelect(
        `(SELECT COUNT(*) FROM tutors t WHERE t.tenant_id=r.tenant_id AND (
        EXISTS (SELECT 1 FROM class_sessions cs JOIN class_session_students roster ON roster.session_id=cs.id
          WHERE cs.tenant_id=r.tenant_id AND cs.study_group_id=r.study_group_id AND cs.tutor_id=t.id
          AND cs.session_date>=CONCAT(r.period, '-01')
          AND cs.session_date<DATE_ADD(CONCAT(r.period, '-01'), INTERVAL 1 MONTH)
          AND cs.status<>'cancelled' AND roster.student_id=child.id)
        OR EXISTS (SELECT 1 FROM learning_reports lr JOIN learning_report_revisions pr ON pr.id=lr.published_revision_id
          WHERE lr.tenant_id=r.tenant_id AND lr.study_group_id=r.study_group_id AND lr.period=r.period AND lr.tutor_id=t.id
          AND pr.published_at IS NOT NULL AND JSON_CONTAINS(JSON_EXTRACT(pr.snapshot,'$.sessions[*].students[*].id'),JSON_QUOTE(child.id)))))`,
        'required',
      )
      .groupBy('child.id')
      .addGroupBy('child.name')
      .addGroupBy('r.study_group_id')
      .addGroupBy('r.tenant_id')
      .addGroupBy('r.period');
    if (q.period) qb.andWhere('r.period=:period', { period: q.period });
    const count = await this.db
      .createQueryBuilder()
      .select('COUNT(*)', 'total')
      .from('(' + qb.getQuery() + ')', 'reports')
      .setParameters(qb.getParameters())
      .getRawOne<{ total: string }>();
    const rows = await qb
      .orderBy('r.period', 'DESC')
      .addOrderBy('child.name', 'ASC')
      .addOrderBy('r.study_group_id', 'ASC')
      .addOrderBy('child.id', 'ASC')
      .offset((q.page - 1) * q.limit)
      .limit(q.limit)
      .getRawMany<{
        studentId: string;
        studentName: string;
        groupId: string;
        groupName: string;
        period: string;
        published: string;
        required: string;
      }>();
    const data: ParentReportListDto[] = rows.map((r) => ({
      ...r,
      published: Number(r.published),
      required: Number(r.required),
      status:
        Number(r.published) >= Number(r.required)
          ? 'published'
          : 'partially_published',
    }));
    return {
      data,
      meta: createPaginationMeta(q.page, q.limit, Number(count?.total ?? 0)),
    };
  }

  async detail(
    user: AuthenticatedUser,
    studentId: string,
    groupId: string,
    period: string,
  ): Promise<ParentReportDetailDto> {
    const { student } = await this.access.requireStudent(user, studentId);
    const reports = await this.db
      .getRepository(LearningReportEntity)
      .createQueryBuilder('r')
      .innerJoin(
        LearningReportRevisionEntity,
        'rev',
        'rev.id=r.published_revision_id AND rev.published_at IS NOT NULL',
      )
      .where(
        'r.tenant_id=:tenant AND r.study_group_id=:groupId AND r.period=:period',
        { tenant: user.tenantId, groupId, period },
      )
      .andWhere(
        "JSON_CONTAINS(JSON_EXTRACT(rev.snapshot,'$.sessions[*].students[*].id'),JSON_QUOTE(:studentId))",
        { studentId },
      )
      .orderBy('r.tutor_id', 'ASC')
      .getMany();
    const revisionIds = reports.flatMap((r) =>
      r.publishedRevisionId ? [r.publishedRevisionId] : [],
    );
    if (!revisionIds.length)
      throw new NotFoundException('Belum ada laporan terbit untuk anak ini.');
    const [revisions, notes, assigned] = await Promise.all([
      this.db.manager.find(LearningReportRevisionEntity, {
        where: { id: In(revisionIds) },
      }),
      this.db.manager.find(LearningReportStudentNoteEntity, {
        where: { revisionId: In(revisionIds), studentId },
      }),
      this.db
        .createQueryBuilder()
        .select('DISTINCT cs.tutor_id', 'id')
        .from('class_sessions', 'cs')
        .innerJoin(
          'class_session_students',
          'roster',
          'roster.session_id=cs.id AND roster.student_id=:studentId',
          { studentId },
        )
        .where(
          "cs.tenant_id=:tenant AND cs.study_group_id=:groupId AND cs.session_date>=:start AND cs.session_date<:end AND cs.status<>'cancelled'",
          {
            tenant: user.tenantId,
            groupId,
            start: period + '-01',
            end: shiftMonth(period, 1) + '-01',
          },
        )
        .getRawMany<{ id: string }>(),
    ]);
    const contributions = reports.flatMap((r) => {
      const rev = revisions.find((v) => v.id === r.publishedRevisionId);
      if (!rev?.snapshot || !rev.publishedAt) return [];
      const projected = studentProjection(
        rev.snapshot,
        notes.filter((n) => n.revisionId === rev.id),
        studentId,
      );
      return [
        {
          tutorId: r.tutorId,
          published: {
            id: rev.id,
            number: rev.number,
            content: rev.content,
            snapshot: projected.snapshot,
            notes: projected.notes,
            publishedAt: rev.publishedAt,
          },
          attendance: attendance(projected.snapshot.sessions),
        },
      ];
    });
    const first = contributions[0];
    if (!first)
      throw new NotFoundException('Belum ada laporan terbit untuk anak ini.');
    const required = new Set([
      ...assigned.map((t) => t.id),
      ...reports.map((r) => r.tutorId),
    ]).size;
    return {
      studentId,
      studentName: student.name,
      groupId,
      groupName: first.published.snapshot.groupName,
      period,
      published: contributions.length,
      required,
      status:
        contributions.length >= required ? 'published' : 'partially_published',
      contributions,
    };
  }
}
