import { randomBytes, randomUUID } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { ClassSessionsService } from '../class-sessions/class-sessions.service.js';
import { EntityStatus } from '../common/enums/entity-status.enum.js';
import type { WorkbookUpload } from '../common/xlsx/workbook-upload.js';
import type {
  StudentImportIssueDto,
  StudentImportPreviewDto,
  StudentImportProfileDto,
  StudentImportResultDto,
} from './dto/student-import.dto.js';
import { StudentEntity } from './entities/student.entity.js';
import {
  readStudentImportWorkbook,
  type StudentImportRow,
} from './student-import-workbook.js';
import { newStudentProfile } from './student-profile.js';

type WorkbookData = Awaited<ReturnType<typeof readStudentImportWorkbook>>;
type ProfileIdentity = Pick<
  StudentImportProfileDto,
  'name' | 'gender' | 'school' | 'educationLevel' | 'address' | 'phoneNumber'
>;

@Injectable()
export class StudentImportService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly sessions: ClassSessionsService,
  ) {}

  async preview(
    tenantId: string,
    file: WorkbookUpload | undefined,
  ): Promise<StudentImportPreviewDto> {
    const workbook = await readStudentImportWorkbook(file);
    const fileDuplicates = findWorkbookDuplicates(workbook.rows);
    const existing = await this.findExistingProfiles(
      this.dataSource.manager,
      tenantId,
      workbook.rows,
    );
    return buildPreview(workbook, [...fileDuplicates, ...existing]);
  }

  async import(
    tenantId: string,
    file: WorkbookUpload | undefined,
  ): Promise<StudentImportResultDto> {
    const workbook = await readStudentImportWorkbook(file);
    const fileDuplicates = findWorkbookDuplicates(workbook.rows);
    return this.dataSource.transaction(async (manager) => {
      await this.sessions.lockTenant(manager, tenantId);
      const existing = await this.findExistingProfiles(
        manager,
        tenantId,
        workbook.rows,
      );
      if (workbook.issues.length || fileDuplicates.length) {
        throw new UnprocessableEntityException({
          message: 'Perbaiki baris yang bermasalah sebelum mengimpor siswa.',
          details: buildPreview(workbook, [...fileDuplicates, ...existing]),
        });
      }
      if (existing.length) {
        throw new ConflictException({
          message: 'Profil siswa yang sama sudah terdaftar di bimbel ini.',
          details: buildPreview(workbook, existing),
        });
      }

      const students = workbook.rows.map(({ profile }) => ({
        id: randomUUID(),
        ...newStudentProfile(tenantId, {
          ...profile,
          studentCode: `STD-${randomBytes(12).toString('hex').toUpperCase()}`,
        }),
      }));
      const batchSize = 50;
      for (let index = 0; index < students.length; index += batchSize) {
        await manager.insert(
          StudentEntity,
          students.slice(index, index + batchSize),
        );
      }
      return { importedCount: students.length };
    });
  }

  private async findExistingProfiles(
    manager: EntityManager,
    tenantId: string,
    rows: StudentImportRow[],
  ): Promise<StudentImportIssueDto[]> {
    if (!rows.length) return [];
    const names = [...new Set(rows.map(({ profile }) => profile.name))];
    const candidates = await manager
      .createQueryBuilder(StudentEntity, 'student')
      .select([
        'student.id',
        'student.name',
        'student.gender',
        'student.school',
        'student.educationLevel',
        'student.address',
        'student.phoneNumber',
      ])
      .where('student.tenantId = :tenantId', { tenantId })
      .andWhere('TRIM(student.name) IN (:...names)', { names })
      .getMany();
    const identities = new Set(candidates.map(profileIdentity));
    return rows
      .filter(({ profile }) => identities.has(profileIdentity(profile)))
      .map(({ row }) => ({
        row,
        column: null,
        message: 'Data siswa yang sama sudah terdaftar di bimbel ini.',
      }));
  }
}

function profileIdentity(profile: ProfileIdentity): string {
  return JSON.stringify(
    [
      profile.name,
      profile.gender,
      profile.school,
      profile.educationLevel,
      profile.address,
      profile.phoneNumber ?? '',
    ].map((value) => value.trim().toLowerCase()),
  );
}

function findWorkbookDuplicates(
  rows: StudentImportRow[],
): StudentImportIssueDto[] {
  const matches = new Map<string, number[]>();
  for (const { row, profile } of rows) {
    const identity = profileIdentity(profile);
    const previousRows = matches.get(identity);
    if (previousRows) previousRows.push(row);
    else matches.set(identity, [row]);
  }
  const issues: StudentImportIssueDto[] = [];
  for (const [first, ...duplicates] of matches.values()) {
    if (!duplicates.length) continue;
    const duplicate = duplicates[0];
    issues.push({
      row: first,
      column: null,
      message: `Data siswa yang sama ada di baris ${duplicate}.`,
    });
    for (const row of duplicates) {
      issues.push({
        row,
        column: null,
        message: `Data siswa yang sama ada di baris ${first}.`,
      });
    }
  }
  return issues;
}

function buildPreview(
  workbook: WorkbookData,
  extraIssues: StudentImportIssueDto[],
): StudentImportPreviewDto {
  const issues = [...workbook.issues, ...extraIssues].sort(
    (a, b) => a.row - b.row,
  );
  const invalidRows = new Set(issues.map(({ row }) => row));
  const rows = workbook.rows
    .filter(({ row }) => !invalidRows.has(row))
    .map(({ row, profile }) => ({
      row,
      name: profile.name,
      gender: profile.gender,
      school: profile.school,
      educationLevel: profile.educationLevel,
      address: profile.address,
      phoneNumber: profile.phoneNumber ?? null,
      status: profile.status ?? EntityStatus.Active,
    }));
  return {
    totalCount: workbook.totalCount,
    validCount: rows.length,
    invalidCount: invalidRows.size,
    issues,
    sample: rows.slice(0, 10),
    rows,
  };
}
