import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ProcessPaymentDto } from './dto/process-payment.dto';
import { ProcessedEventEntity } from './entities/process-event.entity';
import { PaymentEntity } from './entities/payment.entity';
import { PaymentStatusEnum } from './enums/payment-status.enum';
import { OutboxEventEntity } from './entities/outbox-event.entity';
import { OutboxStatusEnum } from './enums/outbox-status.enum';

@Injectable()
export class PaymentService {
  private readonly logger = new Logger(PaymentService.name);

  private static readonly BOOKING_CREATED_EVENT = 'booking.create';

  constructor(private readonly datasource: DataSource) {}

  async processBookingPayment(payload: ProcessPaymentDto): Promise<void> {
    const { eventId, bookingId, userId, totalPrice, currency, idempotencyKey } =
      payload;

    const eventType = PaymentService.BOOKING_CREATED_EVENT;
    const amount = totalPrice.toFixed(2);

    const queryRunner = this.datasource.createQueryRunner();

    try {
      await queryRunner.connect();

      await queryRunner.startTransaction('READ COMMITTED');

      const result = await queryRunner.manager
        .createQueryBuilder()
        .insert()
        .into(ProcessedEventEntity)
        .values({
          bookingId,
          eventId,
          eventType,
        })
        .orIgnore()
        .returning('booking_id')
        .execute();

      if (!Array.isArray(result.raw)) {
        throw new Error(
          `Unexpected processed-event insert result for booking ${bookingId}`,
        );
      }

      const isNewOperation = result.raw.length > 0;

      if (!isNewOperation) {
        const processedEvent = await queryRunner.manager.findOne(
          ProcessedEventEntity,
          {
            where: {
              bookingId,
              eventType,
            },
          },
        );

        if (!processedEvent) {
          throw new Error(
            `Processed event record missing for booking ${bookingId}`,
          );
        }

        if (processedEvent.eventId !== eventId) {
          throw new Error(
            `Conflicting business event for booking ${bookingId}`,
          );
        }
      }

      const existingPayment = await queryRunner.manager.findOne(PaymentEntity, {
        where: {
          bookingId,
        },
      });

      if (existingPayment) {
        if (isNewOperation) {
          throw new Error(
            `Payment exists without a processed event marker for booking ${bookingId}`,
          );
        }

        if (
          existingPayment.userId !== userId ||
          existingPayment.idempotencyKey !== idempotencyKey ||
          existingPayment.amount !== amount ||
          existingPayment.currency.trim() !== currency
        ) {
          throw new Error(
            `Conflicting payment request for booking ${bookingId}`,
          );
        }

        await queryRunner.commitTransaction();

        this.logger.warn(
          `Duplicate payment request ignored for booking: ${bookingId}`,
        );

        return;
      }

      if (!isNewOperation) {
        throw new Error(
          `Processed event exists without a payment for booking ${bookingId}`,
        );
      }

      const isSuccess = totalPrice > 0;

      const status = isSuccess
        ? PaymentStatusEnum.SUCCESS
        : PaymentStatusEnum.FAILED;

      const payment = queryRunner.manager.create(PaymentEntity, {
        bookingId,
        userId,
        amount,
        currency,
        status,
        idempotencyKey,
        failureReason: isSuccess ? null : 'PAYMENT_FAILED',
      });

      const savedPayment = await queryRunner.manager.save(payment);

      const outboxEvent = queryRunner.manager.create(OutboxEventEntity, {
        aggregateType: 'PAYMENT',
        aggregateId: savedPayment.id,
        type: isSuccess ? 'payment.completed' : 'payment.failed',
        payload: {
          paymentId: savedPayment.id,
          bookingId: savedPayment.bookingId,
          userId: savedPayment.userId,
          amount: savedPayment.amount,
          currency: savedPayment.currency,
          status: savedPayment.status,
        },
        status: OutboxStatusEnum.PENDING,
        retryCount: 0,
      });

      await queryRunner.manager.save(outboxEvent);

      await queryRunner.commitTransaction();

      this.logger.log(
        `Payment successfully processed for booking: ${bookingId}`,
      );
    } catch (error: unknown) {
      if (queryRunner.isTransactionActive) {
        await queryRunner.rollbackTransaction();
      }

      this.logger.error(
        `Payment processing failed for booking: ${bookingId}`,
        error instanceof Error ? error.stack : String(error),
      );

      throw error;
    } finally {
      await queryRunner.release();
    }
  }
}
