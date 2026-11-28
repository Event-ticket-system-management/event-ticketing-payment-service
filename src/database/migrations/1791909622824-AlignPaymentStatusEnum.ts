import { MigrationInterface, QueryRunner } from 'typeorm';

export class AlignPaymentStatusEnum1791909622824 implements MigrationInterface {
  name = 'AlignPaymentStatusEnum1791909622824';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "public"."payments_status_enum"
       RENAME VALUE 'PENDING' TO 'PENDING_PAYMENT'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "public"."payments_status_enum"
       RENAME VALUE 'PENDING_PAYMENT' TO 'PENDING'`,
    );
  }
}
