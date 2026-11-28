import { MigrationInterface, QueryRunner } from 'typeorm';

interface MigrationSafetyResult {
  has_processed_events: boolean;
  has_payments: boolean;
  has_outbox_events: boolean;
}

export class FixProcessedEventIdentity1791909622823 implements MigrationInterface {
  name = 'FixProcessedEventIdentity1791909622823';

  private isMigrationSafetyResult(
    value: unknown,
  ): value is MigrationSafetyResult {
    return (
      typeof value === 'object' &&
      value !== null &&
      'has_processed_events' in value &&
      typeof value.has_processed_events === 'boolean' &&
      'has_payments' in value &&
      typeof value.has_payments === 'boolean' &&
      'has_outbox_events' in value &&
      typeof value.has_outbox_events === 'boolean'
    );
  }

  private async ensureEmptyTables(
    queryRunner: QueryRunner,
    operation: 'migration' | 'rollback',
  ): Promise<void> {
    if (!queryRunner.isTransactionActive) {
      throw new Error(
        'Processed event identity changes require an active database transaction.',
      );
    }

    await queryRunner.query(`SET LOCAL lock_timeout = '10s'`);

    await queryRunner.query(
      `LOCK TABLE
         "public"."processed_events",
         "public"."payments",
         "public"."outbox_events"
       IN ACCESS EXCLUSIVE MODE`,
    );

    const results: unknown = await queryRunner.query(
      `SELECT
         EXISTS (
           SELECT 1 FROM "public"."processed_events"
         ) AS "has_processed_events",

         EXISTS (
           SELECT 1 FROM "public"."payments"
         ) AS "has_payments",

         EXISTS (
           SELECT 1 FROM "public"."outbox_events"
         ) AS "has_outbox_events"`,
    );

    if (!Array.isArray(results) || results.length !== 1) {
      throw new Error(
        'Unexpected payment database migration safety query result.',
      );
    }

    const result: unknown = results[0];

    if (!this.isMigrationSafetyResult(result)) {
      throw new Error('Unable to verify payment database migration safety.');
    }

    const nonEmptyTables: string[] = [];

    if (result.has_processed_events) {
      nonEmptyTables.push('processed_events');
    }

    if (result.has_payments) {
      nonEmptyTables.push('payments');
    }

    if (result.has_outbox_events) {
      nonEmptyTables.push('outbox_events');
    }

    if (nonEmptyTables.length > 0) {
      throw new Error(
        `Cannot execute processed event identity ${operation}: ` +
          `existing records found in ${nonEmptyTables.join(', ')}. ` +
          'A verified data migration strategy is required.',
      );
    }
  }

  public async up(queryRunner: QueryRunner): Promise<void> {
    await this.ensureEmptyTables(queryRunner, 'migration');

    await queryRunner.query(
      `ALTER TABLE "public"."processed_events"
       DROP CONSTRAINT "PK_585a690352092645ee665d70ac2"`,
    );

    await queryRunner.query(
      `ALTER TABLE "public"."processed_events"
       ADD COLUMN "booking_id" uuid NOT NULL`,
    );

    await queryRunner.query(
      `ALTER TABLE "public"."processed_events"
       ADD CONSTRAINT "PK_processed_events_booking_event_type"
       PRIMARY KEY ("booking_id", "event_type")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await this.ensureEmptyTables(queryRunner, 'rollback');

    await queryRunner.query(
      `ALTER TABLE "public"."processed_events"
       DROP CONSTRAINT "PK_processed_events_booking_event_type"`,
    );

    await queryRunner.query(
      `ALTER TABLE "public"."processed_events"
       DROP COLUMN "booking_id"`,
    );

    await queryRunner.query(
      `ALTER TABLE "public"."processed_events"
       ADD CONSTRAINT "PK_585a690352092645ee665d70ac2"
       PRIMARY KEY ("event_id")`,
    );
  }
}
