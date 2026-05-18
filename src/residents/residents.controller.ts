import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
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
  AddResidentSchema,
  MoveOutSchema,
  ResidentListQuerySchema,
} from './dto/resident.dto';
import { ResidentsService } from './residents.service';
import { ResidentInvitationsService } from './resident-invitations.service';

@ApiTags('Residents')
@ApiBearerAuth('clerk-jwt')
@ApiSecurity('x-org-id')
@UseGuards(OrgRoleGuard)
@Controller()
export class ResidentsController {
  constructor(
    private readonly service: ResidentsService,
    private readonly invService: ResidentInvitationsService,
  ) {}

  @Get('properties/:propertyId/residents')
  @RequireOrgRole('owner', 'admin', 'regional', 'staff')
  @ApiOperation({ summary: 'List residents for a property (with status/search filters)' })
  @ApiParam({ name: 'propertyId', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'status', required: false, enum: ['invited', 'active', 'moved_out', 'revoked'] })
  @ApiQuery({ name: 'search', required: false, type: 'string' })
  @ApiQuery({ name: 'page', required: false, type: 'number' })
  @ApiQuery({ name: 'limit', required: false, type: 'number' })
  @ApiResponse({ status: 200, description: 'Resident list' })
  list(
    @Param('propertyId', ParseUUIDPipe) propertyId: string,
    @Query() query: unknown,
  ) {
    const dto = parseBody(ResidentListQuerySchema, query);
    return this.service.list(propertyId, dto);
  }

  @Get('properties/:propertyId/residents/:residentId')
  @RequireOrgRole('owner', 'admin', 'regional', 'staff')
  @ApiOperation({ summary: 'Get resident details (PM-visible only)' })
  @ApiParam({ name: 'propertyId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'residentId', type: 'string', format: 'uuid' })
  @ApiResponse({ status: 200, description: 'Resident detail' })
  @ApiResponse({ status: 404, description: 'Resident not found' })
  getById(
    @Param('propertyId', ParseUUIDPipe) propertyId: string,
    @Param('residentId', ParseUUIDPipe) residentId: string,
  ) {
    return this.service.getById(propertyId, residentId);
  }

  @Post('properties/:propertyId/residents')
  @RequireOrgRole('owner', 'admin', 'regional', 'staff')
  @ApiOperation({ summary: 'Add a single resident to a property' })
  @ApiParam({ name: 'propertyId', type: 'string', format: 'uuid' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['inviteeName'],
      properties: {
        inviteeName: { type: 'string' },
        inviteeEmail: { type: 'string', format: 'email' },
        inviteePhone: { type: 'string', example: '+15551234567' },
        unitId: { type: 'string', format: 'uuid' },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Resident membership created' })
  @ApiResponse({ status: 400, description: 'Validation error' })
  addResident(
    @Param('propertyId', ParseUUIDPipe) propertyId: string,
    @Body() body: unknown,
  ) {
    const dto = parseBody(AddResidentSchema, body);
    return this.service.addResident(propertyId, dto);
  }

  @Post('properties/:propertyId/residents/bulk-import')
  @RequireOrgRole('owner', 'admin', 'regional', 'staff')
  @UseInterceptors(FileInterceptor('file'))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Bulk import residents from CSV (max 5,000 rows)' })
  @ApiParam({ name: 'propertyId', type: 'string', format: 'uuid' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
      description: 'CSV columns: name (required), email, phone, unit_id',
    },
  })
  @ApiResponse({ status: 201, description: '{ imported: N, errors: [...] }' })
  bulkImport(
    @Param('propertyId', ParseUUIDPipe) propertyId: string,
    @UploadedFile() file: { buffer: Buffer; originalname: string; mimetype: string },
  ) {
    if (!file) {
      throw new BadRequestException('CSV file is required');
    }
    return this.service.bulkImport(propertyId, file.buffer);
  }

  @Post('properties/:propertyId/residents/:residentId/invite')
  @RequireOrgRole('owner', 'admin', 'regional', 'staff')
  @ApiOperation({ summary: 'Send or resend a resident invitation' })
  @ApiParam({ name: 'propertyId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'residentId', type: 'string', format: 'uuid' })
  @ApiResponse({ status: 201, description: 'Invitation sent' })
  async invite(
    @Param('propertyId', ParseUUIDPipe) propertyId: string,
    @Param('residentId', ParseUUIDPipe) residentId: string,
  ) {
    // Service resolves property name internally from the membership's propertyId
    await this.invService.sendInvitationForProperty(residentId, propertyId);
    return { message: 'Invitation sent' };
  }

  @Post('properties/:propertyId/residents/:residentId/move-out')
  @RequireOrgRole('owner', 'admin', 'regional', 'staff')
  @ApiOperation({ summary: 'Mark resident as moved out (90-day grace period before revocation)' })
  @ApiParam({ name: 'propertyId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'residentId', type: 'string', format: 'uuid' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: { note: { type: 'string', maxLength: 500 } },
    },
  })
  @ApiResponse({ status: 201, description: 'Resident marked as moved out' })
  @ApiResponse({ status: 400, description: 'Resident is not active' })
  moveOut(
    @Param('propertyId', ParseUUIDPipe) propertyId: string,
    @Param('residentId', ParseUUIDPipe) residentId: string,
    @Body() body: unknown,
  ) {
    const dto = parseBody(MoveOutSchema, body);
    return this.service.moveOut(propertyId, residentId, dto);
  }
}
