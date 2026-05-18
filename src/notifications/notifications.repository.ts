import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DatabaseService, type DrizzleDB } from '@/db/database.service';
import {
  communicationConsents,
  deviceTokens,
  notificationDeliveries,
  notificationPreferences,
  quietHoursSettings,
  users,
  type NewNotificationDelivery,
  type NotificationDelivery,
} from '@/db/schema';

/**
 * All methods use db.db directly (bypasses withTenantContext) because they are
 * called from Inngest jobs which have no HTTP request context.
 * RLS INSERT policy for notification_deliveries has an open-path when
 * app.current_org_id = '' so these writes succeed without SET LOCAL.
 */
@Injectable()
export class NotificationsRepository {
  constructor(private readonly db: DatabaseService) {}

  async getUserContactInfo(userId: string): Promise<{ email: string; phone: string | null } | null> {
    const rows = await this.db.db
      .select({ email: users.email, phone: users.phone })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return rows[0] ?? null;
  }

  async getDeviceTokensForUser(userId: string): Promise<{ token: string; platform: string }[]> {
    return this.db.db
      .select({ token: deviceTokens.token, platform: deviceTokens.platform })
      .from(deviceTokens)
      .where(eq(deviceTokens.userId, userId));
  }

  async getNotificationPreferencesForUser(userId: string) {
    const rows = await this.db.db
      .select()
      .from(notificationPreferences)
      .where(
        eq(notificationPreferences.userId, userId),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  async hasSmsConsent(userId: string): Promise<boolean> {
    const rows = await this.db.db
      .select({ smsOptIn: communicationConsents.smsOptIn })
      .from(communicationConsents)
      .where(eq(communicationConsents.userId, userId))
      .limit(1);
    return rows[0]?.smsOptIn ?? false;
  }

  async getQuietHours(userId: string) {
    const rows = await this.db.db
      .select()
      .from(quietHoursSettings)
      .where(eq(quietHoursSettings.userId, userId))
      .limit(1);
    return rows[0] ?? null;
  }

  async createDelivery(data: NewNotificationDelivery): Promise<NotificationDelivery> {
    const rows = await this.db.db
      .insert(notificationDeliveries)
      .values(data)
      .returning();
    return rows[0]!;
  }

  async updateDeliveryStatus(
    deliveryId: string,
    status: 'sent' | 'failed' | 'skipped',
    opts: { providerMessageId?: string; errorMessage?: string } = {},
  ): Promise<void> {
    await this.db.db
      .update(notificationDeliveries)
      .set({
        status,
        providerMessageId: opts.providerMessageId,
        errorMessage: opts.errorMessage,
        sentAt: status === 'sent' ? new Date() : undefined,
      })
      .where(eq(notificationDeliveries.id, deliveryId));
  }

  async upsertSmsConsent(
    userId: string,
    optIn: boolean,
    changedBy: string,
  ): Promise<void> {
    await this.db.db
      .insert(communicationConsents)
      .values({
        userId,
        smsOptIn: optIn,
        smsOptInAt: optIn ? new Date() : undefined,
        smsOptOutAt: optIn ? undefined : new Date(),
        lastChangedBy: changedBy,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: communicationConsents.userId,
        set: {
          smsOptIn: optIn,
          smsOptInAt: optIn ? new Date() : undefined,
          smsOptOutAt: optIn ? undefined : new Date(),
          lastChangedBy: changedBy,
          updatedAt: new Date(),
        },
      });
  }

  // Called by DeviceTokensRepository via the direct db handle
  directDb(): DrizzleDB {
    return this.db.db;
  }
}
