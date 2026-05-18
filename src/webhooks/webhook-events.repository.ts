import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '@/db/database.service';
import { webhookEvents } from '@/db/schema';

@Injectable()
export class WebhookEventsRepository {
  constructor(private readonly db: DatabaseService) {}

  async isProcessed(externalId: string): Promise<boolean> {
    const rows = await this.db.db
      .select({ id: webhookEvents.id })
      .from(webhookEvents)
      .where(eq(webhookEvents.externalId, externalId))
      .limit(1);
    return rows.length > 0;
  }

  async record(data: {
    externalId: string;
    source: string;
    eventType: string;
    payload: unknown;
  }): Promise<void> {
    await this.db.db.insert(webhookEvents).values({
      externalId: data.externalId,
      source: data.source,
      eventType: data.eventType,
      payload: data.payload as Record<string, unknown>,
    });
  }
}
