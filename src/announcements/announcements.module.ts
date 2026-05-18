import { Module } from '@nestjs/common';
import { PropertiesModule } from '@/properties/properties.module';
import { AnnouncementsRepository } from './announcements.repository';
import { AnnouncementsService } from './announcements.service';
import { AnnouncementsController } from './announcements.controller';
import { PropertyAnnouncementsController } from './property-announcements.controller';
import { AnnouncementSendJob } from './announcement-send.job';
import { AnnouncementSchedulerJob } from './announcement-scheduler.job';

@Module({
  imports: [PropertiesModule],
  providers: [
    AnnouncementsRepository,
    AnnouncementsService,
    AnnouncementSendJob,
    AnnouncementSchedulerJob,
  ],
  controllers: [AnnouncementsController, PropertyAnnouncementsController],
  exports: [AnnouncementSendJob, AnnouncementSchedulerJob],
})
export class AnnouncementsModule {}
