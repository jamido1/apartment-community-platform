import { Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DatabaseService } from '@/db/database.service';
import { deviceTokens, type NewDeviceToken } from '@/db/schema';

@Injectable()
export class DeviceTokensRepository {
  constructor(private readonly db: DatabaseService) {}

  async upsert(data: NewDeviceToken): Promise<void> {
    await this.db.withResidentContext(data.userId, async (tx) => {
      await tx
        .insert(deviceTokens)
        .values(data)
        .onConflictDoUpdate({
          target: [deviceTokens.userId, deviceTokens.token],
          set: { platform: data.platform, updatedAt: new Date() },
        });
    });
  }

  async delete(userId: string, token: string): Promise<void> {
    await this.db.withResidentContext(userId, async (tx) => {
      await tx
        .delete(deviceTokens)
        .where(and(eq(deviceTokens.userId, userId), eq(deviceTokens.token, token)));
    });
  }

  async findByUser(userId: string): Promise<{ id: string; platform: string; token: string }[]> {
    return this.db.withResidentContext(userId, async (tx) =>
      tx
        .select({ id: deviceTokens.id, platform: deviceTokens.platform, token: deviceTokens.token })
        .from(deviceTokens)
        .where(eq(deviceTokens.userId, userId)),
    );
  }
}
