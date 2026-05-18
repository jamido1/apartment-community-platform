import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { parseBody } from '@/common/parse-body';
import { OrgRoleGuard, RequireOrgRole } from '@/common/guards/org-role.guard';
import {
  AnnouncementListQuerySchema,
  CreateAnnouncementSchema,
} from './dto/announcement.dto';
import { AnnouncementsService } from './announcements.service';

@ApiTags('Announcements')
@ApiBearerAuth('clerk-jwt')
@ApiSecurity('x-org-id')
@UseGuards(OrgRoleGuard)
@Controller('properties/:propertyId/announcements')
export class PropertyAnnouncementsController {
  constructor(private readonly service: AnnouncementsService) {}

  @Post()
  @RequireOrgRole('owner', 'admin', 'regional', 'staff')
  @ApiOperation({ summary: 'Create a single-property announcement draft' })
  @ApiParam({ name: 'propertyId', type: 'string', format: 'uuid' })
  @ApiBody({ schema: { type: 'object' } })
  @ApiResponse({ status: 201, description: 'Draft created — returns broadcastId' })
  createDraft(
    @Param('propertyId', ParseUUIDPipe) propertyId: string,
    @Body() body: unknown,
  ) {
    const dto = parseBody(CreateAnnouncementSchema, body);
    return this.service.createDraft(propertyId, dto);
  }

  @Get()
  @RequireOrgRole('owner', 'admin', 'regional', 'staff')
  @ApiOperation({ summary: 'List announcement broadcasts that target this property' })
  @ApiParam({ name: 'propertyId', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'status', required: false, enum: ['draft', 'scheduled', 'sending', 'sent', 'canceled'] })
  @ApiQuery({ name: 'page', required: false, type: 'number' })
  @ApiQuery({ name: 'limit', required: false, type: 'number' })
  @ApiResponse({ status: 200, description: 'Broadcasts targeting this property' })
  list(
    @Param('propertyId', ParseUUIDPipe) propertyId: string,
    @Query() query: unknown,
  ) {
    const dto = parseBody(AnnouncementListQuerySchema, query);
    return this.service.listByProperty(propertyId, dto);
  }
}
