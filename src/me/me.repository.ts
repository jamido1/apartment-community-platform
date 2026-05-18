import { Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DatabaseService } from '@/db/database.service';
import {
  notificationPreferences,
  properties,
  residentMemberships,
  userProfiles,
  type NotificationPreferences,
  type ResidentMembership,
  type UserProfile,
} from '@/db/schema';

@Injectable()
export class MeRepository {
  constructor(private readonly db: DatabaseService) {}

  async findProfile(userId: string): Promise<UserProfile | null> {
    const [p] = await this.db.withResidentContext(userId, (tx) =>
      tx.select().from(userProfiles).where(eq(userProfiles.userId, userId)).limit(1),
    );
    return p ?? null;
  }

  async upsertProfile(userId: string, data: Partial<UserProfile>): Promise<UserProfile> {
    const [p] = await this.db.withResidentContext(userId, (tx) =>
      tx
        .insert(userProfiles)
        .values({ userId, ...data, updatedAt: new Date() })
        .onConflictDoUpdate({
          target: userProfiles.userId,
          set: { ...data, updatedAt: new Date() },
        })
        .returning(),
    );
    return p!;
  }

  async findActiveMemberships(userId: string): Promise<ResidentMembership[]> {
    return this.db.withResidentContext(userId, (tx) =>
      tx
        .select()
        .from(residentMemberships)
        .where(
          and(
            eq(residentMemberships.userId, userId),
            eq(residentMemberships.status, 'active'),
          ),
        ),
    );
  }

  async findMembership(userId: string, membershipId: string): Promise<ResidentMembership | null> {
    const [m] = await this.db.withResidentContext(userId, (tx) =>
      tx
        .select()
        .from(residentMemberships)
        .where(
          and(
            eq(residentMemberships.id, membershipId),
            eq(residentMemberships.userId, userId),
          ),
        )
        .limit(1),
    );
    return m ?? null;
  }

  async getNotificationPreferences(
    userId: string,
    propertyId: string,
  ): Promise<NotificationPreferences | null> {
    const [p] = await this.db.withResidentContext(userId, (tx) =>
      tx
        .select()
        .from(notificationPreferences)
        .where(
          and(
            eq(notificationPreferences.userId, userId),
            eq(notificationPreferences.propertyId, propertyId),
          ),
        )
        .limit(1),
    );
    return p ?? null;
  }

  async getAllNotificationPreferences(userId: string): Promise<NotificationPreferences[]> {
    return this.db.withResidentContext(userId, (tx) =>
      tx
        .select()
        .from(notificationPreferences)
        .where(eq(notificationPreferences.userId, userId)),
    );
  }

  async upsertNotificationPreferences(
    userId: string,
    propertyId: string,
    organizationId: string,
    data: Partial<NotificationPreferences>,
  ): Promise<NotificationPreferences> {
    const [p] = await this.db.withResidentContext(userId, (tx) =>
      tx
        .insert(notificationPreferences)
        .values({ userId, propertyId, organizationId, ...data })
        .onConflictDoUpdate({
          target: [notificationPreferences.userId, notificationPreferences.propertyId],
          set: data,
        })
        .returning(),
    );
    return p!;
  }

  async getPropertyForMembership(membershipId: string, userId: string) {
    const [row] = await this.db.withResidentContext(userId, (tx) =>
      tx
        .select({ property: properties })
        .from(residentMemberships)
        .innerJoin(properties, eq(properties.id, residentMemberships.propertyId))
        .where(
          and(
            eq(residentMemberships.id, membershipId),
            eq(residentMemberships.userId, userId),
          ),
        )
        .limit(1),
    );
    return row?.property ?? null;
  }
}
