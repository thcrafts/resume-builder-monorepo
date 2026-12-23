import { BadRequestException, HttpException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Error as MongooseError, Types } from 'mongoose';
import { LocalStrategy } from '../auth/local.strategy';
import { updateProfileSchema } from '../users/dto/user.schemas';
import { MongoExceptionFilter } from './mongo-exception.filter';
import { ParseObjectIdPipe } from './object-id.pipe';
import {
  AuthAttemptsLimit,
  RequestThrottlerGuard,
  resetRateLimits,
} from './throttle';

describe('ParseObjectIdPipe', () => {
  it('accepts ObjectIds and rejects anything else with 400', () => {
    const pipe = new ParseObjectIdPipe();
    expect(pipe.transform('6b21d8d34deaf09cb214a802')).toBe(
      '6b21d8d34deaf09cb214a802',
    );
    for (const bad of ['x', '6b21d8d34deaf09cb214a80', { $ne: null }])
      expect(() => pipe.transform(bad)).toThrow(BadRequestException);
  });
});

describe('MongoExceptionFilter', () => {
  it('answers 400 for a cast error', () => {
    const json = jest.fn();
    const status = jest.fn(() => ({ json }));
    const host = {
      switchToHttp: () => ({
        getResponse: () => ({ headersSent: false, status }),
      }),
    };
    new MongoExceptionFilter().catch(
      new MongooseError.CastError('ObjectId', 'x', '_id'),
      host as never,
    );
    expect(status).toHaveBeenCalledWith(400);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 400, message: 'Invalid _id' }),
    );
  });
});

describe('profile update schema', () => {
  it('drops fields a user may not set and checks types', () => {
    expect(
      updateProfileSchema.parse({
        name: 'Jamie',
        role: 'admin',
        email: 'a@b.c',
      }),
    ).toEqual({ name: 'Jamie' });
    expect(
      updateProfileSchema.safeParse({ downloadFolder: { x: 1 } }).success,
    ).toBe(false);
    expect(
      updateProfileSchema.safeParse({ instructions: 'x'.repeat(20_001) })
        .success,
    ).toBe(false);
  });
});

describe('login credentials', () => {
  it('rejects non-string credentials before any lookup', async () => {
    const validateUser = jest.fn();
    const strategy = new LocalStrategy({ validateUser } as never);
    await expect(strategy.validate({ $ne: null }, 'x')).rejects.toThrow();
    await expect(strategy.validate('a@b.c', { $gt: '' })).rejects.toThrow();
    expect(validateUser).not.toHaveBeenCalled();
  });
});

describe('RequestThrottlerGuard', () => {
  afterEach(() => resetRateLimits());

  class Controller {
    @AuthAttemptsLimit()
    login(this: void) {}

    open(this: void) {}
  }
  const guard = new RequestThrottlerGuard(new Reflector());
  const context = (
    handler: keyof Controller,
    req: Record<string, unknown>,
  ) => ({
    getHandler: () => Controller.prototype[handler],
    getClass: () => Controller,
    switchToHttp: () => ({
      getRequest: () => req,
      getResponse: () => ({ setHeader: jest.fn() }),
    }),
  });
  const viaProxy = (ip: string) => ({
    headers: { 'x-forwarded-for': ip },
    socket: { remoteAddress: '127.0.0.1' },
  });

  it('allows the limit, then answers 429', () => {
    const req = viaProxy('192.168.1.30');
    for (let i = 0; i < 10; i++)
      expect(guard.canActivate(context('login', req) as never)).toBe(true);
    expect(() => guard.canActivate(context('login', req) as never)).toThrow(
      HttpException,
    );
  });

  it('counts each client behind the dev proxy separately', () => {
    for (let i = 0; i < 10; i++)
      guard.canActivate(context('login', viaProxy('192.168.1.30')) as never);
    expect(
      guard.canActivate(context('login', viaProxy('192.168.1.31')) as never),
    ).toBe(true);
  });

  it('counts signed-in users by their id (an ObjectId), wherever they connect from', () => {
    const user = { _id: new Types.ObjectId() };
    for (let i = 0; i < 10; i++)
      guard.canActivate(
        context('login', { ...viaProxy(`192.168.1.${i}`), user }) as never,
      );
    // Same user, new address: still over the limit.
    expect(() =>
      guard.canActivate(
        context('login', { ...viaProxy('192.168.1.99'), user }) as never,
      ),
    ).toThrow(HttpException);
    // Another user from the same address: own budget.
    expect(
      guard.canActivate(
        context('login', {
          ...viaProxy('192.168.1.99'),
          user: { _id: new Types.ObjectId() },
        }) as never,
      ),
    ).toBe(true);
  });

  it('leaves routes without a limit alone', () => {
    const req = viaProxy('192.168.1.30');
    for (let i = 0; i < 50; i++)
      expect(guard.canActivate(context('open', req) as never)).toBe(true);
  });
});
