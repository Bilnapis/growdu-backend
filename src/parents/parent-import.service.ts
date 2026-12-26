import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { EntityStatus } from '../common/enums/entity-status.enum.js';
import type { WorkbookUpload } from '../common/xlsx/workbook-upload.js';
import { TenantEntity } from '../tenants/entities/tenant.entity.js';
import type {
  ParentImportIssueDto,
  ParentImportPreviewDto,
  ParentImportProfileDto,
  ParentImportResultDto,
} from './dto/parent-import.dto.js';
import { ParentEntity } from './entities/parent.entity.js';
import { readParentImportWorkbook } from './parent-import-workbook.js';
import { newParentProfile } from './parent-profile.js';

type WorkbookData = Awaited<ReturnType<typeof readParentImportWorkbook>>;
type ProfileIdentity = Pick<
  ParentImportProfileDto,
  'name' | 'phoneNumber' | 'contactEmail'
>;

@Injectable()
export class ParentImportService {
  constructor(private readonly dataSource: DataSource) {}

  async preview(
    tenantId: string,
    file: WorkbookUpload | undefined,
  ): Promise<ParentImportPreviewDto> {
    const workbook = await readParentImportWorkbook(file);
    const duplicates = findWorkbookDuplicates(workbook.rows);
    const existing = await this.findExistingProfiles(
      this.dataSource.manager,
      tenantId,
      workbook.rows,
    );
    return buildPreview(workbook, [...duplicates, ...existing]);
  }

  async import(
    tenantId: string,
    file: WorkbookUpload | undefined,
  ): Promise<ParentImportResultDto> {
    const workbook = await readParentImportWorkbook(file);
    const duplicates = findWorkbookDuplicates(workbook.rows);

    return this.dataSource.transaction(async (manager) => {
      const tenant = await manager.findOne(TenantEntity, {
        where: { id: tenantId },
        select: { id: true },
        lock: { mode: 'pessimistic_write' },
      });
      if (!tenant) throw new NotFoundException('Bimbel tidak ditemukan.');

      const existing = await this.findExistingProfiles(
        manager,
        tenantId,
        workbook.rows,
      );
      if (workbook.issues.length || duplicates.length) {
        throw new UnprocessableEntityException({
          message:
            'Perbaiki baris yang bermasalah sebelum mengimpor orang tua.',
          details: buildPreview(workbook, [...duplicates, ...existing]),
        });
      }
      if (existing.length) {
        throw new ConflictException({
          message: 'Profil orang tua yang sama sudah terdaftar di bimbel ini.',
          details: buildPreview(workbook, existing),
        });
      }

      const parents = workbook.rows.map(({ profile }) => ({
        id: randomUUID(),
        ...newParentProfile(tenantId, profile),
      }));
      const batchSize = 50;
      for (let index = 0; index < parents.length; index += batchSize) {
        await manager.insert(
          ParentEntity,
          parents.slice(index, index + batchSize),
        );
      }
      return { importedCount: parents.length };
    });
  }

  private async findExistingProfiles(
    manager: EntityManager,
    tenantId: string,
    rows: WorkbookData['rows'],
  ): Promise<ParentImportIssueDto[]> {
    if (!rows.length) return [];
    const emails = [
      ...new Set(rows.map(({ profile }) => profile.contactEmail)),
    ];
    const candidates = await manager
      .createQueryBuilder(ParentEntity, 'parent')
      .select(['parent.name', 'parent.phoneNumber', 'parent.contactEmail'])
      .where('parent.tenantId = :tenantId', { tenantId })
      .andWhere('LOWER(TRIM(parent.contactEmail)) IN (:...emails)', { emails })
      .getMany();
    const identities = new Set(candidates.map(profileIdentity));
    return rows
      .filter(({ profile }) => identities.has(profileIdentity(profile)))
      .map(({ row }) => ({
        row,
        column: null,
        message: 'Data orang tua yang sama sudah terdaftar di bimbel ini.',
      }));
  }
}

function profileIdentity({ name, phoneNumber, contactEmail }: ProfileIdentity) {
  return JSON.stringify([
    name.trim().toLowerCase(),
    phoneNumber.trim(),
    contactEmail.trim().toLowerCase(),
  ]);
}

function findWorkbookDuplicates(
  rows: WorkbookData['rows'],
): ParentImportIssueDto[] {
  const groups = new Map<string, number[]>();
  for (const { row, profile } of rows) {
    const key = profileIdentity(profile);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }

  return [...groups.values()].flatMap(([first, second, ...rest]) =>
    second === undefined
      ? []
      : [first, second, ...rest].map((row) => ({
          row,
          column: null,
          message: `Data orang tua yang sama ada di baris ${row === first ? second : first}.`,
        })),
  );
}

function buildPreview(
  workbook: WorkbookData,
  extraIssues: ParentImportIssueDto[],
): ParentImportPreviewDto {
  const issues = [...workbook.issues, ...extraIssues].sort(
    (a, b) => a.row - b.row,
  );
  const invalidRows = new Set(issues.map(({ row }) => row));
  const rows = workbook.rows
    .filter(({ row }) => !invalidRows.has(row))
    .map(({ row, profile: { name, phoneNumber, contactEmail, status } }) => ({
      row,
      name,
      phoneNumber,
      contactEmail,
      status: status ?? EntityStatus.Active,
    }));
  return {
    totalCount: workbook.totalCount,
    validCount: rows.length,
    invalidCount: invalidRows.size,
    rows,
    sample: rows.slice(0, 10),
    issues,
  };
}
