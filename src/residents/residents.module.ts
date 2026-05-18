import { Module } from '@nestjs/common';
import { PropertiesModule } from '@/properties/properties.module';
import { ResidentInvitationsController } from './resident-invitations.controller';
import { ResidentInvitationsRepository } from './resident-invitations.repository';
import { ResidentInvitationsService } from './resident-invitations.service';
import { ResidentsController } from './residents.controller';
import { ResidentsRepository } from './residents.repository';
import { ResidentsService } from './residents.service';

@Module({
  imports: [PropertiesModule],
  controllers: [ResidentsController, ResidentInvitationsController],
  providers: [
    ResidentsService,
    ResidentsRepository,
    ResidentInvitationsService,
    ResidentInvitationsRepository,
  ],
  exports: [ResidentsRepository, ResidentInvitationsRepository],
})
export class ResidentsModule {}
