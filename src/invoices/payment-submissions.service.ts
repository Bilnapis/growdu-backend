import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { In } from 'typeorm';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type.js';
import { ParentAccessService } from '../parents/parent-access.service.js';
import {
  createPaginationMeta,
  type PaginationQueryDto,
} from '../common/dto/pagination-query.dto.js';
import { isDuplicateEntryError } from '../common/database/database-error.util.js';
import { jakartaDate } from '../common/jakarta-date.js';
import { InvoiceEntity } from './entities/invoice.entity.js';
import { PaymentSubmissionEntity } from './entities/payment-submission.entity.js';
import { InvoiceStore } from './invoice-store.service.js';
import { InvoicePaymentsService } from './invoice-payments.service.js';
import {
  InvoiceProofStorage,
  type InvoiceProofUpload,
} from './invoice-proof-storage.service.js';
import type {
  CreatePaymentSubmissionDto,
  PaymentSubmissionResponseDto,
  SubmissionQueryDto,
} from './dto/payment-submission.dto.js';

@Injectable()
export class PaymentSubmissionsService {
  constructor(
    private readonly store: InvoiceStore,
    private readonly access: ParentAccessService,
    private readonly proofs: InvoiceProofStorage,
    private readonly payments: InvoicePaymentsService,
  ) {}

  private present(
    s: PaymentSubmissionEntity,
    invoice: InvoiceEntity,
  ): PaymentSubmissionResponseDto {
    return {
      id: s.id,
      invoiceId: s.invoiceId,
      invoiceNumber: invoice.number,
      studentId: invoice.studentId,
      studentName: invoice.studentName,
      amount: s.amount,
      paidAt: s.paidAt,
      reference: s.reference,
      note: s.note,
      proofName: s.proofName,
      status: s.status,
      reason: s.reason,
      reviewedAt: s.reviewedAt,
      createdAt: s.createdAt,
    };
  }

  async submit(
    user: AuthenticatedUser,
    id: string,
    dto: CreatePaymentSubmissionDto,
    file?: InvoiceProofUpload,
  ) {
    if (!file)
      throw new BadRequestException('Bukti pembayaran wajib diunggah.');
    const requestHash = createHash('sha256')
      .update(
        JSON.stringify({
          id,
          userId: user.id,
          version: dto.version,
          paidAt: dto.paidAt,
          reference: dto.reference ?? '',
          note: dto.note ?? '',
          proof: createHash('sha256').update(file.buffer).digest('hex'),
        }),
      )
      .digest('hex');
    let stored: Awaited<ReturnType<InvoiceProofStorage['store']>> | undefined;
    try {
      return await this.store.db.transaction('READ COMMITTED', async (m) => {
        const { invoice } = await this.store.lockInvoice(m, user.tenantId, id);
        const { parent } = await this.access.requireStudent(
          user,
          invoice.studentId,
          m,
        );
        const duplicate = await m.findOneBy(PaymentSubmissionEntity, {
          tenantId: user.tenantId,
          requestId: dto.requestId,
        });
        if (duplicate) {
          if (duplicate.requestHash !== requestHash)
            throw new ConflictException(
              'Kunci pengajuan sudah digunakan untuk data lain.',
            );
          return this.present(duplicate, invoice);
        }
        if (invoice.paidAt) throw new ConflictException('Invoice sudah lunas.');
        if (invoice.version !== dto.version)
          throw new ConflictException(
            'Invoice berubah. Muat ulang sebelum mengirim bukti.',
          );
        const bankAccount = await this.store.paymentAccount(invoice, m);
        if (!bankAccount)
          throw new BadRequestException(
            'Rekening tujuan belum tersedia. Hubungi admin bimbel.',
          );
        const paidAt = new Date();
        if (jakartaDate(paidAt) < invoice.issuedDate)
          throw new BadRequestException(
            'Bukti pembayaran belum dapat dikirim sebelum tanggal terbit invoice.',
          );
        if (
          await m.existsBy(PaymentSubmissionEntity, {
            tenantId: user.tenantId,
            invoiceId: id,
            status: 'pending',
          })
        )
          throw new ConflictException(
            'Bukti pembayaran invoice ini sedang diverifikasi.',
          );
        stored = await this.proofs.store(file);
        if (!invoice.snapshot.bankAccount) {
          invoice.snapshot = { ...invoice.snapshot, bankAccount };
          invoice.version += 1;
          await m.save(invoice);
        }
        const submission = await m.save(
          PaymentSubmissionEntity,
          m.create(PaymentSubmissionEntity, {
            tenantId: user.tenantId,
            invoiceId: id,
            parentId: parent.id,
            submittedBy: user.id,
            requestId: dto.requestId,
            requestHash,
            invoiceVersion: invoice.version,
            amount: invoice.total,
            paidAt,
            reference: null,
            note: null,
            proofKey: stored.key,
            proofName: stored.name,
            proofMime: stored.mime,
            status: 'pending',
            reviewedBy: null,
            reviewedAt: null,
            reason: null,
            paymentId: null,
          }),
        );
        await this.store.event(
          m,
          invoice,
          'payment_submission_created',
          user.id,
          { submissionId: submission.id },
        );
        return this.present(submission, invoice);
      });
    } catch (error: unknown) {
      if (stored) await this.proofs.remove(stored.key);
      if (isDuplicateEntryError(error))
        throw new ConflictException(
          'Pengajuan sudah tersedia. Muat ulang invoice.',
        );
      throw error;
    }
  }

  async list(
    user: AuthenticatedUser,
    q: SubmissionQueryDto,
    invoiceId?: string,
  ) {
    if (invoiceId) {
      const invoice = await this.store.invoice(user.tenantId, invoiceId);
      if (user.role === 'parent')
        await this.access.requireStudent(user, invoice.studentId);
    }
    const qb = this.store.db
      .getRepository(PaymentSubmissionEntity)
      .createQueryBuilder('s')
      .innerJoin(
        InvoiceEntity,
        'i',
        'i.id=s.invoice_id AND i.tenant_id=s.tenant_id',
      )
      .where('s.tenant_id=:tenantId', { tenantId: user.tenantId });
    if (invoiceId) qb.andWhere('s.invoice_id=:invoiceId', { invoiceId });
    if (q.studentId)
      qb.andWhere('i.student_id=:studentId', { studentId: q.studentId });
    if (q.status) qb.andWhere('s.status=:status', { status: q.status });
    const [rows, total] = await qb
      .orderBy('s.created_at', 'DESC')
      .addOrderBy('s.id', 'DESC')
      .skip((q.page - 1) * q.limit)
      .take(q.limit)
      .getManyAndCount();
    const invoices = rows.length
      ? await this.store.db.manager.find(InvoiceEntity, {
          where: {
            tenantId: user.tenantId,
            id: In(rows.map((s) => s.invoiceId)),
          },
        })
      : [];
    return {
      data: rows.map((s) => {
        const invoice = invoices.find((i) => i.id === s.invoiceId);
        if (!invoice) throw new NotFoundException('Invoice tidak ditemukan.');
        return this.present(s, invoice);
      }),
      meta: createPaginationMeta(q.page, q.limit, total),
    };
  }

  async parentList(user: AuthenticatedUser, id: string, q: PaginationQueryDto) {
    return this.list(user, q, id);
  }

  async proof(user: AuthenticatedUser, id: string, submissionId: string) {
    const invoice = await this.store.invoice(user.tenantId, id);
    if (user.role === 'parent')
      await this.access.requireStudent(user, invoice.studentId);
    const s = await this.store.db
      .getRepository(PaymentSubmissionEntity)
      .createQueryBuilder('s')
      .addSelect('s.proofKey')
      .where(
        's.id=:submissionId AND s.invoice_id=:id AND s.tenant_id=:tenant',
        { submissionId, id, tenant: user.tenantId },
      )
      .getOne();
    if (!s) throw new NotFoundException('Bukti pembayaran tidak ditemukan.');
    return { buffer: await this.proofs.read(s.proofKey), mime: s.proofMime };
  }

  async review(
    user: AuthenticatedUser,
    id: string,
    submissionId: string,
    decision: 'approved' | 'rejected',
    reason?: string,
  ) {
    return this.store.db.transaction('READ COMMITTED', async (m) => {
      const { invoice, student } = await this.store.lockInvoice(
        m,
        user.tenantId,
        id,
      );
      const s = await m
        .getRepository(PaymentSubmissionEntity)
        .createQueryBuilder('s')
        .addSelect('s.proofKey')
        .where(
          's.id=:submissionId AND s.invoice_id=:id AND s.tenant_id=:tenant',
          { submissionId, id, tenant: user.tenantId },
        )
        .setLock('pessimistic_write')
        .getOne();
      if (!s) throw new NotFoundException('Pengajuan tidak ditemukan.');
      if (s.status === decision) return this.present(s, invoice);
      if (s.status !== 'pending')
        throw new ConflictException(
          'Pengajuan sudah ditinjau atau dibatalkan.',
        );
      if (
        invoice.paidAt ||
        invoice.version !== s.invoiceVersion ||
        invoice.total !== s.amount
      )
        throw new ConflictException(
          'Invoice berubah. Muat ulang daftar pengajuan.',
        );
      s.status = decision;
      s.reviewedBy = user.id;
      s.reviewedAt = new Date();
      s.reason = reason ?? null;
      await m.save(s);
      if (decision === 'approved') {
        const payment = await this.payments.recordLocked(
          m,
          user,
          student,
          invoice,
          {
            requestId: randomUUID(),
            version: s.invoiceVersion,
            paidAt: s.paidAt.toISOString(),
            method: 'bank_transfer',
            reference: s.reference ?? undefined,
            note: s.note ?? undefined,
          },
          createHash('sha256').update(s.id).digest('hex'),
          async () => ({
            key: s.proofKey,
            name: s.proofName,
            mime: s.proofMime,
          }),
        );
        s.paymentId = payment.id;
        await m.save(s);
      }
      await this.store.event(
        m,
        invoice,
        `payment_submission_${decision}`,
        user.id,
        { submissionId, ...(reason ? { reason } : {}) },
      );
      return this.present(s, invoice);
    });
  }
}
