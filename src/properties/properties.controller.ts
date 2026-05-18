import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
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
  ApiResponse,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { parseBody } from '@/common/parse-body';
import { OrgRoleGuard, RequireOrgRole } from '@/common/guards/org-role.guard';
import { CreatePropertySchema, CreateUnitSchema, UpdatePropertySchema } from './dto/property.dto';
import { PropertiesService } from './properties.service';

@ApiTags('Properties')
@ApiBearerAuth('clerk-jwt')
@ApiSecurity('x-org-id')
@Controller()
export class PropertiesController {
  constructor(private readonly service: PropertiesService) {}

  @Get('organizations/current/properties')
  @ApiOperation({ summary: 'List all properties for the current organization' })
  @ApiResponse({ status: 200, description: 'Array of properties' })
  @ApiResponse({ status: 401, description: 'Missing or invalid Bearer token' })
  @ApiResponse({ status: 403, description: 'User is not a member of this organization' })
  list() {
    return this.service.list();
  }

  @Post('organizations/current/properties')
  @UseGuards(OrgRoleGuard)
  @RequireOrgRole('owner', 'admin')
  @ApiOperation({ summary: 'Create a property (owner / admin)' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['name', 'address', 'city', 'state', 'postalCode'],
      properties: {
        name: { type: 'string', example: 'Maple Court Apartments' },
        address: { type: 'string', example: '123 Maple St' },
        city: { type: 'string', example: 'Boston' },
        state: { type: 'string', example: 'MA' },
        postalCode: { type: 'string', example: '02101' },
        country: { type: 'string', default: 'US', example: 'US' },
        timezone: { type: 'string', default: 'America/New_York', example: 'America/New_York' },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Property created' })
  @ApiResponse({ status: 400, description: 'Validation error' })
  @ApiResponse({ status: 403, description: 'Insufficient role' })
  create(@Body() body: unknown) {
    return this.service.create(parseBody(CreatePropertySchema, body));
  }

  @Get('properties/:id')
  @ApiOperation({ summary: 'Get a property by ID' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiResponse({ status: 200, description: 'Property record' })
  @ApiResponse({ status: 403, description: 'Property belongs to a different organization' })
  @ApiResponse({ status: 404, description: 'Property not found' })
  getById(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.getById(id);
  }

  @Patch('properties/:id')
  @UseGuards(OrgRoleGuard)
  @RequireOrgRole('owner', 'admin', 'regional')
  @ApiOperation({ summary: 'Update a property (owner / admin / regional)' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        address: { type: 'string' },
        city: { type: 'string' },
        state: { type: 'string' },
        postalCode: { type: 'string' },
        country: { type: 'string' },
        timezone: { type: 'string' },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Property updated' })
  @ApiResponse({ status: 403, description: 'Insufficient role or cross-tenant access' })
  @ApiResponse({ status: 404, description: 'Property not found' })
  update(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.service.update(id, parseBody(UpdatePropertySchema, body));
  }

  @Delete('properties/:id')
  @UseGuards(OrgRoleGuard)
  @RequireOrgRole('owner')
  @ApiOperation({ summary: 'Archive a property (owner only)' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiResponse({ status: 200, description: 'Property archived' })
  @ApiResponse({ status: 403, description: 'Insufficient role or cross-tenant access' })
  @ApiResponse({ status: 404, description: 'Property not found' })
  archive(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.archive(id);
  }

  @Post('properties/:id/units')
  @UseGuards(OrgRoleGuard)
  @RequireOrgRole('owner', 'admin', 'regional')
  @ApiOperation({ summary: 'Add a unit to a property (owner / admin / regional)' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid', description: 'Property ID' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['unitNumber', 'beds', 'baths'],
      properties: {
        unitNumber: { type: 'string', example: '4B' },
        beds: { type: 'integer', minimum: 0, example: 2 },
        baths: { type: 'number', minimum: 0, maximum: 99.9, example: 1.5 },
        squareFeet: { type: 'integer', minimum: 1, example: 850 },
        buildingId: { type: 'string', format: 'uuid' },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Unit created' })
  @ApiResponse({ status: 400, description: 'Validation error' })
  @ApiResponse({ status: 403, description: 'Insufficient role or cross-tenant access' })
  createUnit(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.service.createUnit(id, parseBody(CreateUnitSchema, body));
  }

  @Post('properties/:id/units/bulk-import')
  @UseGuards(OrgRoleGuard)
  @RequireOrgRole('owner', 'admin', 'regional')
  @UseInterceptors(FileInterceptor('file'))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Bulk import units from CSV (owner / admin / regional)' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid', description: 'Property ID' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: {
          type: 'string',
          format: 'binary',
          description: 'CSV with columns: unit_number, beds, baths, square_feet (optional), building_id (optional)',
        },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Units imported' })
  @ApiResponse({ status: 400, description: 'Invalid CSV format or row validation errors' })
  @ApiResponse({ status: 403, description: 'Insufficient role or cross-tenant access' })
  bulkImport(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: { buffer: Buffer },
  ) {
    return this.service.bulkImportUnits(id, file.buffer);
  }
}
