import { Module } from '@nestjs/common';
import { ResidentsModule } from '@/residents/residents.module';
import { RevokeExpiredResidentsJob } from './revoke-expired-residents.job';

@Module({
  imports: [ResidentsModule],
  providers: [RevokeExpiredResidentsJob],
  // NotificationFanoutJob and NotificationDeliverJob live in NotificationsModule;
  // main.ts retrieves them via app.get() directly.
  exports: [RevokeExpiredResidentsJob],
})
export class JobsModule {}
