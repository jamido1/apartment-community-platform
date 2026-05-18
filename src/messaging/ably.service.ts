import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as Ably from 'ably';
import type { Env } from '@/config/env';

export interface AblyTokenRequestResult {
  keyName: string;
  timestamp: number;
  nonce: string;
  capability: string;
  ttl: number;
  mac: string;
}

@Injectable()
export class AblyService {
  private readonly logger = new Logger(AblyService.name);
  private readonly client: Ably.Rest | null;

  constructor(config: ConfigService<Env>) {
    const key = config.get('ABLY_API_KEY' as keyof Env, { infer: true }) as string | undefined;
    this.client = key ? new Ably.Rest({ key }) : null;
  }

  /**
   * Generates a capability-scoped Ably token request for a resident.
   * Residents can publish and subscribe on their conversation channels and
   * subscribe on their personal inbox channel.
   */
  async residentTokenRequest(
    userId: string,
    conversationIds: string[],
  ): Promise<AblyTokenRequestResult> {
    if (!this.client) throw new Error('Ably not configured');

    const capability: Record<string, string[]> = {
      [`user:${userId}:inbox`]: ['subscribe'],
    };
    for (const id of conversationIds) {
      capability[`conversation:${id}`] = ['publish', 'subscribe'];
    }

    return new Promise((resolve, reject) => {
      this.client!.auth.createTokenRequest(
        { capability: JSON.stringify(capability), ttl: 3_600_000 },
        (err, tokenRequest) => {
          if (err) return reject(err);
          resolve(tokenRequest as AblyTokenRequestResult);
        },
      );
    });
  }

  /**
   * Generates a capability-scoped Ably token request for a PM.
   * PMs subscribe on the pm-inbox channels for their assigned properties.
   */
  async pmTokenRequest(
    orgId: string,
    propertyIds: string[],
  ): Promise<AblyTokenRequestResult> {
    if (!this.client) throw new Error('Ably not configured');

    const capability: Record<string, string[]> = {};
    for (const pid of propertyIds) {
      capability[`org:${orgId}:property:${pid}:pm-inbox`] = ['subscribe'];
    }

    return new Promise((resolve, reject) => {
      this.client!.auth.createTokenRequest(
        { capability: JSON.stringify(capability), ttl: 3_600_000 },
        (err, tokenRequest) => {
          if (err) return reject(err);
          resolve(tokenRequest as AblyTokenRequestResult);
        },
      );
    });
  }

  /**
   * Publishes a real-time event on a conversation channel.
   * Errors are swallowed — a failed Ably publish must not roll back the DB write.
   */
  publishToConversation(conversationId: string, event: string, data: unknown): void {
    if (!this.client) return;
    const channel = this.client.channels.get(`conversation:${conversationId}`);
    channel.publish(event, data, (err) => {
      if (err) this.logger.warn({ conversationId, event, err }, 'Ably publish failed');
    });
  }

  /**
   * Notifies a user's personal inbox channel (new conversation, unread count update).
   * Errors are swallowed for the same reason.
   */
  publishToUserInbox(userId: string, event: string, data: unknown): void {
    if (!this.client) return;
    const channel = this.client.channels.get(`user:${userId}:inbox`);
    channel.publish(event, data, (err) => {
      if (err) this.logger.warn({ userId, event, err }, 'Ably inbox publish failed');
    });
  }

  /**
   * Notifies the PM team's property inbox channel (new message from resident).
   */
  publishToPmInbox(orgId: string, propertyId: string, event: string, data: unknown): void {
    if (!this.client) return;
    const channel = this.client.channels.get(`org:${orgId}:property:${propertyId}:pm-inbox`);
    channel.publish(event, data, (err) => {
      if (err) this.logger.warn({ orgId, propertyId, event, err }, 'Ably PM inbox publish failed');
    });
  }
}
