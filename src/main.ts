import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MicroserviceOptions, Transport } from '@nestjs/microservices';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  const configService = app.get(ConfigService);

  const brokers = configService
    .getOrThrow<string>('KAFKA_BROKERS')
    .split(',')
    .map((broker) => broker.trim());

  if (brokers.some((broker) => broker.length === 0)) {
    throw new Error(
      'KAFKA_BROKERS must contain valid non-empty broker addresses.',
    );
  }

  app.connectMicroservice<MicroserviceOptions>({
    transport: Transport.KAFKA,
    options: {
      postfixId: '',

      client: {
        clientId: 'payment-service-consumer',
        brokers,
        retry: {
          initialRetryTime: 300,
          retries: 10,
        },
      },

      consumer: {
        groupId: 'payment-service-group',
        allowAutoTopicCreation: false,
      },

      subscribe: {
        fromBeginning: true,
      },
    },
  });

  await app.startAllMicroservices();

  app.setGlobalPrefix('api/v1');

  const port = process.env.PORT || 8084;

  app.enableShutdownHooks();

  await app.listen(port);

  Logger.log(`Payment Service is running on port ${port}`, 'Bootstrap');
}

void bootstrap().catch((error: unknown) => {
  Logger.error(
    'Payment Service startup failed',
    error instanceof Error ? error.stack : String(error),
    'Bootstrap',
  );

  process.exitCode = 1;
});
