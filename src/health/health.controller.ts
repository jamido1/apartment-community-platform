import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '@/db/database.service';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(private readonly db: DatabaseService) {}

  @Get()
  @ApiOperation({ summary: 'Liveness and database health check' })
  @ApiResponse({
    status: 200,
    description: 'API and database are healthy',
    schema: { example: { status: 'ok', db: 'ok', uptime: 42.1 } },
  })
  @ApiResponse({ status: 503, description: 'Database unreachable' })
  async check(): Promise<{ status: string; db: string; uptime: number }> {
    try {
      await this.db.db.execute(sql`SELECT 1`);
      return { status: 'ok', db: 'ok', uptime: process.uptime() };
    } catch {
      throw new ServiceUnavailableException({ status: 'error', db: 'error' });
    }
  }
}
