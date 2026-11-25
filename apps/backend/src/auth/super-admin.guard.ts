import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';

import type { AuthUser } from './authed-request';

/** Allows only accounts flagged `isSuperAdmin` (set via the backend CLI). */
@Injectable()
export class SuperAdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const { user } = context
      .switchToHttp()
      .getRequest<{ user?: Partial<AuthUser> }>();
    if (!user) throw new ForbiddenException('User not authenticated');
    if (user.isSuperAdmin !== true) {
      throw new ForbiddenException('Super admin access required');
    }
    return true;
  }
}
