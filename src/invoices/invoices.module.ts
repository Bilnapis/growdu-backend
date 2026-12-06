import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  InvoiceEntity,
  InvoiceEventEntity,
  InvoiceItemEntity,
  InvoicePaymentEntity,
  InvoiceSequenceEntity,
  InvoiceSettingsEntity,
} from './entities/invoice.entity.js';
import {
  InvoiceBankController,
  InvoicesController,
} from './invoices.controller.js';
import { InvoicesService } from './invoices.service.js';
import { InvoiceStore } from './invoice-store.service.js';
import { InvoiceGenerationService } from './invoice-generation.service.js';
import { InvoicePaymentsService } from './invoice-payments.service.js';
import { InvoiceProofStorage } from './invoice-proof-storage.service.js';
import { InvoicePdfService } from './invoice-pdf.service.js';
import { InvoiceAutomationService } from './invoice-automation.service.js';
import { ParentsModule } from '../parents/parents.module.js';
import { PaymentSubmissionEntity } from './entities/payment-submission.entity.js';
import { PaymentSubmissionsService } from './payment-submissions.service.js';
import { ParentInvoicesService } from './parent-invoices.service.js';
import {
  ParentInvoicesController,
  PaymentSubmissionsController,
} from './payment-submissions.controller.js';

@Module({
  imports: [
    ParentsModule,
    TypeOrmModule.forFeature([
      InvoiceEntity,
      PaymentSubmissionEntity,
      InvoiceItemEntity,
      InvoicePaymentEntity,
      InvoiceEventEntity,
      InvoiceSettingsEntity,
      InvoiceSequenceEntity,
    ]),
  ],
  controllers: [
    PaymentSubmissionsController,
    InvoicesController,
    InvoiceBankController,
    ParentInvoicesController,
  ],
  providers: [
    InvoicesService,
    InvoiceStore,
    PaymentSubmissionsService,
    ParentInvoicesService,
    InvoiceGenerationService,
    InvoicePaymentsService,
    InvoiceProofStorage,
    InvoicePdfService,
    InvoiceAutomationService,
  ],
})
export class InvoicesModule {}
