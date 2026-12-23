import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-local';
import { AuthService, type ValidatedUser } from './auth.service';

@Injectable()
export class LocalStrategy extends PassportStrategy(Strategy, 'local') {
  constructor(private authService: AuthService) {
    super({ usernameField: 'email' });
  }

  /** Only plain strings reach the database: an object such as
   * {"$ne": null} would otherwise act as a query operator. */
  async validate(email: unknown, password: unknown): Promise<ValidatedUser> {
    if (
      typeof email !== 'string' ||
      typeof password !== 'string' ||
      !email ||
      email.length > 320 ||
      password.length > 1024
    )
      throw new UnauthorizedException();
    const user = await this.authService.validateUser(email, password);
    if (!user) throw new UnauthorizedException();
    return user;
  }
}
