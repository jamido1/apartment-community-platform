import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, lt, sql } from 'drizzle-orm';
import { DatabaseService } from '@/db/database.service';
import {
  conversations,
  conversationParticipants,
  messages,
  messageReports,
  messageEvidenceSnapshots,
  properties,
  type Conversation,
  type NewConversation,
  type ConversationParticipant,
  type Message,
  type NewMessage,
  type MessageReport,
  type NewMessageReport,
  type MessageEvidenceSnapshot,
} from '@/db/schema';

@Injectable()
export class MessagingRepository {
  constructor(private readonly db: DatabaseService) {}

  // ── Property lookup (for org resolution on resident writes) ─────────────

  async findOrgIdByPropertyId(propertyId: string): Promise<string | null> {
    const [row] = await this.db.db
      .select({ organizationId: properties.organizationId })
      .from(properties)
      .where(eq(properties.id, propertyId))
      .limit(1);
    return row?.organizationId ?? null;
  }

  // ── Conversation creation ─────────────────────────────────────────────────

  /**
   * Creates conversation + initial participant rows in a single transaction.
   * Participants are passed without conversationId — filled in after the conversation insert.
   */
  async createConversation(
    orgId: string,
    userId: string,
    convData: NewConversation,
    participantUserIds: Array<{ userId: string; participantType: 'resident' | 'pm_team' }>,
  ): Promise<{ conversation: Conversation; participants: ConversationParticipant[] }> {
    return this.db.withOrgContext(orgId, userId, async (tx) => {
      const [conversation] = await tx.insert(conversations).values(convData).returning();
      const conv = conversation!;
      const now = new Date();
      const rows = await tx
        .insert(conversationParticipants)
        .values(
          participantUserIds.map((p) => ({
            conversationId: conv.id,
            organizationId: conv.organizationId,
            propertyId: conv.propertyId,
            userId: p.userId,
            participantType: p.participantType,
            joinedAt: now,
          })),
        )
        .returning();
      return { conversation: conv, participants: rows };
    });
  }

  // ── Conversation reads ────────────────────────────────────────────────────

  async findConversationById(conversationId: string, orgId: string, userId: string): Promise<Conversation | null> {
    const [row] = await this.db.withOrgContext(orgId, userId, (tx) =>
      tx.select().from(conversations).where(eq(conversations.id, conversationId)).limit(1),
    );
    return row ?? null;
  }

  async listConversationsForResident(
    userId: string,
    orgId: string,
    opts: { page: number; limit: number; type?: string },
  ): Promise<Conversation[]> {
    return this.db.withOrgContext(orgId, userId, (tx) => {
      const conds = [eq(conversationParticipants.userId, userId)];
      if (opts.type) conds.push(eq(conversations.type, opts.type));
      return tx
        .selectDistinct({ ...conversations })
        .from(conversations)
        .innerJoin(
          conversationParticipants,
          eq(conversationParticipants.conversationId, conversations.id),
        )
        .where(and(...conds))
        .orderBy(desc(conversations.lastMessageAt))
        .limit(opts.limit)
        .offset((opts.page - 1) * opts.limit);
    });
  }

  async listConversationsForPm(
    orgId: string,
    userId: string,
    opts: { page: number; limit: number; propertyId?: string },
  ): Promise<Conversation[]> {
    return this.db.withTenantContext((tx) => {
      const conds = [eq(conversations.type, 'pm_resident')];
      if (opts.propertyId) conds.push(eq(conversations.propertyId, opts.propertyId));
      return tx
        .select()
        .from(conversations)
        .where(and(...conds))
        .orderBy(desc(conversations.lastMessageAt))
        .limit(opts.limit)
        .offset((opts.page - 1) * opts.limit);
    });
  }

  // ── Participant reads ─────────────────────────────────────────────────────

  async findParticipant(conversationId: string, userId: string): Promise<ConversationParticipant | null> {
    const [row] = await this.db.db
      .select()
      .from(conversationParticipants)
      .where(
        and(
          eq(conversationParticipants.conversationId, conversationId),
          eq(conversationParticipants.userId, userId),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async listParticipants(conversationId: string, orgId: string, userId: string): Promise<ConversationParticipant[]> {
    return this.db.withOrgContext(orgId, userId, (tx) =>
      tx
        .select()
        .from(conversationParticipants)
        .where(eq(conversationParticipants.conversationId, conversationId)),
    );
  }

  async updateLastRead(conversationId: string, userId: string): Promise<void> {
    await this.db.withResidentContext(userId, (tx) =>
      tx
        .update(conversationParticipants)
        .set({ lastReadAt: new Date() })
        .where(
          and(
            eq(conversationParticipants.conversationId, conversationId),
            eq(conversationParticipants.userId, userId),
          ),
        ),
    );
  }

  // ── Message writes ────────────────────────────────────────────────────────

  async createMessage(orgId: string, userId: string, data: NewMessage): Promise<Message> {
    const [row] = await this.db.withOrgContext(orgId, userId, async (tx) => {
      const inserted = await tx.insert(messages).values(data).returning();
      // Bump last_message_at on the conversation
      await tx
        .update(conversations)
        .set({ lastMessageAt: data.createdAt ?? new Date(), updatedAt: new Date() })
        .where(eq(conversations.id, data.conversationId));
      return inserted;
    });
    return row!;
  }

  async editMessage(msgId: string, userId: string, body: string): Promise<Message | null> {
    const [row] = await this.db.withResidentContext(userId, (tx) =>
      tx
        .update(messages)
        .set({ body, editedAt: new Date() })
        .where(
          and(
            eq(messages.id, msgId),
            eq(messages.senderUserId, userId),
            isNull(messages.deletedAt),
          ),
        )
        .returning(),
    );
    return row ?? null;
  }

  async softDeleteMessage(msgId: string, userId: string, orgId: string): Promise<Message | null> {
    const [row] = await this.db.withOrgContext(orgId, userId, (tx) =>
      tx
        .update(messages)
        .set({ deletedAt: new Date() })
        .where(and(eq(messages.id, msgId), isNull(messages.deletedAt)))
        .returning(),
    );
    return row ?? null;
  }

  // ── Message reads ─────────────────────────────────────────────────────────

  async findMessageById(msgId: string, orgId: string, userId: string): Promise<Message | null> {
    const [row] = await this.db.withOrgContext(orgId, userId, (tx) =>
      tx.select().from(messages).where(eq(messages.id, msgId)).limit(1),
    );
    return row ?? null;
  }

  async listMessages(
    conversationId: string,
    orgId: string,
    userId: string,
    opts: { limit: number; before?: string },
  ): Promise<Message[]> {
    return this.db.withOrgContext(orgId, userId, (tx) => {
      const conds = [eq(messages.conversationId, conversationId)];
      if (opts.before) conds.push(lt(messages.createdAt, new Date(opts.before)));
      return tx
        .select()
        .from(messages)
        .where(and(...conds))
        .orderBy(asc(messages.createdAt))
        .limit(opts.limit);
    });
  }

  async findMessagesByIds(msgIds: string[], orgId: string, userId: string): Promise<Message[]> {
    if (!msgIds.length) return [];
    return this.db.withOrgContext(orgId, userId, (tx) =>
      tx.select().from(messages).where(inArray(messages.id, msgIds)),
    );
  }

  // ── Reports ───────────────────────────────────────────────────────────────

  async createReport(userId: string, data: NewMessageReport): Promise<MessageReport> {
    const [row] = await this.db.withResidentContext(userId, (tx) =>
      tx.insert(messageReports).values(data).returning(),
    );
    return row!;
  }

  async findReportById(reportId: string, orgId: string, userId: string): Promise<MessageReport | null> {
    const [row] = await this.db.withOrgContext(orgId, userId, (tx) =>
      tx.select().from(messageReports).where(eq(messageReports.id, reportId)).limit(1),
    );
    return row ?? null;
  }

  async listReports(orgId: string, userId: string, opts: { propertyId?: string; status?: string; page: number; limit: number }): Promise<MessageReport[]> {
    return this.db.withTenantContext((tx) => {
      const conds: ReturnType<typeof eq>[] = [];
      if (opts.propertyId) conds.push(eq(messageReports.propertyId, opts.propertyId));
      if (opts.status) conds.push(eq(messageReports.status, opts.status));
      return tx
        .select()
        .from(messageReports)
        .where(conds.length ? and(...conds) : undefined)
        .orderBy(desc(messageReports.createdAt))
        .limit(opts.limit)
        .offset((opts.page - 1) * opts.limit);
    });
  }

  async updateReportStatus(
    reportId: string,
    orgId: string,
    reviewerUserId: string,
    status: 'reviewed' | 'dismissed',
  ): Promise<MessageReport | null> {
    const [row] = await this.db.withTenantContext((tx) =>
      tx
        .update(messageReports)
        .set({ status, reviewedByUserId: reviewerUserId, reviewedAt: new Date() })
        .where(eq(messageReports.id, reportId))
        .returning(),
    );
    return row ?? null;
  }

  // ── Evidence snapshots ────────────────────────────────────────────────────

  async createSnapshot(
    userId: string,
    data: {
      reportId: string;
      conversationId: string;
      organizationId: string;
      propertyId: string;
      snapshotJson: unknown;
    },
  ): Promise<MessageEvidenceSnapshot> {
    const [row] = await this.db.withResidentContext(userId, (tx) =>
      tx
        .insert(messageEvidenceSnapshots)
        .values({
          reportId: data.reportId,
          conversationId: data.conversationId,
          organizationId: data.organizationId,
          propertyId: data.propertyId,
          snapshotCreatedByUserId: userId,
          snapshotJson: data.snapshotJson as Record<string, unknown>[],
        })
        .returning(),
    );
    return row!;
  }

  async findSnapshotByReportId(reportId: string, orgId: string, userId: string): Promise<MessageEvidenceSnapshot | null> {
    const [row] = await this.db.withOrgContext(orgId, userId, (tx) =>
      tx
        .select()
        .from(messageEvidenceSnapshots)
        .where(eq(messageEvidenceSnapshots.reportId, reportId))
        .limit(1),
    );
    return row ?? null;
  }

  // ── Inngest / auto-reply ──────────────────────────────────────────────────

  async countPmRepliesSince(conversationId: string, sinceDate: Date, orgId: string): Promise<number> {
    const [row] = await this.db.withOrgContext(orgId, '', async (tx) => {
      return tx.execute(sql`
        SELECT COUNT(*) AS cnt
        FROM messages m
        JOIN property_staff_assignments psa
          ON psa.user_id = m.sender_user_id
         AND psa.property_id = m.property_id
        WHERE m.conversation_id = ${conversationId}::uuid
          AND m.created_at > ${sinceDate}
          AND m.deleted_at IS NULL
      `);
    });
    return Number((row as Record<string, unknown>)?.['cnt'] ?? 0);
  }

  async createAutoReply(orgId: string, botUserId: string, data: NewMessage): Promise<void> {
    await this.db.withOrgContext(orgId, botUserId, async (tx) => {
      await tx.insert(messages).values(data);
      await tx
        .update(conversations)
        .set({ lastMessageAt: new Date(), updatedAt: new Date() })
        .where(eq(conversations.id, data.conversationId));
    });
  }
}
