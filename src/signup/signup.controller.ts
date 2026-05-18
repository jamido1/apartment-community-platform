import { Body, Controller, Post, Req, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { parseBody } from '@/common/parse-body';
import { BearerAuthGuard, type BearerUser } from '@/common/guards/bearer-auth.guard';
import { CreateOrgSignupSchema } from './dto/signup.dto';
import { SignupService } from './signup.service';

@ApiTags('Signup')
@Controller('signup')
export class SignupController {
  constructor(private readonly service: SignupService) {}

  @Post('organizations')
  @UseGuards(BearerAuthGuard)
  @ApiBearerAuth('clerk-jwt')
  @ApiOperation({ summary: 'Create a new organization (self-service PM onboarding)' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['name', 'slug', 'billingEmail'],
      properties: {
        name: { type: 'string', minLength: 1, maxLength: 200, example: 'Acme Property Management' },
        slug: { type: 'string', minLength: 2, maxLength: 50, pattern: '^[a-z0-9-]+$', example: 'acme-pm' },
        billingEmail: { type: 'string', format: 'email', example: 'billing@acme.com' },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Organization and owner membership created' })
  @ApiResponse({ status: 401, description: 'Missing or invalid Bearer token' })
  @ApiResponse({ status: 409, description: 'Email domain or slug already registered' })
  create(
    @Body() body: unknown,
    @Req() req: Request & { bearerUser?: BearerUser },
  ) {
    return this.service.createOrganization(
      req.bearerUser!.clerkId,
      parseBody(CreateOrgSignupSchema, body),
    );
  }
}
