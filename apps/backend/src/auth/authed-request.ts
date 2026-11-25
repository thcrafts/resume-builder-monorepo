import type { Request } from 'express';

/** Shape of `req.user` set by JwtStrategy.validate. */
export interface AuthUser {
  _id: string;
  name: string;
  email: string;
  role: string;
  template: string;
  isSuperAdmin: boolean;
}

export type AuthedRequest = Request & { user: AuthUser };
