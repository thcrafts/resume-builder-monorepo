import type { Request } from 'express';
import type { HeadlineMode } from '@resume-builder/shared';

/** Shape of `req.user` set by JwtStrategy.validate. */
export interface AuthUser {
  _id: string;
  name: string;
  email: string;
  role: string;
  template: string;
  headlineMode?: HeadlineMode;
  isSuperAdmin: boolean;
}

export type AuthedRequest = Request & { user: AuthUser };
