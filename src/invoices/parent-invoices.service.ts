import { Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type.js';
import { ParentAccessService } from '../parents/parent-access.service.js';
import type { ParentInvoicesQueryDto } from '../parents/dto/parent-portal-query.dto.js';
import { createPaginationMeta } from '../common/dto/pagination-query.dto.js';
import { jakartaDate } from '../common/jakarta-date.js';
import { InvoiceStore } from './invoice-store.service.js';
import {
  InvoiceEntity,
  InvoiceItemEntity,
  InvoicePaymentEntity,
} from './entities/invoice.entity.js';
import { PaymentSubmissionEntity } from './entities/payment-submission.entity.js';
import type { ParentInvoiceDetailDto } from './dto/parent-invoice-response.dto.js';

@Injectable()
export class ParentInvoicesService {
  constructor(
    private readonly store: InvoiceStore,
    private readonly access: ParentAccessService,
  ) {}

  private async statuses(user: AuthenticatedUser, rows: InvoiceEntity[]) {
    if (!rows.length) return [];
    return this.store.db
      .getRepository(PaymentSubmissionEntity)
      .createQueryBuilder('s')
      .where('s.tenant_id=:tenant AND s.invoice_id IN (:...ids)', {
        tenant: user.tenantId,
        ids: rows.map((i) => i.id),
      })
      .andWhere(
        's.id=(SELECT latest.id FROM invoice_payment_submissions latest WHERE latest.tenant_id=s.tenant_id AND latest.invoice_id=s.invoice_id ORDER BY latest.created_at DESC,latest.id DESC LIMIT 1)',
      )
      .getMany();
  }

  async list(user: AuthenticatedUser, q: ParentInvoicesQueryDto) {
    const ids = await this.access.studentIds(user, q.studentId);
    const qb = this.store.db
      .getRepository(InvoiceEntity)
      .createQueryBuilder('i')
      .where('i.tenant_id=:tenant AND i.student_id IN (:...ids)', {
        tenant: user.tenantId,
        ids: ids.length ? ids : [''],
      });
    if (q.period) qb.andWhere('i.period=:period', { period: q.period });
    if (q.status === 'paid') qb.andWhere('i.paid_at IS NOT NULL');
    if (q.status === 'unpaid' || q.status === 'overdue')
      qb.andWhere(
        `i.paid_at IS NULL AND i.due_date ${q.status === 'overdue' ? '<' : '>='} :today`,
        { today: jakartaDate() },
      );
    const [rows, total] = await qb
      .orderBy('(i.paid_at IS NOT NULL)', 'ASC')
      .addOrderBy('i.due_date', 'ASC')
      .addOrderBy('i.id', 'ASC')
      .skip((q.page - 1) * q.limit)
      .take(q.limit)
      .getManyAndCount();
    const submissions = await this.statuses(user, rows);
    return {
      data: rows.map((i) => ({
        ...this.store.listItem(i),
        submissionStatus:
          submissions.find((s) => s.invoiceId === i.id)?.status ?? null,
      })),
      meta: createPaginationMeta(q.page, q.limit, total),
    };
  }

  async require(user: AuthenticatedUser, id: string) {
    const invoice = await this.store.invoice(user.tenantId, id);
    const { student } = await this.access.requireStudent(
      user,
      invoice.studentId,
    );
    return { invoice, student };
  }

  async detail(
    user: AuthenticatedUser,
    id: string,
  ): Promise<ParentInvoiceDetailDto> {
    const { invoice, student } = await this.require(user, id);
    const [items, payments, submissions] = await Promise.all([
      this.store.db.manager.find(InvoiceItemEntity, {
        where: { tenantId: user.tenantId, invoiceId: id },
        order: { sortOrder: 'ASC' },
      }),
      this.store.db.manager.find(InvoicePaymentEntity, {
        where: { tenantId: user.tenantId, invoiceId: id },
        order: { createdAt: 'DESC' },
      }),
      this.statuses(user, [invoice]),
    ]);
    return {
      ...this.store.listItem(invoice),
      tenantName: invoice.snapshot.tenantName,
      studentCode: invoice.snapshot.studentCode,
      bankAccount: invoice.snapshot.bankAccount,
      billingBlocked: student.billingBlocked,
      submissionStatus: submissions[0]?.status ?? null,
      items: items.map((i) => ({
        id: i.id,
        kind: i.kind,
        description: i.description,
        quantity: i.quantity,
        unitAmount: i.unitAmount,
        subtotal: (i.kind === 'discount' ? -1 : 1) * i.quantity * i.unitAmount,
      })),
      payments: payments.map((p) => ({
        id: p.id,
        amount: p.amount,
        paidAt: p.paidAt,
        method: p.method,
        reference: p.reference,
        reversedAt: p.reversedAt,
      })),
    };
  }
}
