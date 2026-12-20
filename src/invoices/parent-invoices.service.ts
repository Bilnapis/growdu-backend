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
import { filterInvoicePaymentStatus } from './invoice-payment-status.js';
import type { ParentInvoiceDetailDto } from './dto/parent-invoice-response.dto.js';

@Injectable()
export class ParentInvoicesService {
  constructor(
    private readonly store: InvoiceStore,
    private readonly access: ParentAccessService,
  ) {}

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
    if (q.paymentStatus) filterInvoicePaymentStatus(qb, 'i', q.paymentStatus);
    const [rows, total] = await qb
      .addSelect('(i.paid_at IS NOT NULL)', 'isPaid')
      .orderBy('isPaid', 'ASC')
      .addOrderBy('i.dueDate', 'ASC')
      .addOrderBy('i.id', 'ASC')
      .skip((q.page - 1) * q.limit)
      .take(q.limit)
      .getManyAndCount();
    const submissions = await this.store.submissionStatuses(
      user.tenantId,
      rows,
    );
    return {
      data: rows.map((i) => ({
        ...this.store.listItem(i, submissions.get(i.id) ?? null),
        submissionStatus: submissions.get(i.id) ?? null,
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
      this.store.submissionStatuses(user.tenantId, [invoice]),
    ]);
    return {
      ...this.store.listItem(invoice, submissions.get(id) ?? null),
      tenantName: invoice.snapshot.tenantName,
      studentCode: invoice.snapshot.studentCode,
      bankAccount: await this.store.paymentAccount(invoice),
      billingBlocked: student.billingBlocked,
      submissionStatus: submissions.get(id) ?? null,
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
