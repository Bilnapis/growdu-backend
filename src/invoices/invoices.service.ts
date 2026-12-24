import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  createPaginationMeta,
  type PaginationQueryDto,
} from '../common/dto/pagination-query.dto.js';
import { EntityStatus } from '../common/enums/entity-status.enum.js';
import { jakartaDate } from '../common/jakarta-date.js';
import { monthRange } from '../common/month-range.js';
import { setStudentMonthlyFee } from '../students/student-billing.js';
import { StudentEntity } from '../students/entities/student.entity.js';
import {
  InvoiceEntity,
  InvoiceItemEntity,
  InvoicePaymentEntity,
  InvoiceSettingsEntity,
} from './entities/invoice.entity.js';
import {
  InvoiceQueryDto,
  type UpdateBillingProfileDto,
  type UpdateInvoiceBankAccountDto,
  type UpdateInvoiceItemsDto,
  type UpdateInvoiceSettingsDto,
} from './dto/invoice-input.dto.js';
import type {
  InvoiceMonthlySummaryResponseDto,
  InvoiceSummaryResponseDto,
  InvoiceYearlyRevenueResponseDto,
} from './dto/invoice-response.dto.js';
import { InvoiceStore } from './invoice-store.service.js';
import { invoiceTotal } from './invoice-rules.js';
import {
  filterInvoicePaymentStatus,
  selectInvoicePaymentStatus,
} from './invoice-payment-status.js';

@Injectable()
export class InvoicesService {
  constructor(private readonly store: InvoiceStore) {}

  private query(
    tenantId: string,
    query: InvoiceQueryDto,
    includeStatus = true,
  ) {
    const qb = this.store.db
      .getRepository(InvoiceEntity)
      .createQueryBuilder('invoice')
      .where('invoice.tenant_id=:tenantId', { tenantId });
    if (query.period)
      qb.andWhere('invoice.period=:period', { period: query.period });
    if (query.studentId)
      qb.andWhere('invoice.student_id=:studentId', {
        studentId: query.studentId,
      });
    if (query.groupId)
      qb.andWhere("JSON_CONTAINS(invoice.snapshot, :groupId, '$.groups')", {
        groupId: JSON.stringify({ id: query.groupId }),
      });
    if (query.search)
      qb.andWhere(
        '(invoice.number LIKE :search OR invoice.student_name LIKE :search)',
        { search: `%${query.search.replace(/[\\%_]/g, '\\$&')}%` },
      );
    if (includeStatus && query.status) {
      if (query.status === 'paid') qb.andWhere('invoice.paid_at IS NOT NULL');
      else
        qb.andWhere(
          `invoice.paid_at IS NULL AND invoice.due_date ${query.status === 'overdue' ? '<' : '>='} :today`,
          { today: jakartaDate() },
        );
    }
    if (includeStatus && query.paymentStatus)
      filterInvoicePaymentStatus(qb, 'invoice', query.paymentStatus);
    return qb;
  }

  async list(tenantId: string, query: InvoiceQueryDto) {
    const [items, total] = await this.query(tenantId, query)
      .orderBy('invoice.period', 'DESC')
      .addOrderBy('invoice.number', 'DESC')
      .skip((query.page - 1) * query.limit)
      .take(query.limit)
      .getManyAndCount();
    const submissions = await this.store.submissionStatuses(tenantId, items);
    return {
      data: items.map((i) =>
        this.store.listItem(i, submissions.get(i.id) ?? null),
      ),
      meta: createPaginationMeta(query.page, query.limit, total),
    };
  }

  async summary(
    tenantId: string,
    query: InvoiceQueryDto,
  ): Promise<InvoiceSummaryResponseDto> {
    const builder = this.query(tenantId, query, false);
    const paymentStatus = selectInvoicePaymentStatus(builder, 'invoice');
    const raw = await builder
      .select('COUNT(*)', 'total')
      .addSelect('COALESCE(SUM(invoice.total),0)', 'totalAmount')
      .addSelect(
        'COALESCE(SUM(IF(invoice.paid_at IS NOT NULL, invoice.total, 0)),0)',
        'paidAmount',
      )
      .addSelect(
        'COALESCE(SUM(IF(invoice.paid_at IS NULL AND invoice.due_date>=:today, invoice.total, 0)),0)',
        'unpaidAmount',
      )
      .addSelect(
        'COALESCE(SUM(IF(invoice.paid_at IS NULL AND invoice.due_date<:today, invoice.total, 0)),0)',
        'overdueAmount',
      )
      .addSelect('COALESCE(SUM(invoice.paid_at IS NOT NULL),0)', 'paid')
      .addSelect(
        'COALESCE(SUM(invoice.paid_at IS NULL AND invoice.due_date>=:today),0)',
        'unpaid',
      )
      .addSelect(
        'COALESCE(SUM(invoice.paid_at IS NULL AND invoice.due_date<:today),0)',
        'overdue',
      )
      .addSelect(
        `COALESCE(SUM((${paymentStatus})='unpaid'),0)`,
        'workflowUnpaid',
      )
      .addSelect(
        `COALESCE(SUM((${paymentStatus})='verifying'),0)`,
        'workflowVerifying',
      )
      .addSelect(
        `COALESCE(SUM((${paymentStatus})='rejected'),0)`,
        'workflowRejected',
      )
      .addSelect(
        `COALESCE(SUM((${paymentStatus})='overdue'),0)`,
        'workflowOverdue',
      )
      .setParameter('today', jakartaDate())
      .getRawOne<{
        total: string;
        totalAmount: string;
        paidAmount: string;
        unpaidAmount: string;
        overdueAmount: string;
        paid: string;
        unpaid: string;
        overdue: string;
        workflowUnpaid: string;
        workflowVerifying: string;
        workflowRejected: string;
        workflowOverdue: string;
      }>();
    const unpaid = Number(raw?.unpaid ?? 0),
      overdue = Number(raw?.overdue ?? 0);
    return {
      total: Number(raw?.total ?? 0),
      totalAmount: Number(raw?.totalAmount ?? 0),
      paidAmount: Number(raw?.paidAmount ?? 0),
      unpaidAmount: Number(raw?.unpaidAmount ?? 0),
      overdueAmount: Number(raw?.overdueAmount ?? 0),
      paid: Number(raw?.paid ?? 0),
      unpaid,
      overdue,
      pending: unpaid + overdue,
      paymentStatusCounts: {
        unpaid: Number(raw?.workflowUnpaid ?? 0),
        verifying: Number(raw?.workflowVerifying ?? 0),
        paid: Number(raw?.paid ?? 0),
        rejected: Number(raw?.workflowRejected ?? 0),
        overdue: Number(raw?.workflowOverdue ?? 0),
      },
    };
  }

  private receivedPayments(tenantId: string, start: Date, end: Date) {
    return this.store.db
      .getRepository(InvoicePaymentEntity)
      .createQueryBuilder('payment')
      .where('payment.tenant_id = :tenantId', { tenantId })
      .andWhere('payment.reversed_at IS NULL')
      .andWhere('payment.paid_at >= :start AND payment.paid_at < :end', {
        start,
        end,
      });
  }

  async monthlySummary(
    tenantId: string,
    month: string,
  ): Promise<InvoiceMonthlySummaryResponseDto> {
    const { start, end } = monthRange(month);
    const filters = new InvoiceQueryDto();
    filters.period = month;
    const [summary, payments] = await Promise.all([
      this.summary(tenantId, filters),
      this.receivedPayments(tenantId, start, end)
        .select('COALESCE(SUM(payment.amount),0)', 'receivedAmount')
        .getRawOne<{ receivedAmount: string }>(),
    ]);
    return {
      ...summary,
      receivedAmount: Number(payments?.receivedAmount ?? 0),
    };
  }

  async yearlyRevenue(
    tenantId: string,
    year: string,
  ): Promise<InvoiceYearlyRevenueResponseDto> {
    const now = new Date();
    const [currentYear, currentMonth] = jakartaDate(now).split('-');
    if (year > currentYear)
      throw new BadRequestException('Year must be the current or a past year');

    const lastMonth = year === currentYear ? currentMonth : '12';
    const { start } = monthRange(`${year}-01`, now);
    const { end } = monthRange(`${year}-${lastMonth}`, now);
    const payments = this.receivedPayments(tenantId, start, end).select([]);
    const availableMonths = Number(lastMonth);

    // Bind the same WIB boundaries as the monthly summary, independent of the SQL session timezone.
    for (let month = 1; month <= availableMonths; month++) {
      const period = `${year}-${String(month).padStart(2, '0')}`;
      const range = monthRange(period, now);
      payments
        .addSelect(
          `SUM(CASE WHEN payment.paid_at >= :start${month} AND payment.paid_at < :end${month} THEN payment.amount ELSE 0 END)`,
          `month${month}`,
        )
        .setParameters({
          [`start${month}`]: range.start,
          [`end${month}`]: range.end,
        });
    }

    const totals = await payments.getRawOne<Record<string, string | null>>();
    return {
      year: Number(year),
      months: Array.from({ length: 12 }, (_, index) => {
        const month = index + 1;
        return {
          month,
          receivedAmount:
            month <= availableMonths
              ? Number(totals?.[`month${month}`] ?? 0)
              : null,
        };
      }),
    };
  }

  detail(tenantId: string, id: string) {
    return this.store.detail(tenantId, id);
  }

  async options(tenantId: string) {
    const groups = await this.store.db.manager
      .createQueryBuilder()
      .select('g.id', 'id')
      .addSelect('g.name', 'name')
      .from('study_groups', 'g')
      .where('g.tenant_id=:tenantId', { tenantId })
      .orderBy('g.name', 'ASC')
      .getRawMany<{ id: string; name: string }>();
    return { groups };
  }

  async studentOptions(tenantId: string, query: PaginationQueryDto) {
    const builder = this.store.db
      .getRepository(StudentEntity)
      .createQueryBuilder('student')
      .select([
        'student.id',
        'student.studentCode',
        'student.name',
        'student.monthlyFee',
      ])
      .where('student.tenant_id=:tenantId AND student.status=:status', {
        tenantId,
        status: EntityStatus.Active,
      });
    if (query.search)
      builder.andWhere(
        '(student.name LIKE :search OR student.student_code LIKE :search)',
        {
          search: `%${query.search.replace(/[\\%_]/g, '\\$&')}%`,
        },
      );
    const [students, total] = await builder
      .orderBy('student.name', 'ASC')
      .addOrderBy('student.id', 'ASC')
      .skip((query.page - 1) * query.limit)
      .take(query.limit)
      .getManyAndCount();
    return {
      data: students.map((student) => ({
        id: student.id,
        studentCode: student.studentCode,
        name: student.name,
        monthlyFee: student.monthlyFee,
      })),
      meta: createPaginationMeta(query.page, query.limit, total),
    };
  }

  async settings(tenantId: string) {
    const s = await this.store.settings(tenantId);
    return {
      dueDay: s.dueDay,
      graceDays: s.graceDays,
      bankAccount: s.bankAccount,
    };
  }

  async updateSettings(tenantId: string, dto: UpdateInvoiceSettingsDto) {
    await this.store.settings(tenantId);
    await this.store.db.manager.update(
      InvoiceSettingsEntity,
      { tenantId },
      { dueDay: dto.dueDay, graceDays: dto.graceDays },
    );
    return this.settings(tenantId);
  }

  async updateBank(tenantId: string, dto: UpdateInvoiceBankAccountDto) {
    if (dto.bankAccount === undefined)
      throw new BadRequestException('Rekening tujuan harus diisi atau null.');
    await this.store.settings(tenantId);
    await this.store.db.manager.update(
      InvoiceSettingsEntity,
      { tenantId },
      { bankAccount: dto.bankAccount },
    );
    return this.settings(tenantId);
  }

  async billingProfile(tenantId: string, studentId: string) {
    const student = await this.store.db.manager.findOneBy(StudentEntity, {
      tenantId,
      id: studentId,
    });
    if (!student) throw new NotFoundException('Siswa tidak ditemukan.');
    return {
      studentId,
      monthlyFee: student.monthlyFee,
      nextInvoicePeriod: student.nextInvoicePeriod,
    };
  }

  async updateBillingProfile(
    tenantId: string,
    studentId: string,
    dto: UpdateBillingProfileDto,
  ) {
    await this.store.db.transaction(async (m) => {
      const student = await this.store.student(m, tenantId, studentId);
      setStudentMonthlyFee(student, dto.monthlyFee);
      await m.save(student);
    });
    return this.billingProfile(tenantId, studentId);
  }

  async updateItems(
    tenantId: string,
    id: string,
    actorId: string,
    dto: UpdateInvoiceItemsDto,
  ) {
    const total = invoiceTotal(dto.items);
    await this.store.db.transaction(async (m) => {
      const { invoice } = await this.store.lockInvoice(m, tenantId, id);
      if (invoice.paidAt)
        throw new ConflictException(
          'Batalkan pencatatan pelunasan sebelum mengubah rincian.',
        );
      if (invoice.version !== dto.version)
        throw new ConflictException(
          'Invoice berubah. Muat ulang sebelum menyimpan.',
        );
      const previous = await m.find(InvoiceItemEntity, {
        where: { tenantId, invoiceId: id },
        order: { sortOrder: 'ASC' },
      });
      await m.delete(InvoiceItemEntity, { tenantId, invoiceId: id });
      await m.save(
        InvoiceItemEntity,
        dto.items.map((item, sortOrder) =>
          m.create(InvoiceItemEntity, {
            ...item,
            tenantId,
            invoiceId: id,
            sortOrder,
          }),
        ),
      );
      await this.store.cancelSubmissions(
        m,
        invoice,
        actorId,
        'Rincian invoice berubah. Silakan kirim bukti untuk invoice terbaru.',
      );
      const previousTotal = invoice.total;
      invoice.total = total;
      invoice.version += 1;
      await m.save(invoice);
      await this.store.event(m, invoice, 'items_updated', actorId, {
        previousItems: previous.map(
          ({ kind, description, quantity, unitAmount }) => ({
            kind,
            description,
            quantity,
            unitAmount,
          }),
        ),
        items: dto.items,
        previousTotal,
        total,
      });
    });
    return this.detail(tenantId, id);
  }
}
