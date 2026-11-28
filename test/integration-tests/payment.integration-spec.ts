import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { randomUUID } from 'node:crypto';
import { ProcessPaymentDto } from '../../src/modules/payment/dto/process-payment.dto';
import { PaymentController } from '../../src/modules/payment/payment.controller';
import { PaymentService } from '../../src/modules/payment/payment.service';
import { ProcessedEventEntity } from '../../src/modules/payment/entities/process-event.entity';
import { OutboxEventEntity } from '../../src/modules/payment/entities/outbox-event.entity';
import { PaymentEntity } from '../../src/modules/payment/entities/payment.entity';
import { OutboxPublisher } from '../../src/modules/payment/outbox/outbox.publisher';
import { PaymentEventProducer } from '../../src/modules/payment/kafka/payment-event.producer';
import { PaymentStatusEnum } from '../../src/modules/payment/enums/payment-status.enum';
import { OutboxStatusEnum } from '../../src/modules/payment/enums/outbox-status.enum';
import { InitialPaymentSchema1791909622822 } from '../../src/database/migrations/1791909622822-InitialPaymentSchema';
import { FixProcessedEventIdentity1791909622823 } from '../../src/database/migrations/1791909622823-FixProcessedEventIdentity';
import { AlignPaymentStatusEnum1791909622824 } from '../../src/database/migrations/1791909622824-AlignPaymentStatusEnum';

const testIfDb = process.env.TEST_DATABASE_URL ? describe : describe.skip;

const incoming: ProcessPaymentDto = {
  eventId: '48185ec2-93bb-4904-a7b8-fc55a5d998fa',
  bookingId: '7be8c4f1-037b-4b6f-9a5b-3b2dc5a288c2',
  userId: 'ecc0ca8d-871b-4ee3-94f4-acf9707d5046',
  totalPrice: 99.25,
  currency: 'USD',
  idempotencyKey: 'checkout-001',
};

const newId = (): string => randomUUID();

testIfDb(
  'PaymentController + PaymentService + OutboxPublisher (PostgreSQL integration)',
  () => {
    let db: DataSource;
    let module: TestingModule;
    let controller: PaymentController;
    let service: PaymentService;
    let outbox: OutboxPublisher;

    const publish = jest.fn<
      Promise<void>,
      [string, string, Record<string, unknown>]
    >();

    const expectRecordCounts = async (
      payments: number,
      processedEvents: number,
      outboxEvents: number,
    ): Promise<void> => {
      expect(await db.getRepository(PaymentEntity).count()).toBe(payments);

      expect(await db.getRepository(ProcessedEventEntity).count()).toBe(
        processedEvents,
      );

      expect(await db.getRepository(OutboxEventEntity).count()).toBe(
        outboxEvents,
      );
    };

    beforeAll(async () => {
      const databaseUrl = process.env.TEST_DATABASE_URL!;

      const databaseName = new URL(databaseUrl).pathname.slice(1);

      const allowedTestDatabases = new Set(['payment_test', 'payment_test_v2']);

      if (!allowedTestDatabases.has(databaseName)) {
        throw new Error(
          'Integration tests must use payment_test or payment_test_v2.',
        );
      }

      db = new DataSource({
        type: 'postgres',
        url: databaseUrl,

        entities: [PaymentEntity, ProcessedEventEntity, OutboxEventEntity],

        migrations: [
          InitialPaymentSchema1791909622822,
          FixProcessedEventIdentity1791909622823,
          AlignPaymentStatusEnum1791909622824,
        ],

        migrationsTransactionMode: 'all',
        migrationsTableName: 'migrations',

        synchronize: false,
        logging: false,
      });

      await db.initialize();

      const databaseRows: unknown = await db.query(
        'SELECT current_database() AS database_name',
      );

      if (!Array.isArray(databaseRows) || databaseRows.length !== 1) {
        throw new Error('Unable to verify the connected test database.');
      }

      const databaseRow: unknown = databaseRows[0];

      if (
        typeof databaseRow !== 'object' ||
        databaseRow === null ||
        !('database_name' in databaseRow) ||
        databaseRow.database_name !== databaseName
      ) {
        throw new Error(
          'Connected database does not match the expected test database.',
        );
      }

      await db.query('CREATE EXTENSION IF NOT EXISTS "uuid-ossp"');

      await db.runMigrations();

      module = await Test.createTestingModule({
        controllers: [PaymentController],

        providers: [
          PaymentService,
          OutboxPublisher,

          {
            provide: DataSource,
            useValue: db,
          },

          {
            provide: PaymentEventProducer,
            useValue: {
              publisher: publish,
            },
          },
        ],
      }).compile();

      controller = module.get(PaymentController);
      service = module.get(PaymentService);
      outbox = module.get(OutboxPublisher);
    });

    beforeEach(async () => {
      jest.resetAllMocks();

      publish.mockResolvedValue(undefined);

      await db.query(
        `TRUNCATE TABLE
          outbox_events,
          processed_events,
          payments
         RESTART IDENTITY`,
      );
    });

    afterAll(async () => {
      try {
        if (module) {
          await module.close();
        }
      } finally {
        if (db?.isInitialized) {
          await db.destroy();
        }
      }
    });

    it('persists payment, processed event and outbox record in one committed transaction', async () => {
      await expect(
        controller.handleBookingCreated(incoming),
      ).resolves.toBeUndefined();

      await expectRecordCounts(1, 1, 1);

      const payment = await db.getRepository(PaymentEntity).findOneByOrFail({
        bookingId: incoming.bookingId,
      });

      expect(payment.bookingId).toBe(incoming.bookingId);
      expect(payment.userId).toBe(incoming.userId);
      expect(payment.amount).toBe('99.25');
      expect(payment.currency.trim()).toBe(incoming.currency);
      expect(payment.idempotencyKey).toBe(incoming.idempotencyKey);
      expect(payment.status).toBe(PaymentStatusEnum.SUCCESS);
      expect(payment.failureReason).toBeNull();

      const processedEvent = await db
        .getRepository(ProcessedEventEntity)
        .findOneByOrFail({
          bookingId: incoming.bookingId,
          eventType: 'booking.create',
        });

      expect(processedEvent.eventId).toBe(incoming.eventId);
      expect(processedEvent.processedAt).toBeInstanceOf(Date);

      const evt = await db.getRepository(OutboxEventEntity).findOneByOrFail({
        aggregateId: payment.id,
      });

      expect(evt.aggregateType).toBe('PAYMENT');
      expect(evt.type).toBe('payment.completed');
      expect(evt.status).toBe(OutboxStatusEnum.PENDING);
      expect(evt.retryCount).toBe(0);

      expect(evt.payload).toEqual(
        expect.objectContaining({
          paymentId: payment.id,
          bookingId: incoming.bookingId,
          userId: incoming.userId,
          amount: '99.25',
          currency: incoming.currency,
          status: PaymentStatusEnum.SUCCESS,
        }),
      );
    });

    it('ignores identical duplicate booking requests without creating additional records', async () => {
      await service.processBookingPayment(incoming);

      const originalPayment = await db
        .getRepository(PaymentEntity)
        .findOneByOrFail({
          bookingId: incoming.bookingId,
        });

      await service.processBookingPayment(incoming);

      await expectRecordCounts(1, 1, 1);

      const existingPayment = await db
        .getRepository(PaymentEntity)
        .findOneByOrFail({
          bookingId: incoming.bookingId,
        });

      expect(existingPayment.id).toBe(originalPayment.id);
      expect(existingPayment.amount).toBe(originalPayment.amount);
      expect(existingPayment.status).toBe(originalPayment.status);
    });

    it('processes distinct bookings for the same business event', async () => {
      const secondBooking: ProcessPaymentDto = {
        ...incoming,
        bookingId: newId(),
        idempotencyKey: 'checkout-002',
      };

      await service.processBookingPayment(incoming);
      await service.processBookingPayment(secondBooking);

      await expectRecordCounts(2, 2, 2);

      const processedEvents = await db
        .getRepository(ProcessedEventEntity)
        .findBy({
          eventId: incoming.eventId,
          eventType: 'booking.create',
        });

      expect(processedEvents).toHaveLength(2);

      expect(processedEvents.map((event) => event.bookingId)).toEqual(
        expect.arrayContaining([incoming.bookingId, secondBooking.bookingId]),
      );

      await outbox.publishPendingEvents();

      expect(publish).toHaveBeenCalledTimes(2);

      expect(
        await db.getRepository(OutboxEventEntity).countBy({
          status: OutboxStatusEnum.PROCESSED,
        }),
      ).toBe(2);
    });

    it('processes distinct bookings belonging to different business events', async () => {
      const secondBooking: ProcessPaymentDto = {
        ...incoming,
        eventId: newId(),
        bookingId: newId(),
        idempotencyKey: 'checkout-002',
      };

      await service.processBookingPayment(incoming);
      await service.processBookingPayment(secondBooking);

      await expectRecordCounts(2, 2, 2);
    });

    it('rejects the same booking with a different business event ID', async () => {
      await service.processBookingPayment(incoming);

      await expect(
        service.processBookingPayment({
          ...incoming,
          eventId: newId(),
        }),
      ).rejects.toThrow('Conflicting business event');

      await expectRecordCounts(1, 1, 1);

      const processedEvent = await db
        .getRepository(ProcessedEventEntity)
        .findOneByOrFail({
          bookingId: incoming.bookingId,
          eventType: 'booking.create',
        });

      expect(processedEvent.eventId).toBe(incoming.eventId);
    });

    it.each([
      {
        field: 'payment amount',
        changes: {
          totalPrice: 199.25,
        },
      },
      {
        field: 'user ID',
        changes: {
          userId: '6c69b342-d6f4-4c7e-9b77-4d5d87a0d111',
        },
      },
      {
        field: 'currency',
        changes: {
          currency: 'EUR',
        },
      },
      {
        field: 'idempotency key',
        changes: {
          idempotencyKey: 'conflicting-checkout-key',
        },
      },
    ])(
      'rejects conflicting $field for the same booking',
      async ({ changes }) => {
        await service.processBookingPayment(incoming);

        await expect(
          service.processBookingPayment({
            ...incoming,
            ...changes,
          }),
        ).rejects.toThrow('Conflicting payment request');

        await expectRecordCounts(1, 1, 1);

        const payment = await db.getRepository(PaymentEntity).findOneByOrFail({
          bookingId: incoming.bookingId,
        });

        expect(payment.amount).toBe('99.25');
        expect(payment.userId).toBe(incoming.userId);
        expect(payment.currency.trim()).toBe(incoming.currency);
        expect(payment.idempotencyKey).toBe(incoming.idempotencyKey);
      },
    );

    it('rejects reuse of an idempotency key across distinct bookings', async () => {
      await service.processBookingPayment(incoming);

      const secondBooking: ProcessPaymentDto = {
        ...incoming,
        bookingId: newId(),
      };

      await expect(
        service.processBookingPayment(secondBooking),
      ).rejects.toMatchObject({
        driverError: {
          code: '23505',
          constraint: 'UQ_59dcef70bd19850783c84f840e5',
        },
      });

      await expectRecordCounts(1, 1, 1);

      expect(
        await db.getRepository(ProcessedEventEntity).countBy({
          bookingId: secondBooking.bookingId,
        }),
      ).toBe(0);
    });

    it('rejects an existing processed event without a corresponding payment', async () => {
      await db.getRepository(ProcessedEventEntity).insert({
        bookingId: incoming.bookingId,
        eventId: incoming.eventId,
        eventType: 'booking.create',
      });

      await expect(service.processBookingPayment(incoming)).rejects.toThrow(
        'Processed event exists without a payment',
      );

      await expectRecordCounts(0, 1, 0);
    });

    it('rejects an existing payment without a processed event marker', async () => {
      await db.getRepository(PaymentEntity).insert({
        bookingId: incoming.bookingId,
        userId: incoming.userId,
        amount: incoming.totalPrice.toFixed(2),
        currency: incoming.currency,
        status: PaymentStatusEnum.SUCCESS,
        idempotencyKey: incoming.idempotencyKey,
        failureReason: null,
      });

      await expect(service.processBookingPayment(incoming)).rejects.toThrow(
        'Payment exists without a processed event marker',
      );

      await expectRecordCounts(1, 0, 0);
    });

    it('supports the PENDING_PAYMENT status in the migrated database schema', async () => {
      await db.getRepository(PaymentEntity).insert({
        bookingId: incoming.bookingId,
        userId: incoming.userId,
        amount: incoming.totalPrice.toFixed(2),
        currency: incoming.currency,
        idempotencyKey: incoming.idempotencyKey,
        failureReason: null,
      });

      const payment = await db.getRepository(PaymentEntity).findOneByOrFail({
        bookingId: incoming.bookingId,
      });

      expect(payment.status).toBe(PaymentStatusEnum.PENDING_PAYMENT);
    });

    it('rolls back the entire transaction when outbox insertion fails', async () => {
      await db.query(
        `ALTER TABLE outbox_events
         ADD CONSTRAINT test_reject_pending
         CHECK (status <> 'PENDING')`,
      );

      try {
        await expect(
          service.processBookingPayment(incoming),
        ).rejects.toMatchObject({
          driverError: {
            code: '23514',
            constraint: 'test_reject_pending',
          },
        });

        await expectRecordCounts(0, 0, 0);
      } finally {
        await db.query(
          `ALTER TABLE outbox_events
           DROP CONSTRAINT test_reject_pending`,
        );
      }

      // Verify that the booking can be retried successfully
      // after the database failure has been resolved.

      await service.processBookingPayment(incoming);

      await expectRecordCounts(1, 1, 1);
    });

    it('processes concurrent identical booking requests only once', async () => {
      await Promise.all([
        service.processBookingPayment(incoming),
        service.processBookingPayment(incoming),
      ]);

      await expectRecordCounts(1, 1, 1);
    });

    it('processes concurrent distinct bookings for the same business event', async () => {
      const secondBooking: ProcessPaymentDto = {
        ...incoming,
        bookingId: newId(),
        idempotencyKey: 'checkout-002',
      };

      await Promise.all([
        service.processBookingPayment(incoming),
        service.processBookingPayment(secondBooking),
      ]);

      await expectRecordCounts(2, 2, 2);

      const payments = await db.getRepository(PaymentEntity).find();

      expect(payments.map((payment) => payment.bookingId)).toEqual(
        expect.arrayContaining([incoming.bookingId, secondBooking.bookingId]),
      );
    });

    it('accepts only one concurrent request when payment details conflict', async () => {
      const conflictingBooking: ProcessPaymentDto = {
        ...incoming,
        totalPrice: 199.25,
      };

      const results = await Promise.allSettled([
        service.processBookingPayment(incoming),
        service.processBookingPayment(conflictingBooking),
      ]);

      const fulfilled = results.filter(
        (result) => result.status === 'fulfilled',
      );

      const rejected = results.filter((result) => result.status === 'rejected');

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);

      const rejectedResult = rejected[0];

      if (rejectedResult?.status !== 'rejected') {
        throw new Error('Expected a rejected payment request');
      }

      const reason: unknown = rejectedResult.reason;

      expect(reason).toBeInstanceOf(Error);

      if (!(reason instanceof Error)) {
        throw new Error('Expected rejection reason to be an Error');
      }

      expect(reason.message).toContain('Conflicting payment request');

      await expectRecordCounts(1, 1, 1);

      const payment = await db.getRepository(PaymentEntity).findOneByOrFail({
        bookingId: incoming.bookingId,
      });

      const expectedAmount =
        results[0].status === 'fulfilled' ? '99.25' : '199.25';

      expect(payment.amount).toBe(expectedAmount);

      const evt = await db.getRepository(OutboxEventEntity).findOneByOrFail({
        aggregateId: payment.id,
      });

      expect(evt.payload).toEqual(
        expect.objectContaining({
          amount: expectedAmount,
        }),
      );
    });

    it('publishes pending event and marks it PROCESSED in PostgreSQL', async () => {
      await service.processBookingPayment(incoming);

      await outbox.publishPendingEvents();

      const evt = await db.getRepository(OutboxEventEntity).findOneByOrFail({
        type: 'payment.completed',
      });

      expect(publish).toHaveBeenCalledTimes(1);

      expect(publish).toHaveBeenCalledWith(evt.type, evt.id, evt.payload);

      expect(evt.status).toBe(OutboxStatusEnum.PROCESSED);

      expect(evt.processedAt).toBeInstanceOf(Date);
      expect(evt.retryCount).toBe(0);
    });

    it('does not publish an already processed outbox event again during normal polling', async () => {
      await service.processBookingPayment(incoming);

      await outbox.publishPendingEvents();
      await outbox.publishPendingEvents();

      expect(publish).toHaveBeenCalledTimes(1);

      expect(
        await db.getRepository(OutboxEventEntity).countBy({
          status: OutboxStatusEnum.PROCESSED,
        }),
      ).toBe(1);
    });

    it('retains pending events when Kafka mock rejects, then succeeds on retry', async () => {
      await service.processBookingPayment(incoming);

      publish.mockRejectedValueOnce(new Error('Kafka offline'));

      await outbox.publishPendingEvents();

      let evt = await db.getRepository(OutboxEventEntity).findOneByOrFail({
        type: 'payment.completed',
      });

      expect(evt.status).toBe(OutboxStatusEnum.PENDING);

      expect(evt.retryCount).toBe(1);
      expect(evt.processedAt).toBeNull();

      await outbox.publishPendingEvents();

      evt = await db.getRepository(OutboxEventEntity).findOneByOrFail({
        id: evt.id,
      });

      expect(evt.status).toBe(OutboxStatusEnum.PROCESSED);

      expect(evt.retryCount).toBe(1);
      expect(evt.processedAt).toBeInstanceOf(Date);

      expect(publish).toHaveBeenCalledTimes(2);

      expect(publish.mock.calls[0][1]).toBe(evt.id);
      expect(publish.mock.calls[1][1]).toBe(evt.id);
    });

    it('marks repeatedly undeliverable event FAILED after five retries', async () => {
      await service.processBookingPayment(incoming);

      publish.mockRejectedValue(new Error('Kafka offline'));

      for (let i = 0; i < 5; i++) {
        await outbox.publishPendingEvents();
      }

      const evt = await db.getRepository(OutboxEventEntity).findOneByOrFail({
        type: 'payment.completed',
      });

      expect(evt.retryCount).toBe(5);
      expect(evt.status).toBe(OutboxStatusEnum.FAILED);
      expect(evt.processedAt).toBeNull();

      expect(publish).toHaveBeenCalledTimes(5);

      // FAILED events must not be selected by normal polling.

      await outbox.publishPendingEvents();

      expect(publish).toHaveBeenCalledTimes(5);
    });
  },
);
