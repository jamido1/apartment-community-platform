import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { OrgRoleGuard, RequireOrgRole } from '@/common/guards/org-role.guard';
import { parseBody } from '@/common/parse-body';
import {
  CreateSponsoredListingSchema,
  ListingQuerySchema,
  UpdateListingSchema,
} from './dto/listing.dto';
import { ListingReportQuerySchema, ReviewListingReportSchema } from './dto/report.dto';
import { BanUserSchema } from './dto/rating.dto';
import { MarketplaceModerationService } from './marketplace-moderation.service';

@Controller('organizations/marketplace')
@UseGuards(OrgRoleGuard)
export class PmMarketplaceController {
  constructor(private readonly service: MarketplaceModerationService) {}

  // ── Listings ───────────────────────────────────────────────────────────────

  @Post('listings')
  @RequireOrgRole('owner', 'admin', 'regional')
  createSponsoredListing(@Body() body: unknown) {
    const dto = parseBody(CreateSponsoredListingSchema, body);
    return this.service.createSponsoredListing(dto);
  }

  @Get('listings')
  @RequireOrgRole('owner', 'admin', 'regional', 'staff')
  listListings(@Query() query: unknown) {
    const dto = parseBody(ListingQuerySchema, query);
    return this.service.listListings(dto);
  }

  @Get('listings/:id')
  @RequireOrgRole('owner', 'admin', 'regional', 'staff')
  getListing(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.getListing(id);
  }

  @Patch('listings/:id')
  @RequireOrgRole('owner', 'admin', 'regional')
  moderateListing(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const dto = parseBody(UpdateListingSchema, body);
    return this.service.moderateListing(id, dto);
  }

  // ── Reports ────────────────────────────────────────────────────────────────

  @Get('reports')
  @RequireOrgRole('owner', 'admin', 'regional', 'staff')
  listReports(@Query() query: unknown) {
    const dto = parseBody(ListingReportQuerySchema, query);
    return this.service.listReports(dto);
  }

  @Get('reports/:reportId')
  @RequireOrgRole('owner', 'admin', 'regional', 'staff')
  getReport(@Param('reportId', ParseUUIDPipe) reportId: string) {
    return this.service.getReport(reportId);
  }

  @Patch('reports/:reportId')
  @RequireOrgRole('owner', 'admin', 'regional')
  reviewReport(
    @Param('reportId', ParseUUIDPipe) reportId: string,
    @Body() body: unknown,
  ) {
    const dto = parseBody(ReviewListingReportSchema, body);
    return this.service.reviewReport(reportId, dto);
  }

  // ── User bans ──────────────────────────────────────────────────────────────

  @Post('users/:userId/ban')
  @RequireOrgRole('owner', 'admin', 'regional')
  banUser(
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() body: unknown,
  ) {
    const dto = parseBody(BanUserSchema, body);
    return this.service.banUser(userId, dto);
  }

  @Get('users/:userId/bans')
  @RequireOrgRole('owner', 'admin', 'regional', 'staff')
  listBansForUser(@Param('userId', ParseUUIDPipe) userId: string) {
    return this.service.listBansForUser(userId);
  }

  @Delete('users/:userId/bans/:banId')
  @HttpCode(204)
  @RequireOrgRole('owner', 'admin', 'regional')
  liftBan(@Param('banId', ParseUUIDPipe) banId: string) {
    return this.service.liftBan(banId);
  }

  // ── Rating stats ───────────────────────────────────────────────────────────

  @Get('users/:userId/rating-stats')
  @RequireOrgRole('owner', 'admin', 'regional', 'staff')
  getRatingStats(@Param('userId', ParseUUIDPipe) userId: string) {
    return this.service.getRatingStats(userId);
  }
}
