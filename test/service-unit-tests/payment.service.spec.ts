import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { PaymentService } from '../../src/modules/payment/payment.service';
import { ProcessPaymentDto } from '../../src/modules/payment/dto/process-payment.dto';
import { PaymentEntity } from '../../src/modules/payment/entities/payment.entity';
import { ProcessedEventEntity } from '../../src/modules/payment/entities/process-event.entity';
import { OutboxEventEntity } from '../../src/modules/payment/entities/outbox-event.entity';
import { PaymentStatusEnum } from '../../src/modules/payment/enums/payment-status.enum';
import { OutboxStatusEnum } from '../../src/modules/payment/enums/outbox-status.enum';

const payload: ProcessPaymentDto = {
  eventId: 'a6f9da14-3886-4df2-8e19-4e49a14061e2',
  bookingId: 'b3b368ea-b65f-4d9c-a484-2dfdebb46c49',
  userId: '0a4af7c2-11dc-4a0b-a5d0-5b6b5c80e4e1',
  totalPrice: 200.25,
  currency: 'USD',
  idempotencyKey: 'idempotency-001',
};

const paymentId = 'c7b5d074-b5c5-48e0-82ee-4028ed1a4b99';

const eventType = 'booking.create';

const existingProcessedEvent = {
  bookingId: payload.bookingId,
  eventId: payload.eventId,
  eventType,
};

const existingPayment = {
  id: paymentId,
  bookingId: payload.bookingId,
  userId: payload.userId,
  idempotencyKey: payload.idempotencyKey,
  amount: '200.25',
  currency: 'USD',
  status: PaymentStatusEnum.SUCCESS,
};

type MockEntity = Record<string, unknown>;

type MockFindOneResult =
  typeof existingProcessedEvent | typeof existingPayment | null;

type MockFindOneOptions = {
  where: Record<string, string>;
};

type MockInsertResult = {
  raw: unknown;
};

describe('PaymentService (unit)', () => {
  let service: PaymentService;
  let module: TestingModule;

  const execute = jest.fn<Promise<MockInsertResult>, []>();

  const findOne = jest.fn<
    Promise<MockFindOneResult>,
    [unknown, MockFindOneOptions]
  >();

  const create = jest.fn<MockEntity, [unknown, MockEntity]>();

  const save = jest.fn<Promise<MockEntity>, [MockEntity]>();

  const returning = jest.fn<{ execute: typeof execute }, [string]>();

  const orIgnore = jest.fn<{ returning: typeof returning }, []>();

  const values = jest.fn<{ orIgnore: typeof orIgnore }, [MockEntity]>();

  const into = jest.fn<{ values: typeof values }, [unknown]>();

  const insert = jest.fn<{ into: typeof into }, []>();

  const createQueryBuilder = jest.fn<{ insert: typeof insert }, []>();

  const runner = {
    connect: jest.fn<Promise<void>, []>(),

    startTransaction: jest.fn<Promise<void>, [string?]>(),

    commitTransaction: jest.fn<Promise<void>, []>(),

    rollbackTransaction: jest.fn<Promise<void>, []>(),

    release: jest.fn<Promise<void>, []>(),

    isTransactionActive: false,

    manager: {
      createQueryBuilder,
      findOne,
      create,
      save,
    },
  };

  const source = {
    createQueryRunner: jest.fn<typeof runner, []>(),
  };

  beforeEach(async () => {
    jest.resetAllMocks();

    runner.isTransactionActive = false;

    runner.connect.mockResolvedValue(undefined);

    runner.startTransaction.mockImplementation(() => {
      runner.isTransactionActive = true;

      return Promise.resolve();
    });

    runner.commitTransaction.mockImplementation(() => {
      runner.isTransactionActive = false;

      return Promise.resolve();
    });

    runner.rollbackTransaction.mockImplementation(() => {
      runner.isTransactionActive = false;

      return Promise.resolve();
    });

    runner.release.mockResolvedValue(undefined);

    execute.mockResolvedValue({
      raw: [
        {
          booking_id: payload.bookingId,
        },
      ],
    });

    returning.mockReturnValue({
      execute,
    });

    orIgnore.mockReturnValue({
      returning,
    });

    values.mockReturnValue({
      orIgnore,
    });

    into.mockReturnValue({
      values,
    });

    insert.mockReturnValue({
      into,
    });

    createQueryBuilder.mockReturnValue({
      insert,
    });

    findOne.mockResolvedValue(null);

    create.mockImplementation((_entity, data) => data);

    save.mockImplementation((entity) =>
      Promise.resolve({
        id: paymentId,
        ...entity,
      }),
    );

    source.createQueryRunner.mockReturnValue(runner);

    module = await Test.createTestingModule({
      providers: [
        PaymentService,
        {
          provide: DataSource,
          useValue: source,
        },
      ],
    }).compile();

    service = module.get(PaymentService);
  });

  afterEach(async () => {
    if (module) {
      await module.close();
    }
  });

  const mockDuplicateOperation = (
    marker: typeof existingProcessedEvent | null = existingProcessedEvent,

    payment: typeof existingPayment | null = existingPayment,
  ): void => {
    execute.mockResolvedValueOnce({
      raw: [],
    });

    findOne.mockResolvedValueOnce(marker).mockResolvedValueOnce(payment);
  };

  const expectCommittedTransaction = (): void => {
    expect(runner.commitTransaction).toHaveBeenCalledTimes(1);

    expect(runner.rollbackTransaction).not.toHaveBeenCalled();

    expect(runner.release).toHaveBeenCalledTimes(1);
  };

  const expectRolledBackTransaction = (): void => {
    expect(runner.rollbackTransaction).toHaveBeenCalledTimes(1);

    expect(runner.commitTransaction).not.toHaveBeenCalled();

    expect(runner.release).toHaveBeenCalledTimes(1);
  };

  it('commits a successful payment and matching pending outbox event atomically', async () => {
    await service.processBookingPayment(payload);

    expect(source.createQueryRunner).toHaveBeenCalledTimes(1);

    expect(runner.connect).toHaveBeenCalledTimes(1);

    expect(runner.startTransaction).toHaveBeenCalledTimes(1);

    expect(runner.startTransaction).toHaveBeenCalledWith('READ COMMITTED');

    expect(into).toHaveBeenCalledWith(ProcessedEventEntity);

    expect(values).toHaveBeenCalledWith({
      bookingId: payload.bookingId,
      eventId: payload.eventId,
      eventType: 'booking.create',
    });

    expect(orIgnore).toHaveBeenCalledTimes(1);

    expect(returning).toHaveBeenCalledWith('booking_id');

    expect(execute).toHaveBeenCalledTimes(1);

    expect(findOne).toHaveBeenCalledTimes(1);

    expect(findOne).toHaveBeenCalledWith(PaymentEntity, {
      where: {
        bookingId: payload.bookingId,
      },
    });

    expect(create).toHaveBeenCalledWith(PaymentEntity, {
      bookingId: payload.bookingId,
      userId: payload.userId,
      amount: '200.25',
      currency: payload.currency,
      status: PaymentStatusEnum.SUCCESS,
      idempotencyKey: payload.idempotencyKey,
      failureReason: null,
    });

    expect(create).toHaveBeenCalledWith(OutboxEventEntity, {
      aggregateType: 'PAYMENT',
      aggregateId: paymentId,
      type: 'payment.completed',

      payload: {
        paymentId,
        bookingId: payload.bookingId,
        userId: payload.userId,
        amount: '200.25',
        currency: payload.currency,
        status: PaymentStatusEnum.SUCCESS,
      },

      status: OutboxStatusEnum.PENDING,
      retryCount: 0,
    });

    expect(save).toHaveBeenCalledTimes(2);

    expectCommittedTransaction();
  });

  it('ignores an identical duplicate booking after validating the processed event and payment', async () => {
    mockDuplicateOperation();

    await service.processBookingPayment(payload);

    expect(findOne).toHaveBeenCalledTimes(2);

    expect(findOne).toHaveBeenNthCalledWith(1, ProcessedEventEntity, {
      where: {
        bookingId: payload.bookingId,
        eventType: 'booking.create',
      },
    });

    expect(findOne).toHaveBeenNthCalledWith(2, PaymentEntity, {
      where: {
        bookingId: payload.bookingId,
      },
    });

    expect(create).not.toHaveBeenCalled();

    expect(save).not.toHaveBeenCalled();

    expectCommittedTransaction();
  });

  it('rejects a duplicate booking associated with a different business event ID', async () => {
    mockDuplicateOperation({
      ...existingProcessedEvent,
      eventId: '48185ec2-93bb-4904-a7b8-fc55a5d998fa',
    });

    await expect(service.processBookingPayment(payload)).rejects.toThrow(
      'Conflicting business event',
    );

    expect(findOne).toHaveBeenCalledTimes(1);

    expect(create).not.toHaveBeenCalled();

    expect(save).not.toHaveBeenCalled();

    expectRolledBackTransaction();
  });

  it.each([
    {
      field: 'user ID',
      changes: {
        userId: 'another-user',
      },
    },
    {
      field: 'idempotency key',
      changes: {
        idempotencyKey: 'different-key',
      },
    },
    {
      field: 'payment amount',
      changes: {
        amount: '999.00',
      },
    },
    {
      field: 'currency',
      changes: {
        currency: 'EUR',
      },
    },
  ])('rejects a conflicting existing payment: $field', async ({ changes }) => {
    mockDuplicateOperation(existingProcessedEvent, {
      ...existingPayment,
      ...changes,
    });

    await expect(service.processBookingPayment(payload)).rejects.toThrow(
      'Conflicting payment request',
    );

    expect(findOne).toHaveBeenCalledTimes(2);

    expect(create).not.toHaveBeenCalled();

    expect(save).not.toHaveBeenCalled();

    expectRolledBackTransaction();
  });

  it('rejects an ignored insert when the processed event record cannot be found', async () => {
    mockDuplicateOperation(null);

    await expect(service.processBookingPayment(payload)).rejects.toThrow(
      'Processed event record missing',
    );

    expect(findOne).toHaveBeenCalledTimes(1);

    expect(create).not.toHaveBeenCalled();

    expect(save).not.toHaveBeenCalled();

    expectRolledBackTransaction();
  });

  it('rejects a processed event without a corresponding payment', async () => {
    mockDuplicateOperation(existingProcessedEvent, null);

    await expect(service.processBookingPayment(payload)).rejects.toThrow(
      'Processed event exists without a payment',
    );

    expect(findOne).toHaveBeenCalledTimes(2);

    expect(create).not.toHaveBeenCalled();

    expect(save).not.toHaveBeenCalled();

    expectRolledBackTransaction();
  });

  it('rejects an existing payment without a processed event marker', async () => {
    findOne.mockResolvedValueOnce(existingPayment);

    await expect(service.processBookingPayment(payload)).rejects.toThrow(
      'Payment exists without a processed event marker',
    );

    expect(findOne).toHaveBeenCalledTimes(1);

    expect(create).not.toHaveBeenCalled();

    expect(save).not.toHaveBeenCalled();

    expectRolledBackTransaction();
  });

  it('rejects an unexpected processed-event insert result', async () => {
    execute.mockResolvedValueOnce({
      raw: null,
    });

    await expect(service.processBookingPayment(payload)).rejects.toThrow(
      'Unexpected processed-event insert result',
    );

    expect(findOne).not.toHaveBeenCalled();

    expect(create).not.toHaveBeenCalled();

    expect(save).not.toHaveBeenCalled();

    expectRolledBackTransaction();
  });

  it('records a failed payment and payment.failed outbox when amount is zero in a direct method call', async () => {
    await service.processBookingPayment({
      ...payload,
      totalPrice: 0,
    });

    expect(create).toHaveBeenCalledWith(PaymentEntity, {
      bookingId: payload.bookingId,
      userId: payload.userId,
      amount: '0.00',
      currency: payload.currency,
      status: PaymentStatusEnum.FAILED,
      idempotencyKey: payload.idempotencyKey,
      failureReason: 'PAYMENT_FAILED',
    });

    expect(create).toHaveBeenCalledWith(OutboxEventEntity, {
      aggregateType: 'PAYMENT',
      aggregateId: paymentId,
      type: 'payment.failed',

      payload: {
        paymentId,
        bookingId: payload.bookingId,
        userId: payload.userId,
        amount: '0.00',
        currency: payload.currency,
        status: PaymentStatusEnum.FAILED,
      },

      status: OutboxStatusEnum.PENDING,
      retryCount: 0,
    });

    expect(save).toHaveBeenCalledTimes(2);

    expectCommittedTransaction();
  });

  it('rolls back and releases the query runner when processed-event insertion fails', async () => {
    execute.mockRejectedValueOnce(new Error('processed event insert failed'));

    await expect(service.processBookingPayment(payload)).rejects.toThrow(
      'processed event insert failed',
    );

    expect(findOne).not.toHaveBeenCalled();

    expect(save).not.toHaveBeenCalled();

    expectRolledBackTransaction();
  });

  it('rolls back and releases the query runner when payment insertion fails', async () => {
    save.mockRejectedValueOnce(new Error('database insert failed'));

    await expect(service.processBookingPayment(payload)).rejects.toThrow(
      'database insert failed',
    );

    expect(save).toHaveBeenCalledTimes(1);

    expectRolledBackTransaction();
  });

  it('rolls back when outbox insertion fails to prevent a partial commit', async () => {
    save
      .mockResolvedValueOnce(existingPayment)
      .mockRejectedValueOnce(new Error('outbox insert failed'));

    await expect(service.processBookingPayment(payload)).rejects.toThrow(
      'outbox insert failed',
    );

    expect(save).toHaveBeenCalledTimes(2);

    expectRolledBackTransaction();
  });

  it('attempts rollback when transaction commit fails and the transaction remains active', async () => {
    runner.commitTransaction.mockRejectedValueOnce(new Error('commit failed'));

    await expect(service.processBookingPayment(payload)).rejects.toThrow(
      'commit failed',
    );

    expect(runner.commitTransaction).toHaveBeenCalledTimes(1);

    expect(runner.rollbackTransaction).toHaveBeenCalledTimes(1);

    expect(runner.release).toHaveBeenCalledTimes(1);
  });

  it('does not roll back a transaction already marked inactive after an error', async () => {
    execute.mockImplementationOnce(() => {
      runner.isTransactionActive = false;

      return Promise.reject(new Error('connection failure'));
    });

    await expect(service.processBookingPayment(payload)).rejects.toThrow(
      'connection failure',
    );

    expect(runner.rollbackTransaction).not.toHaveBeenCalled();

    expect(runner.commitTransaction).not.toHaveBeenCalled();

    expect(runner.release).toHaveBeenCalledTimes(1);
  });

  it('releases the query runner when transaction start fails', async () => {
    runner.startTransaction.mockRejectedValueOnce(new Error('begin failed'));

    await expect(service.processBookingPayment(payload)).rejects.toThrow(
      'begin failed',
    );

    expect(execute).not.toHaveBeenCalled();

    expect(runner.rollbackTransaction).not.toHaveBeenCalled();

    expect(runner.commitTransaction).not.toHaveBeenCalled();

    expect(runner.release).toHaveBeenCalledTimes(1);
  });

  it('releases the query runner when database connection acquisition fails', async () => {
    runner.connect.mockRejectedValueOnce(
      new Error('database connection failed'),
    );

    await expect(service.processBookingPayment(payload)).rejects.toThrow(
      'database connection failed',
    );

    expect(runner.startTransaction).not.toHaveBeenCalled();

    expect(execute).not.toHaveBeenCalled();

    expect(runner.rollbackTransaction).not.toHaveBeenCalled();

    expect(runner.commitTransaction).not.toHaveBeenCalled();

    expect(runner.release).toHaveBeenCalledTimes(1);
  });
});
