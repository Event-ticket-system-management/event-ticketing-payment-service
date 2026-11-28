import { Controller, Logger, ValidationPipe } from '@nestjs/common';
import { PaymentService } from './payment.service';
import { ProcessPaymentDto } from './dto/process-payment.dto';
import { EventPattern, Payload, RpcException } from '@nestjs/microservices';

@Controller('payments')
export class PaymentController {
  private readonly logger = new Logger(PaymentController.name);

  constructor(private readonly paymentService: PaymentService) {}

  @EventPattern('booking.create')
  async handleBookingCreated(
    @Payload(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: false,
        forbidUnknownValues: true,
        transformOptions: {
          enableImplicitConversion: false,
        },
        validationError: {
          target: false,
          value: false,
        },
        exceptionFactory: () =>
          new RpcException('Invalid booking.create event payload'),
      }),
    )
    payload: ProcessPaymentDto,
  ): Promise<void> {
    this.logger.log("Received Kafka event from 'booking.create' topic");

    await this.paymentService.processBookingPayment(payload);
  }
}
