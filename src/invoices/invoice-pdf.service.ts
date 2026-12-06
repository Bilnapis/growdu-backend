import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import PDFDocument from 'pdfkit';
import appConfig from '../config/app.config.js';
import { TenantEntity } from '../tenants/entities/tenant.entity.js';
import type { InvoiceDetailResponseDto } from './dto/invoice-response.dto.js';
import { InvoiceStore } from './invoice-store.service.js';
import { renderInvoice } from './invoice-pdf-layout.js';
import { loadTenantPdfLogo } from '../common/pdf/tenant-pdf-logo.js';

@Injectable()
export class InvoicePdfService {
  constructor(
    private readonly store: InvoiceStore,
    @Inject(appConfig.KEY)
    private readonly config: ConfigType<typeof appConfig>,
  ) {}
  async generate(
    tenantId: string,
    id: string,
  ): Promise<{ buffer: Buffer; filename: string }> {
    return this.render(tenantId, await this.store.detail(tenantId, id));
  }

  async generateForParent(tenantId: string, id: string) {
    const detail = await this.store.detail(tenantId, id);
    return this.render(tenantId, {
      ...detail,
      events: [],
      snapshot: {
        ...detail.snapshot,
        parentName: null,
        parentPhone: null,
        parentEmail: null,
      },
      payments: detail.payments.map((p) => ({
        ...p,
        note: null,
        recordedByName: '',
        reversalReason: null,
      })),
    });
  }

  private async render(tenantId: string, invoice: InvoiceDetailResponseDto) {
    const tenant = await this.store.db.manager.findOneOrFail(TenantEntity, {
      where: { id: tenantId },
      select: { primaryColor: true, logoUrl: true },
    });
    const logo = await loadTenantPdfLogo(
      tenant.logoUrl,
      this.config.publicBaseUrl,
    );
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 48, bottom: 48, left: 64, right: 64 },
      info: { Title: invoice.number, Author: invoice.snapshot.tenantName },
    });
    const chunks: Buffer[] = [];
    const completed = new Promise<Buffer>((resolve, reject) => {
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
    });
    renderInvoice(doc, invoice, tenant.primaryColor, logo);
    doc.end();
    return { buffer: await completed, filename: `${invoice.number}.pdf` };
  }
}
