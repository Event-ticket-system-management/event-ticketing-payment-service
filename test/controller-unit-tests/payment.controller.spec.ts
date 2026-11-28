import { Test, TestingModule } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { PARAM_ARGS_METADATA } from '@nestjs/microservices/constants';
import { PaymentController } from '../../src/modules/payment/payment.controller';
import { PaymentService } from '../../src/modules/payment/payment.service';
import { ProcessPaymentDto } from '../../src/modules/payment/dto/process-payment.dto';

const input: ProcessPaymentDto = {
  eventId: 'a6f9da14-3886-4df2-8e19-4e49a14061e2',
  bookingId: 'b3b368ea-b65f-4d9c-a484-2dfdebb46c49',
  userId: '0a4af7c2-11dc-4a0b-a5d0-5b6b5c80e4e1',
  totalPrice: 150.5,
  currency: 'USD',
  idempotencyKey: 'booking-b3b368ea',
};

describe('PaymentController (unit)', () => {
  let controller: PaymentController;
  let module: TestingModule;

  const processBookingPayment = jest.fn<Promise<void>, [ProcessPaymentDto]>();

  beforeEach(async () => {
    jest.resetAllMocks();
    processBookingPayment.mockResolvedValue(undefined);

    module = await Test.createTestingModule({
      controllers: [PaymentController],
      providers: [
        {
          provide: PaymentService,
          useValue: { processBookingPayment },
        },
      ],
    }).compile();

    controller = module.get(PaymentController);
  });

  afterEach(async () => {
    await module.close();
  });

  it('forwards the payload and completes without a direct response', async () => {
    await expect(
      controller.handleBookingCreated(input),
    ).resolves.toBeUndefined();

    expect(processBookingPayment).toHaveBeenCalledTimes(1);
    expect(processBookingPayment).toHaveBeenCalledWith(input);
  });

  it('propagates a processing failure', async () => {
    const failure = new Error('db unavailable');

    processBookingPayment.mockRejectedValueOnce(failure);

    await expect(controller.handleBookingCreated(input)).rejects.toBe(failure);
  });

  it('does not complete before the payment service resolves', async () => {
    let resolve!: () => void;

    processBookingPayment.mockReturnValueOnce(
      new Promise<void>((r) => {
        resolve = r;
      }),
    );

    let completed = false;

    const task = controller.handleBookingCreated(input).then(() => {
      completed = true;
    });

    await Promise.resolve();

    expect(completed).toBe(false);

    resolve();
    await task;

    expect(completed).toBe(true);
  });
});

describe('PaymentController payload validation', () => {
  let pipe: ValidationPipe;

  beforeAll(() => {
    const metadata: unknown = Reflect.getMetadata(
      PARAM_ARGS_METADATA,
      PaymentController,
      'handleBookingCreated',
    );

    if (typeof metadata !== 'object' || metadata === null) {
      throw new Error('Kafka payload metadata was not found');
    }

    const candidates = Object.values(
      metadata as Record<string, unknown>,
    ).flatMap((entry) => {
      if (
        typeof entry === 'object' &&
        entry !== null &&
        'pipes' in entry &&
        Array.isArray(entry.pipes)
      ) {
        return entry.pipes as unknown[];
      }

      return [];
    });

    const validationPipe = candidates.find(
      (candidate): candidate is ValidationPipe =>
        candidate instanceof ValidationPipe,
    );

    if (!validationPipe) {
      throw new Error('Kafka payload ValidationPipe was not found');
    }

    pipe = validationPipe;
  });

  const validate = (payload: unknown): Promise<unknown> =>
    pipe.transform(payload, {
      type: 'body',
      metatype: ProcessPaymentDto,
    });

  it('accepts a valid booking payload', async () => {
    const result = await validate(input);

    expect(result).toBeInstanceOf(ProcessPaymentDto);
    expect(result).toEqual(input);
  });

  it('removes additional booking event fields', async () => {
    const result = await validate({
      ...input,
      bookingReference: 'BK-20261127-22BA',
      ticketQuantity: 2,
      createdAt: '2026-11-27T10:23:32.429253',
    });

    expect(result).toEqual(input);
  });

  it.each([
    ['invalid event ID', { eventId: 'invalid' }],
    ['invalid booking ID', { bookingId: 'invalid' }],
    ['invalid user ID', { userId: 'invalid' }],
    ['missing booking ID', { bookingId: undefined }],
    ['string amount', { totalPrice: '150.50' }],
    ['negative amount', { totalPrice: -1 }],
    ['zero amount', { totalPrice: 0 }],
    ['excess decimal places', { totalPrice: 150.123 }],
    ['amount above maximum', { totalPrice: 100000000 }],
    ['invalid currency', { currency: 'usd' }],
    ['blank idempotency key', { idempotencyKey: '   ' }],
    ['oversized idempotency key', { idempotencyKey: 'a'.repeat(256) }],
  ])('rejects %s', async (_description, override) => {
    await expect(
      validate({
        ...input,
        ...override,
      }),
    ).rejects.toBeInstanceOf(RpcException);
  });

  it('rejects a null payload', async () => {
    await expect(validate(null)).rejects.toBeInstanceOf(RpcException);
  });
});
