import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { DataSource } from 'typeorm';
import appConfig from '../config/app.config.js';
import { loadTenantPdfLogo } from '../common/pdf/tenant-pdf-logo.js';
import { TenantEntity } from '../tenants/entities/tenant.entity.js';
import PDFDocument from 'pdfkit';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type.js';
import { ReportsService } from './reports.service.js';
import { studentProjection } from './report-rules.js';
import {
  renderLearningReport,
  type ReportPdfSection,
} from './report-pdf-layout.js';

type PdfReport = {
  status: string;
  published: number;
  required: number;
  contributions: {
    published:
      | (Omit<ReportPdfSection, 'snapshot'> & {
          snapshot: ReportPdfSection['snapshot'] | null;
        })
      | null;
  }[];
};

@Injectable()
export class ReportPdfService {
  constructor(
    private readonly reports: ReportsService,
    private readonly db: DataSource,
    @Inject(appConfig.KEY)
    private readonly config: ConfigType<typeof appConfig>,
  ) {}
  async generate(
    user: AuthenticatedUser,
    groupId: string,
    period: string,
    studentId?: string,
  ) {
    const detail = await this.reports.detail(user, groupId, period);
    return this.render(user.tenantId, detail, groupId, period, studentId);
  }

  async render(
    tenantId: string,
    detail: PdfReport,
    groupId: string,
    period: string,
    studentId?: string,
  ) {
    const sections = detail.contributions.flatMap((c) => {
      if (!c.published?.snapshot) return [];
      const projected = studentId
        ? studentProjection(c.published.snapshot, c.published.notes, studentId)
        : { snapshot: c.published.snapshot, notes: c.published.notes };
      return projected.snapshot.sessions.length
        ? [
            {
              ...projected,
              content: c.published.content,
              number: c.published.number,
            },
          ]
        : [];
    });
    const first = sections[0];
    if (!first)
      throw new NotFoundException(
        'Belum ada laporan terbit untuk kelompok atau siswa ini.',
      );
    const tenant = await this.db.manager.findOne(TenantEntity, {
      where: { id: tenantId },
      select: { primaryColor: true, logoUrl: true },
    });
    const logo = await loadTenantPdfLogo(
      tenant?.logoUrl ?? null,
      this.config.publicBaseUrl,
    );
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 48, bottom: 24, left: 64, right: 64 },
      bufferPages: true,
      info: {
        Title: 'Laporan Perkembangan ' + period,
        Author: first.snapshot.tenantName,
      },
    });
    const chunks: Buffer[] = [];
    const completed = new Promise<Buffer>((resolve, reject) => {
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
    });
    renderLearningReport(doc, {
      sections,
      snapshot: first.snapshot,
      status: detail.status,
      published: detail.published,
      required: detail.required,
      period,
      studentId,
      primaryColor: tenant?.primaryColor ?? '',
      logo,
    });
    doc.end();
    return {
      buffer: await completed,
      filename: 'laporan-' + period + '-' + (studentId ?? groupId) + '.pdf',
    };
  }
}
