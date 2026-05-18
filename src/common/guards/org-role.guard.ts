import { CanActivate, ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { OrgRole } from '@/context/request-context';
import { RequestContextService } from '@/context/request-context.service';

export const ROLES_KEY = 'orgRoles';
export const RequireOrgRole = (...roles: OrgRole[]) => SetMetadata(ROLES_KEY, roles);

@Injectable()
export class OrgRoleGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly requestContext: RequestContextService,
  ) {}

  canActivate(execCtx: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<OrgRole[]>(ROLES_KEY, [
      execCtx.getHandler(),
      execCtx.getClass(),
    ]);
    if (!roles || roles.length === 0) return true;

    const ctx = this.requestContext.getOrNull();
    if (!ctx) return false;

    return roles.includes(ctx.role);
  }
}
