import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import {
  OnGatewayConnection,
  OnGatewayInit,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Model } from 'mongoose';
import { Server, Socket } from 'socket.io';

import { resolveJwtSecret } from '../auth/constants';
import { getCorsOptions } from '../config/cors';
import { Resume } from './schemas/resume.schema';

type ProgressStep =
  | 'title'
  | 'jd-requirements'
  | 'summary'
  | 'skills'
  | 'experience'
  | 'ats';
const OWNER_CACHE_LIMIT = 500;

const userRoom = (userId: string) => `user:${userId}`;

/**
 * Generation progress events. Sockets must present the same JWT as the REST
 * API; each socket joins its user's room and events are emitted only there
 * (previously they were broadcast to every connected client).
 */
@WebSocketGateway({
  cors: getCorsOptions(),
})
export class ResumesGateway implements OnGatewayInit, OnGatewayConnection {
  @WebSocketServer()
  server: Server;

  private readonly logger = new Logger(ResumesGateway.name);
  private readonly jwt: JwtService;
  /** resumeId → owner userId (small LRU: generation touches few resumes at once). */
  private readonly owners = new Map<string, string>();

  constructor(
    @InjectModel(Resume.name) private resumeModel: Model<Resume>,
    config: ConfigService,
  ) {
    this.jwt = new JwtService({
      secret: resolveJwtSecret(config.get<string>('jwt.secret')),
    });
  }

  afterInit(server: Server) {
    server.use((socket, next) => {
      const auth = socket.handshake.auth as { token?: unknown } | undefined;
      const token = typeof auth?.token === 'string' ? auth.token : '';
      try {
        const payload = this.jwt.verify<{ _id: string }>(token);
        (socket.data as { userId?: string }).userId = String(payload._id);
        next();
      } catch {
        next(new Error('unauthorized'));
      }
    });
  }

  async handleConnection(client: Socket) {
    const userId = (client.data as { userId?: string }).userId;
    if (userId) await client.join(userRoom(userId));
  }

  /** Remember who owns a resume so later events can skip the lookup. */
  rememberOwner(resumeId: string, userId: string) {
    this.owners.delete(resumeId);
    this.owners.set(resumeId, String(userId));
    if (this.owners.size > OWNER_CACHE_LIMIT) {
      // Evict the oldest entry (Map keeps insertion order).
      for (const oldest of this.owners.keys()) {
        this.owners.delete(oldest);
        break;
      }
    }
  }

  /** Never rejects: callers fire and forget, and an unhandled rejection
   * (e.g. Mongo unreachable during the owner lookup) would end the process. */
  private async emitToOwner(
    resumeId: string,
    event: string,
    payload: Record<string, unknown>,
  ) {
    if (!this.server) {
      this.logger.warn(`WebSocket server not ready; skipping ${event}`);
      return;
    }
    try {
      let owner = this.owners.get(resumeId);
      if (!owner) {
        const resume = await this.resumeModel
          .findById(resumeId, { userId: 1 })
          .lean()
          .exec();
        if (!resume) return;
        owner = String(resume.userId);
        this.rememberOwner(resumeId, owner);
      }
      this.server.to(userRoom(owner)).emit(event, payload);
    } catch (error) {
      this.logger.warn(
        `Could not send ${event} for resume ${resumeId}: ${(error as Error).message}`,
      );
    }
  }

  emitDone(id: string) {
    void this.emitToOwner(id, 'generate:done', { id }).finally(() =>
      this.owners.delete(id),
    );
  }

  emitProgress(
    id: string,
    payload: { step: ProgressStep; index?: number; total?: number },
  ) {
    void this.emitToOwner(id, 'generate:progress', { id, ...payload });
  }

  emitFailed(id: string, message?: string) {
    void this.emitToOwner(id, 'generate:failed', { id, message }).finally(() =>
      this.owners.delete(id),
    );
  }
}
