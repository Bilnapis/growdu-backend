import { Test, type TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { inflateSync } from 'node:zlib';
import { IsNull } from 'typeorm';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import appConfig from '../config/app.config.js';
import { TenantEntity } from '../tenants/entities/tenant.entity.js';
import {
  PayrollPaymentEntity,
  type SlipItem,
} from './entities/payroll.entity.js';
import { PayrollPdfService } from './payroll-pdf.service.js';
import { PayrollStore } from './payroll-store.service.js';

// Inspect actual PDF text so pagination and financial summaries are verified
// without mocking PDFKit or requiring a platform-specific PDF reader.
function pdfStreams(buffer: Buffer): string[] {
  const source = buffer.toString('latin1');
  // Use the declared byte count: compressed data may itself end in CR.
  return [...source.matchAll(/\/Length (\d+)[\s\S]*?stream\r?\n/g)].map(
    (match) => {
      const start = match.index + match[0].length;
      return inflateSync(
        buffer.subarray(start, start + Number(match[1])),
      ).toString('latin1');
    },
  );
}

function pdfPages(buffer: Buffer): string[] {
  return pdfStreams(buffer)
    .map((content) =>
      [...content.matchAll(/\[([^\]]*)\]\s*TJ/g)]
        .map((line) =>
          new TextDecoder('windows-1252').decode(
            Buffer.concat(
              [...line[1].matchAll(/<([0-9a-f]+)>/gi)].map((part) =>
                Buffer.from(part[1], 'hex'),
              ),
            ),
          ),
        )
        .join('\n'),
    )
    .filter(Boolean);
}

function item(
  kind: SlipItem['kind'],
  description: string,
  subtotal: string,
): SlipItem {
  return {
    kind,
    description,
    subtotal,
    sourceCount: kind === 'teaching' ? 1 : 0,
    sessionAdjustment: 0,
    correctionReason: null,
    rate: subtotal.replace(/^-/, ''),
  };
}

function examplePayment(): PayrollPaymentEntity {
  return Object.assign(new PayrollPaymentEntity(), {
    id: 'payment-id',
    tenantId: 'tenant-id',
    payrollId: 'payroll-id',
    amount: '4288949.00',
    paidAt: new Date('2026-11-29T02:30:00Z'),
    method: 'bank_transfer',
    reference: 'TRX-001',
    note: 'Terima kasih atas kerja samanya.',
    recordedByName: 'Admin GrowDu',
    reversedAt: null,
    reversalReason: null,
    snapshot: {
      number: 'PAY-202611-001',
      tenantName: 'Bimbel GrowDu',
      tenantAddress: 'Jalan Pendidikan No. 10, Semarang',
      tutorName: 'Riza Putra',
      tutorPhone: '081234567890',
      tutorEmail: 'riza@example.com',
      subject: 'Matematika',
      bankName: 'BCA',
      accountName: 'Riza Putra',
      accountNumber: '1234567890',
      startDate: '2026-10-01',
      endDate: '2026-10-31',
      payDate: '2026-11-01',
      total: '4288949.00',
      sources: [],
      items: [
        {
          ...item('teaching', 'Matematika kelas 6', '2000000.00'),
          sourceCount: 8,
          rate: '250000.00',
        },
        {
          ...item('teaching', 'Matematika kelas 9', '1000000.00'),
          sourceCount: 5,
          sessionAdjustment: -1,
          rate: '250000.00',
        },
        item('addition', 'Tunjangan tambahan', '300000.00'),
        item('addition', 'Tunjangan Konsumsi', '800000.00'),
        item('addition', 'Tunjangan Transportasi', '300000.00'),
        item('deduction', 'BPJS Kesehatan', '-37017.00'),
        item('deduction', 'BPJS Ketenagakerjaan', '-74034.00'),
      ],
    },
  });
}

describe('PayrollPdfService', () => {
  let module: TestingModule;
  let service: PayrollPdfService;
  let payment: PayrollPaymentEntity;
  const findOneBy = vi.fn();
  const findOneOrFail = vi.fn();

  beforeEach(async () => {
    payment = examplePayment();
    findOneBy.mockReset().mockResolvedValue(payment);
    findOneOrFail
      .mockReset()
      .mockResolvedValue({ primaryColor: '#1F8FE5', logoUrl: null });
    module = await Test.createTestingModule({
      providers: [
        PayrollPdfService,
        {
          provide: appConfig.KEY,
          useValue: { publicBaseUrl: 'https://api.growdu.test' },
        },
        {
          provide: PayrollStore,
          useValue: { db: { manager: { findOneBy, findOneOrFail } } },
        },
      ],
    }).compile();
    service = module.get(PayrollPdfService);
  });
  afterEach(async () => {
    await module.close();
  });

  const generate = () => service.generate('tenant-id', 'payroll-id');

  it('uses the current tenant theme when downloading an existing payment again', async () => {
    const colors = (buffer: Buffer) => pdfStreams(buffer).join('\n');
    const first = colors((await generate()).buffer);
    findOneOrFail.mockResolvedValue({ primaryColor: '#C02D3C', logoUrl: null });
    const updated = colors((await generate()).buffer);
    expect(first).toMatch(/0\.12156\d* 0\.56078\d* 0\.89803\d* scn/);
    expect(updated).not.toMatch(/0\.12156\d* 0\.56078\d* 0\.89803\d* scn/);
    expect(updated).toMatch(/0\.75294\d* 0\.17647\d* 0\.23529\d* scn/);
    expect(findOneOrFail).toHaveBeenCalledWith(TenantEntity, {
      where: { id: 'tenant-id' },
      select: { primaryColor: true, logoUrl: true },
    });
  });

  it('embeds the tenant uploaded logo and keeps working when the logo is missing', async () => {
    const name = `${randomUUID()}.png`;
    const directory = join(process.cwd(), 'uploads', 'tenant-logos');
    const path = join(directory, name);
    await mkdir(directory, { recursive: true });
    await writeFile(
      path,
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=',
        'base64',
      ),
      { flag: 'wx' },
    );
    findOneOrFail.mockResolvedValue({
      primaryColor: '#1F8FE5',
      logoUrl: `/uploads/tenant-logos/${name}`,
    });
    try {
      const { buffer } = await generate();
      expect(buffer.toString('latin1')).toContain('/Subtype /Image');
      expect(pdfPages(buffer)).toHaveLength(1);
      expect(pdfPages(buffer).join('\n')).toContain(
        'Jumlah Gaji yang Diterima\n4.288.949',
      );
    } finally {
      await unlink(path);
    }
    const { buffer } = await generate();
    expect(buffer.toString('latin1')).not.toContain('/Subtype /Image');
    expect(pdfPages(buffer)).toHaveLength(1);
  });

  it('prints an A4 payslip with a single item list, signed adjustments, net salary and payment details', async () => {
    const { buffer, filename } = await generate();
    expect(buffer.subarray(0, 5).toString()).toBe('%PDF-');
    expect(buffer.toString('latin1')).toContain(
      '/MediaBox [0 0 595.28 841.89]',
    );
    expect(filename).toBe('PAY-202611-001-payment-id.pdf');
    expect(findOneBy).toHaveBeenCalledWith(PayrollPaymentEntity, {
      tenantId: 'tenant-id',
      payrollId: 'payroll-id',
      reversedAt: IsNull(),
    });
    const pages = pdfPages(buffer);
    expect(pages).toHaveLength(1);
    for (const value of [
      'SLIP GAJI TENTOR',
      'Riza Putra',
      'Matematika',
      '1 November 2026',
      '8 sesi x Rp 250.000',
      '4 sesi x Rp 250.000',
      'Tunjangan tambahan\n300.000',
      'Tunjangan Konsumsi\n800.000',
      'Tunjangan Transportasi\n300.000',
      'BPJS Kesehatan\n-37.017',
      'BPJS Ketenagakerjaan\n-74.034',
      'Jumlah Gaji yang Diterima\n4.288.949',
      'Ditransfer ke:',
      'BCA - Riza Putra',
      'Acc No. 1234567890',
      'Mengetahui,',
      'Admin GrowDu',
      'Administrasi',
      'Catatan:',
      'Terima kasih atas kerja samanya.',
      'Referensi: TRX-001',
      '29 November 2026 pukul 09.30 WIB',
      'Bimbel GrowDu | E-PAYSLIP | OKTOBER 2026',
    ])
      expect(pages[0]).toContain(value);
    expect(pages[0]).not.toContain('Penghasilan Tambahan');
    expect(pages[0]).not.toContain('Sub Jumlah');
    expect(pages[0]).not.toContain('\nPotongan\n');
    expect(pages[0].match(/Penghasilan Mengajar/g)).toHaveLength(1);
    expect(pages[0].indexOf('Tunjangan tambahan')).toBeGreaterThan(
      pages[0].indexOf('Matematika kelas 9'),
    );
    expect(pages[0]).not.toContain('0 sesi');
  });

  it('prints cash payments without bank instructions or invented allowances and deductions', async () => {
    payment.method = 'cash';
    payment.note = null;
    payment.snapshot.items = [item('teaching', 'Honor mengajar', '100000.25')];
    payment.snapshot.total = '100000.25';
    const pages = pdfPages((await generate()).buffer);
    expect(pages).toHaveLength(1);
    const text = pages[0];
    expect(text).not.toContain('Penghasilan Tambahan');
    expect(text).not.toContain('Sub Jumlah');
    expect(text).not.toContain('Potongan');
    expect(text).toContain('Jumlah Gaji yang Diterima\n100.000,25');
    expect(text).toContain(
      'Dibayarkan secara:\nTunai\nDiterima oleh: Riza Putra',
    );
    expect(text).toContain('Catatan:\n-');
    expect(text).not.toContain('Ditransfer ke:');
    expect(text).not.toContain('Acc No.');
    expect(text).not.toContain('BPJS');
    expect(text).not.toContain('Tunjangan');
  });

  it('retains fractional amounts and signed adjustments from the snapshot', async () => {
    payment.snapshot.items = [
      item('teaching', 'Honor', '100000.10'),
      item('addition', 'Tambahan', '0.20'),
      item('deduction', 'Potongan', '-0.15'),
    ];
    payment.snapshot.total = '100000.15';
    const text = pdfPages((await generate()).buffer).join('\n');
    expect(text).toContain('Honor\n100.000,1');
    expect(text).toContain('Tambahan\n0,2');
    expect(text).toContain('Potongan\n-0,15');
    expect(text).toContain('Jumlah Gaji yang Diterima\n100.000,15');
  });

  it('prints large amounts without introducing separate income summaries', async () => {
    payment.snapshot.items = [
      item('teaching', 'Honor', '999999999999.99'),
      item('addition', 'Tambahan', '1.00'),
      item('deduction', 'Potongan', '-1.00'),
    ];
    payment.snapshot.total = '999999999999.99';
    const text = pdfPages((await generate()).buffer).join('\n');
    expect(text).toContain('Honor\n999.999.999.999,99');
    expect(text).toContain('Tambahan\n1');
    expect(text).toContain('Potongan\n-1');
    expect(text).not.toContain('Jumlah Penghasilan');
    expect(text).toContain('Jumlah Gaji yang Diterima\n999.999.999.999,99');
  });

  it('paginates the maximum-length address and notes without implicit blank pages or missing text', async () => {
    payment.snapshot.tenantName = 'W'.repeat(150);
    payment.snapshot.tenantAddress = `STARTADDRESS ${'W'.repeat(4970)} ENDADDRESS`;
    payment.snapshot.tutorName = 'W'.repeat(150);
    payment.snapshot.subject = 'W'.repeat(150);
    payment.recordedByName = 'W'.repeat(150);
    payment.note = `STARTNOTE ${'W'.repeat(970)} ENDNOTE`;
    const { buffer } = await generate();
    const pages = pdfPages(buffer);
    expect(pages.length).toBeGreaterThan(2);
    expect(buffer.toString('latin1').match(/\/Type \/Page\b/g)).toHaveLength(
      pages.length,
    );
    for (const page of pages) {
      expect(page).toContain('SLIP GAJI TENTOR');
      expect(page).toContain('E-PAYSLIP');
    }
    const text = pages.join('\n');
    for (const value of [
      'STARTADDRESS',
      'ENDADDRESS',
      'STARTNOTE',
      'ENDNOTE',
      'Administrasi',
      'Referensi: TRX-001',
    ])
      expect(text).toContain(value);
    expect(text.indexOf('ENDADDRESS')).toBeLessThan(
      text.indexOf('Penghasilan Mengajar'),
    );
  });

  it('paginates long items with repeated headings and footers without losing descriptions or totals', async () => {
    payment.snapshot.items = Array.from({ length: 100 }, (_, index) =>
      item(
        'teaching',
        `Kelompok ${index + 1}: ${'Latihan dan materi pembelajaran. '.repeat(6)}`.slice(
          0,
          200,
        ),
        '1000000.00',
      ),
    );
    payment.snapshot.total = '100000000.00';
    const { buffer } = await generate();
    const pages = pdfPages(buffer);
    expect(pages.length).toBeGreaterThan(2);
    expect(buffer.toString('latin1').match(/\/Type \/Page\b/g)).toHaveLength(
      pages.length,
    );
    for (const [index, page] of pages.entries()) {
      expect(page).toContain('SLIP GAJI TENTOR');
      expect(page).toContain(
        `Bimbel GrowDu | E-PAYSLIP | OKTOBER 2026 | ${index + 1}/${pages.length}`,
      );
      if (page.includes('Kelompok '))
        expect(page).toContain('Penghasilan Mengajar');
    }
    const text = pages.join('\n');
    for (let index = 1; index <= 100; index++)
      expect(text).toContain(`Kelompok ${index}:`);
    expect(text).not.toContain('Penghasilan Tambahan');
    expect(text).not.toContain('Sub Jumlah');
    expect(text).not.toContain('Potongan');
    expect(text.indexOf('Kelompok 100:')).toBeLessThan(
      text.indexOf('Jumlah Gaji yang Diterima'),
    );
    expect(text).toContain('Jumlah Gaji yang Diterima\n100.000.000');
    expect(text).toContain('Acc No. 1234567890');
  });

  it('marks every page of a reversed payment and retains lengthy notes and reversal reasons', async () => {
    payment.reversedAt = new Date('2026-11-29T04:00:00Z');
    payment.reversalReason = `STARTREASON ${'Alasan pembatalan. '.repeat(53)} ENDREASON`;
    payment.note = `STARTNOTE ${'Catatan pembayaran. '.repeat(49)} ENDNOTE`;
    const { buffer, filename } = await service.generate(
      'tenant-id',
      'payroll-id',
      'payment-id',
    );
    expect(filename).toBe('PAY-202611-001-payment-id-dibatalkan.pdf');
    expect(findOneBy).toHaveBeenCalledWith(PayrollPaymentEntity, {
      tenantId: 'tenant-id',
      payrollId: 'payroll-id',
      id: 'payment-id',
    });
    const pages = pdfPages(buffer);
    expect(pages.length).toBeGreaterThan(1);
    for (const page of pages) expect(page).toContain('PEMBAYARAN DIBATALKAN');
    const text = pages.join('\n');
    for (const value of [
      'STARTNOTE',
      'ENDNOTE',
      'Alasan pembatalan:',
      'STARTREASON',
      'ENDREASON',
      'Referensi: TRX-001',
    ])
      expect(text).toContain(value);
  });

  it('returns not found when no matching tenant payment exists', async () => {
    findOneBy.mockResolvedValue(null);
    await expect(generate()).rejects.toBeInstanceOf(NotFoundException);
  });
});
