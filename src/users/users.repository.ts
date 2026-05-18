import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '@/db/database.service';
import { users, type User } from '@/db/schema';

@Injectable()
export class UsersRepository {
  constructor(private readonly db: DatabaseService) {}

  async findUserByClerkId(clerkId: string): Promise<User | null> {
    const [user] = await this.db.db
      .select()
      .from(users)
      .where(eq(users.clerkId, clerkId))
      .limit(1);
    return user ?? null;
  }

  async findUserIdsByPhone(phone: string): Promise<string[]> {
    const normalized = phone.trim();
    if (!normalized) return [];

    const rows = await this.db.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.phone, normalized));

    return rows.map((row) => row.id);
  }
}
