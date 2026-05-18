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
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { BearerAuthGuard, type BearerUser } from '@/common/guards/bearer-auth.guard';
import { parseBody } from '@/common/parse-body';
import {
  CreateListingSchema,
  UpdateListingSchema,
  ListingQuerySchema,
  AddListingImagesSchema,
  AcknowledgeProhibitedItemsSchema,
} from './dto/listing.dto';
import { CreateListingReportSchema } from './dto/report.dto';
import {
  UpdateTransactionSchema,
  TransactionQuerySchema,
} from './dto/transaction.dto';
import { CreateRatingSchema } from './dto/rating.dto';
import { ListingsService } from './listings.service';

type AuthReq = Request & { bearerUser?: BearerUser };

@Controller('me/marketplace')
@UseGuards(BearerAuthGuard)
export class ListingsController {
  constructor(private readonly service: ListingsService) {}

  // ── Categories ─────────────────────────────────────────────────────────────

  @Get('categories')
  listCategories() {
    return this.service.listCategories();
  }

  // ── Prohibited items ───────────────────────────────────────────────────────

  @Get('prohibited-items')
  getProhibitedItems(
    @Req() req: AuthReq,
    @Query('propertyId', ParseUUIDPipe) propertyId: string,
  ) {
    return this.service.getProhibitedItems(req.bearerUser!.id, propertyId);
  }

  @Post('prohibited-items/acknowledge')
  @HttpCode(200)
  acknowledgeProhibitedItems(@Req() req: AuthReq, @Body() body: unknown) {
    const dto = parseBody(AcknowledgeProhibitedItemsSchema, body);
    return this.service.acknowledgeProhibitedItems(req.bearerUser!.id, dto);
  }

  // ── Listings ───────────────────────────────────────────────────────────────

  @Post('listings')
  createListing(@Req() req: AuthReq, @Body() body: unknown) {
    const dto = parseBody(CreateListingSchema, body);
    return this.service.createListing(req.bearerUser!.id, dto);
  }

  @Get('listings')
  listListings(@Req() req: AuthReq, @Query() query: unknown) {
    const dto = parseBody(ListingQuerySchema, query);
    return this.service.listListings(req.bearerUser!.id, dto);
  }

  @Get('listings/:id')
  getListing(
    @Req() req: AuthReq,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.getListing(req.bearerUser!.id, id);
  }

  @Patch('listings/:id')
  updateListing(
    @Req() req: AuthReq,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const dto = parseBody(UpdateListingSchema, body);
    return this.service.updateListing(req.bearerUser!.id, id, dto);
  }

  @Delete('listings/:id')
  @HttpCode(204)
  removeListing(
    @Req() req: AuthReq,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.removeListing(req.bearerUser!.id, id);
  }

  @Post('listings/:id/images')
  addImages(
    @Req() req: AuthReq,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const dto = parseBody(AddListingImagesSchema, body);
    return this.service.addImages(req.bearerUser!.id, id, dto);
  }

  @Post('listings/:id/report')
  @HttpCode(201)
  reportListing(
    @Req() req: AuthReq,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const dto = parseBody(CreateListingReportSchema, body);
    return this.service.reportListing(req.bearerUser!.id, id, dto);
  }

  // ── Transactions ───────────────────────────────────────────────────────────

  @Post('listings/:id/transactions')
  createTransaction(
    @Req() req: AuthReq,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    // buyerUserId is always the caller in the resident path — no body needed
    return this.service.createTransaction(req.bearerUser!.id, id, {
      buyerUserId: req.bearerUser!.id,
    });
  }

  @Get('transactions')
  listTransactions(@Req() req: AuthReq, @Query() query: unknown) {
    const dto = parseBody(TransactionQuerySchema, query);
    return this.service.listTransactions(req.bearerUser!.id, dto);
  }

  @Patch('transactions/:transactionId')
  updateTransaction(
    @Req() req: AuthReq,
    @Param('transactionId', ParseUUIDPipe) transactionId: string,
    @Body() body: unknown,
  ) {
    const dto = parseBody(UpdateTransactionSchema, body);
    return this.service.updateTransaction(req.bearerUser!.id, transactionId, dto);
  }

  // ── Ratings ────────────────────────────────────────────────────────────────

  @Post('transactions/:transactionId/ratings')
  createRating(
    @Req() req: AuthReq,
    @Param('transactionId', ParseUUIDPipe) transactionId: string,
    @Body() body: unknown,
  ) {
    const dto = parseBody(CreateRatingSchema, body);
    return this.service.createRating(req.bearerUser!.id, transactionId, dto);
  }

  @Get('users/:userId/rating-stats')
  getRatingStats(@Param('userId', ParseUUIDPipe) userId: string) {
    return this.service.getRatingStats(userId);
  }
}
