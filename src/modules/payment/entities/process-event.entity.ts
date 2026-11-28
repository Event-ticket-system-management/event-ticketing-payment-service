import { Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

@Entity('processed_events')
export class ProcessedEventEntity {
  @PrimaryColumn({
    name: 'booking_id',
    type: 'uuid',
    primaryKeyConstraintName: 'PK_processed_events_booking_event_type',
  })
  bookingId: string;

  @PrimaryColumn({
    name: 'event_type',
    type: 'varchar',
    length: 100,
    primaryKeyConstraintName: 'PK_processed_events_booking_event_type',
  })
  eventType: string;

  @Column({
    name: 'event_id',
    type: 'uuid',
  })
  eventId: string;

  @CreateDateColumn({
    name: 'processed_at',
    type: 'timestamptz',
  })
  processedAt: Date;
}
