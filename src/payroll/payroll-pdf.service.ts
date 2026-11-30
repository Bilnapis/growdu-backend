import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { IsNull } from 'typeorm';
import PDFDocument from 'pdfkit';
import { PayrollPaymentEntity } from './entities/payroll.entity.js';
import { PayrollStore } from './payroll-store.service.js';
import { renderPayrollSlip } from './payroll-pdf-layout.js';
import appConfig from '../config/app.config.js';
import { TenantEntity } from '../tenants/entities/tenant.entity.js';
import { loadTenantPdfLogo } from '../common/pdf/tenant-pdf-logo.js';

@Injectable()
export class PayrollPdfService {
  constructor(
    private readonly store: PayrollStore,
    @Inject(appConfig.KEY)
    private readonly config: ConfigType<typeof appConfig>,
  ) {}
  async generate(tenantId: string, id: string, paymentId?: string) {
    const payment = await this.store.db.manager.findOneBy(
      PayrollPaymentEntity,
      {
        tenantId,
        payrollId: id,
        ...(paymentId ? { id: paymentId } : { reversedAt: IsNull() }),
      },
    );
    if (!payment)
      throw new NotFoundException('Slip pembayaran tidak ditemukan.');
    const slip = payment.snapshot;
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
      margins: { top: 48, bottom: 24, left: 72, right: 72 },
      bufferPages: true,
      info: { Title: slip.number, Author: slip.tenantName },
    });
    const chunks: Buffer[] = [];
    const complete = new Promise<Buffer>((resolve, reject) => {
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
    });
    renderPayrollSlip(doc, payment, tenant.primaryColor, logo);
    doc.end();
    return {
      buffer: await complete,
      filename: `${slip.number}-${payment.id}${payment.reversedAt ? '-dibatalkan' : ''}.pdf`,
    };
  }
}
