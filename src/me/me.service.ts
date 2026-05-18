import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { UpdateNotificationPreferencesDto, UpdateProfileDto, SwitchPropertyDto } from './dto/me.dto';
import { MeRepository } from './me.repository';

@Injectable()
export class MeService {
  constructor(private readonly repo: MeRepository) {}

  async getMe(userId: string) {
    const [profile, memberships] = await Promise.all([
      this.repo.findProfile(userId),
      this.repo.findActiveMemberships(userId),
    ]);
    return { profile, memberships };
  }

  async updateProfile(userId: string, dto: UpdateProfileDto) {
    return this.repo.upsertProfile(userId, {
      displayName: dto.displayName,
      profilePhotoUrl: dto.profilePhotoUrl ?? undefined,
      bio: dto.bio ?? undefined,
    });
  }

  async getNotificationPreferences(userId: string, activeMembershipId: string | null) {
    if (!activeMembershipId) {
      return this.repo.getAllNotificationPreferences(userId);
    }
    const membership = await this.repo.findMembership(userId, activeMembershipId);
    if (!membership) throw new NotFoundException('Active membership not found');
    return this.repo.getNotificationPreferences(userId, membership.propertyId);
  }

  async updateNotificationPreferences(
    userId: string,
    propertyId: string,
    dto: UpdateNotificationPreferencesDto,
  ) {
    // Verify caller owns this preference row (RLS enforces it at DB level too)
    const prefs = await this.repo.getNotificationPreferences(userId, propertyId);
    if (!prefs) throw new NotFoundException('Notification preferences not found for this property');

    return this.repo.upsertNotificationPreferences(userId, propertyId, prefs.organizationId, dto);
  }

  async switchProperty(userId: string, dto: SwitchPropertyDto) {
    // Verify the membership belongs to this user
    const membership = await this.repo.findMembership(userId, dto.membershipId);
    if (!membership) {
      throw new ForbiddenException('Membership not found or does not belong to you');
    }
    if (membership.status !== 'active') {
      throw new ForbiddenException('Cannot switch to a non-active membership');
    }

    const profile = await this.repo.upsertProfile(userId, {
      activeResidentMembershipId: dto.membershipId,
    });

    const property = await this.repo.getPropertyForMembership(dto.membershipId, userId);

    return {
      activeResidentMembershipId: profile.activeResidentMembershipId,
      property,
    };
  }
}
