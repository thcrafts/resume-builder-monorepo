import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { clientAddress } from './local-request';

const MINUTE = 60_000;
const LIMIT_KEY = 'rolefit:rate-limit';

interface Limit {
  limit: number;
  windowMs: number;
}

/** Fixed windows per route and caller, in memory (one backend process). */
const windows = new Map<string, { count: number; resetAt: number }>();

function sweep(now: number) {
  if (windows.size < 10_000) return;
  for (const [key, entry] of windows)
    if (entry.resetAt <= now) windows.delete(key);
}

/** Test hook. */
export function resetRateLimits(): void {
  windows.clear();
}

/**
 * Allows `limit` requests per caller per window on routes marked with one of
 * the limits below. The caller is the signed-in user, else the client
 * address: behind the Vite dev proxy every request comes from the proxy, so
 * clientAddress reads its X-Forwarded-For (otherwise all LAN users would
 * share one budget). Put it after JwtAuthGuard so the user is known.
 */
@Injectable()
export class RequestThrottlerGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const rule = this.reflector.getAllAndOverride<Limit | undefined>(
      LIMIT_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!rule) return true;
    const req = context.switchToHttp().getRequest<Request>();
    // JwtStrategy puts the user's id on req.user (an ObjectId).
    const userId = (
      req.user as { _id?: string | { toString(): string } } | undefined
    )?._id;
    const id = userId ? String(userId) : '';
    const caller = id ? `user:${id}` : `ip:${clientAddress(req)}`;
    const key = `${context.getClass().name}.${context.getHandler().name}:${caller}`;
    const now = Date.now();
    sweep(now);
    let entry = windows.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + rule.windowMs };
      windows.set(key, entry);
    }
    entry.count += 1;
    if (entry.count <= rule.limit) return true;
    const retryAfter = Math.ceil((entry.resetAt - now) / 1000);
    context
      .switchToHttp()
      .getResponse<Response>()
      .setHeader('Retry-After', String(retryAfter));
    throw new HttpException(
      `Too many requests. Try again in ${retryAfter} s.`,
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

const limit = (count: number, windowMs = MINUTE) =>
  SetMetadata(LIMIT_KEY, { limit: count, windowMs } satisfies Limit);

/** Sign-in and sign-up attempts (password guessing). */
export const AuthAttemptsLimit = () => limit(10);
/** Revealing the stored API key (a password check). */
export const SecretRevealLimit = () => limit(5);
/** Calls that spend the user's AI credit. */
export const AiSpendLimit = () => limit(30);
/** Pages fetched from employers' sites. */
export const OutboundFetchLimit = () => limit(60);
