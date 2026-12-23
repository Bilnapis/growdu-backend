import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { EntityStatus } from '../../src/common/enums/entity-status.enum.js';
import type { TenantEntity } from '../../src/tenants/entities/tenant.entity.js';
import type { StudentEntity } from '../../src/students/entities/student.entity.js';
import { TutorEntity } from '../../src/tutors/entities/tutor.entity.js';
import { ClassSessionEntity } from '../../src/class-sessions/entities/class-session.entity.js';
import { ClassSessionStudentEntity } from '../../src/class-sessions/entities/class-session-student.entity.js';
import {
  LearningReportEntity,
  LearningReportRevisionEntity,
  LearningReportStudentNoteEntity,
} from '../../src/learning-reports/entities/learning-report.entity.js';
import type { ReportSnapshot } from '../../src/learning-reports/report-types.js';

export async function createParentReportFixture(
  db: DataSource,
  f: { tenant: TenantEntity; children: StudentEntity[] },
) {
  const groupId = randomUUID(),
    config = randomUUID(),
    rule = randomUUID();
  await db.query('INSERT INTO study_groups(id,tenant_id,name) VALUES (?,?,?)', [
    groupId,
    f.tenant.id,
    'Math',
  ]);
  await db.query(
    "INSERT INTO study_group_configurations(id,tenant_id,study_group_id,effective_from,effective_until) VALUES (?,?,?,'2020-01-01','2020-01-31')",
    [config, f.tenant.id, groupId],
  );
  const tutors: TutorEntity[] = [];
  for (let index = 0; index < 2; index++)
    tutors.push(
      await db.manager.save(TutorEntity, {
        tenantId: f.tenant.id,
        userId: null,
        name: 'Teacher ' + index,
        phoneNumber: '081234567890',
        email: `teacher-${randomUUID()}@example.com`,
        sessionRate: '50000',
        status: EntityStatus.Active,
      }),
    );
  await db.query(
    "INSERT INTO study_group_schedules(id,tenant_id,study_group_id,tutor_id,day_of_week,start_time,end_time,sort_order,configuration_id,series_id) VALUES (?,?,?,?,1,'08:00','09:00',0,?,?)",
    [rule, f.tenant.id, groupId, tutors[0].id, config, rule],
  );
  const sessions: ClassSessionEntity[] = [];
  for (const t of tutors) {
    const session = await db.manager.save(ClassSessionEntity, {
      tenantId: f.tenant.id,
      studyGroupId: groupId,
      configurationId: config,
      scheduleRuleId: rule,
      seriesId: randomUUID(),
      sessionDate: '2020-01-06',
      occurrenceDate: '2020-01-06',
      startTime: '08:00',
      endTime: '09:00',
      tutorId: t.id,
      roomId: null,
      studyGroupName: 'Math',
      subject: 'Algebra',
      status: 'completed',
      topic: 'Aljabar',
      tutorNote: 'Latihan persamaan linear',
      version: 1,
    });
    sessions.push(session);
    for (const c of f.children)
      await db.manager.save(ClassSessionStudentEntity, {
        sessionId: session.id,
        studentId: c.id,
        name: c.name,
        school: c.school,
        educationLevel: c.educationLevel,
        status: 'present',
        note: 'PRIVATE SESSION NOTE',
      });
  }
  async function publish(tutorIndex: number, period = '2020-01') {
    const report = await db.manager.save(LearningReportEntity, {
      tenantId: f.tenant.id,
      studyGroupId: groupId,
      period,
      tutorId: tutors[tutorIndex].id,
      draftRevisionId: null,
      publishedRevisionId: null,
      version: 1,
    });
    const snapshot: ReportSnapshot = {
      tenantName: f.tenant.name,
      groupName: 'Math',
      tutorName: tutors[tutorIndex].name,
      subject: 'Algebra',
      sessions: [
        {
          id: sessions[tutorIndex].id,
          version: 1,
          date: '2020-01-06',
          status: 'completed',
          students: f.children.map((c) => ({
            id: c.id,
            name: c.name,
            school: c.school,
            educationLevel: c.educationLevel,
            status: 'present',
          })),
        },
      ],
    };
    const published = await db.manager.save(LearningReportRevisionEntity, {
      reportId: report.id,
      number: 1,
      content: {
        material: 'Published material',
        progress: 'Good',
        followUp: 'Practice',
        parentNote: 'Thank you',
      },
      snapshot,
      publishedAt: new Date(),
    });
    const draft = await db.manager.save(LearningReportRevisionEntity, {
      reportId: report.id,
      number: 2,
      content: {
        material: 'SECRET DRAFT',
        progress: '',
        followUp: '',
        parentNote: '',
      },
      snapshot: null,
      publishedAt: null,
    });
    for (const c of f.children)
      await db.manager.save(LearningReportStudentNoteEntity, {
        revisionId: published.id,
        studentId: c.id,
        note: 'NOTE FOR ' + c.name,
      });
    await db.manager.update(
      LearningReportEntity,
      { id: report.id },
      { publishedRevisionId: published.id, draftRevisionId: draft.id },
    );
  }
  return { groupId, sessions, publish };
}
