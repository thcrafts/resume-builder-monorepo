import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { configureApp } from './../src/configure-app';

/** The real app (modules, guards, pipes, filters) against a throwaway database. */
describe('Rolefit API (e2e)', () => {
  let app: INestApplication<App>;
  let token = '';
  const user = {
    email: 'e2e@rolefit.invalid',
    name: 'E2E User',
    password: 'e2e-password',
  };
  const api = () => request(app.getHttpServer());

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = configureApp(
      moduleFixture.createNestApplication(),
    ) as INestApplication<App>;
    await app.init();
    await app.get<Connection>(getConnectionToken()).dropDatabase();
  });

  afterAll(async () => {
    await app.get<Connection>(getConnectionToken()).dropDatabase();
    await app.close();
  });

  it('answers the health check', () =>
    api().get('/api').expect(200).expect({ status: 'ok' }));

  it('registers and signs in', async () => {
    await api().post('/api/auth/register').send(user).expect(201);
    const login = await api()
      .post('/api/auth/login')
      .send({ email: user.email, password: user.password })
      .expect(201);
    token = (login.body as { access_token: string }).access_token;
    expect(token).toBeTruthy();
  });

  it('rejects a query operator as the login email', () =>
    api()
      .post('/api/auth/login')
      .send({ email: { $ne: null }, password: user.password })
      .expect(401));

  it('answers 400 for a malformed id and 404 for an unknown one', async () => {
    await api()
      .get('/api/resumes/not-an-id')
      .set('Authorization', `Bearer ${token}`)
      .expect(400);
    await api()
      .get('/api/resumes/aaaaaaaaaaaaaaaaaaaaaaaa')
      .set('Authorization', `Bearer ${token}`)
      .expect(404);
  });

  it('validates profile updates and ignores fields a user may not set', async () => {
    await api()
      .put('/api/users/profile')
      .set('Authorization', `Bearer ${token}`)
      .send({ downloadFolder: { not: 'a string' } })
      .expect(400);
    const res = await api()
      .put('/api/users/profile')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Renamed', role: 'admin' })
      .expect(200);
    expect(res.body).toMatchObject({ name: 'Renamed', role: 'user' });
  });

  it('keeps admin routes from normal users', () =>
    api()
      .get('/api/users')
      .set('Authorization', `Bearer ${token}`)
      .expect(403));

  it('rate-limits repeated sign-in attempts', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) {
      const res = await api()
        .post('/api/auth/login')
        .send({ email: user.email, password: 'wrong' });
      codes.push(res.status);
    }
    expect(codes).toContain(429);
    expect(codes.slice(0, 7).every((code) => code === 401)).toBe(true);
  });
});
