import { PaymentSettingsService } from './payment-settings.service';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { OrdersModule } from '../orders/orders.module';
import { PaymentAttemptService } from './payment-attempt.service';
import { PaymentCallbackInboxService } from './payment-callback-inbox.service';
import { PaymentFinalizationService } from './payment-finalization.service';
import { PaymentIntentService } from './payment-intent.service';
import { PaymentReconciliationProcessor } from './payment-reconciliation.processor';
import { PaymentReverseService } from './payment-reverse.service';
import { FinancialReviewService } from './financial-review.service';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { SepClient } from './providers/sep/sep.client';
import { sepConfigProvider } from './providers/sep/sep.config';
import { zarinpalConfigProvider } from './providers/zarinpal/zarinpal.config';
import { ZarinpalClient } from './providers/zarinpal/zarinpal.client';
import { ZarinpalPaymentsService } from './zarinpal-payments.service';

@Module({
  imports: [AuthModule, OrdersModule],
  controllers: [PaymentsController],
  providers: [
    PaymentSettingsService,
    sepConfigProvider,
    zarinpalConfigProvider,
    ZarinpalClient,
    ZarinpalPaymentsService,
    SepClient,
    PaymentIntentService,
    PaymentAttemptService,
    PaymentCallbackInboxService,
    PaymentFinalizationService,
    FinancialReviewService,
    PaymentReverseService,
    PaymentReconciliationProcessor,
    PaymentsService,
  ],
  exports: [
    PaymentSettingsService,
    PaymentsService,
    PaymentIntentService,
    PaymentAttemptService,
    PaymentFinalizationService,
    FinancialReviewService,
    PaymentReverseService,
    PaymentReconciliationProcessor,
  ],
})
export class PaymentsModule {}
