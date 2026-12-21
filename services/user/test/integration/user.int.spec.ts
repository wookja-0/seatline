// 통합: 실제 Postgres(testcontainers) + 앱 전체(Fastify inject)
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../../src/bootstrap';
import { migrateUp } from '../../src/migrate';

let pg: StartedPostgreSqlContainer;
let app: NestFastifyApplication;

beforeAll(async () => {
  pg = await new PostgreSqlContainer('postgres:17').start();
  expect(await migrateUp(pg.getConnectionUri())).toEqual(['0001_init']);
  expect(await migrateUp(pg.getConnectionUri())).toEqual([]); // 멱등
  const dir = mkdtempSync(join(tmpdir(), 'jwt-'));
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  writeFileSync(join(dir, 'private.pem'), privateKey.export({ type: 'pkcs8', format: 'pem' }));
  writeFileSync(join(dir, 'kid'), '2026-12-13');
  app = await createApp({
    port: 0,
    databaseUrl: pg.getConnectionUri(),
    jwtPrivateKeyPath: join(dir, 'private.pem'),
    jwtTtlSeconds: 3600,
  });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});

afterAll(async () => {
  await app?.close();
  await pg?.stop();
});

const req = (method: 'GET' | 'POST', url: string, payload?: unknown, token?: string) =>
  app.inject({ method, url, payload: payload as any, headers: token ? { authorization: `Bearer ${token}` } : {} });

const claimsOf = (t: string) => JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString());

describe('user API', () => {
  it('[AU1] 가입 → 로그인 → JWT 클레임(iss, aud, sub, role, exp 1h), /api/users/me', async () => {
    const s = await req('POST', '/api/users', { email: 'jiwoo@example.com', password: 'password123', name: '김지우' });
    expect(s.statusCode).toBe(201);
    const user = s.json();
    expect(user).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      email: 'jiwoo@example.com',
      name: '김지우',
      role: 'user',
    });
    const l = await req('POST', '/api/auth/login', { email: 'JIWOO@example.com', password: 'password123' });
    expect(l.statusCode).toBe(200);
    const body = l.json();
    expect(body.user).toEqual(user);
    expect(body.expiresAt).toMatch(/\+09:00$/);
    const c = claimsOf(body.accessToken);
    expect(c).toMatchObject({
      iss: 'seatline-user',
      aud: 'seatline',
      sub: user.id,
      role: 'user',
      email: 'jiwoo@example.com',
      name: '김지우',
    });
    expect(c.exp - c.iat).toBe(3600);
    expect(typeof c.jti).toBe('string');
    const me = await req('GET', '/api/users/me', undefined, body.accessToken);
    expect(me.statusCode).toBe(200);
    expect(me.json()).toEqual(user);
  });

  it('[AU3] 중복 이메일(대소문자 무시) 409 EMAIL_TAKEN', async () => {
    await req('POST', '/api/users', { email: 'dup@example.com', password: 'password123', name: 'a' });
    const r = await req('POST', '/api/users', { email: 'DUP@example.com', password: 'password123', name: 'b' });
    expect(r.statusCode).toBe(409);
    expect(r.json()).toEqual({ error: { code: 'EMAIL_TAKEN', message: expect.any(String) } });
  });

  it('[AU4] 틀린 비밀번호와 없는 이메일은 같은 401 INVALID_CREDENTIALS', async () => {
    await req('POST', '/api/users', { email: 'au4@example.com', password: 'password123', name: 'a' });
    const wrong = await req('POST', '/api/auth/login', { email: 'au4@example.com', password: 'nope-nope' });
    const none = await req('POST', '/api/auth/login', { email: 'nobody@example.com', password: 'nope-nope' });
    expect(wrong.statusCode).toBe(401);
    expect(none.statusCode).toBe(401);
    expect(wrong.json()).toEqual(none.json());
    expect(wrong.json().error.code).toBe('INVALID_CREDENTIALS');
  });

  it('[AU7] /internal/users/{id}: 이메일 반환, 없는 id 404', async () => {
    const u = (
      await req('POST', '/api/users', { email: 'au7@example.com', password: 'password123', name: '수신자' })
    ).json();
    const r = await req('GET', `/internal/users/${u.id}`);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ id: u.id, email: 'au7@example.com', name: '수신자' });
    const nf = await req('GET', '/internal/users/0193f000-0000-7000-8000-000000000000');
    expect(nf.statusCode).toBe(404);
    expect(nf.json().error.code).toBe('NOT_FOUND');
    expect((await req('GET', '/internal/users/not-a-uuid')).statusCode).toBe(404);
  });

  it('[SV2] 오류 형식 { error: { code, message } }: 검증 실패, 인증 없음, 없는 경로', async () => {
    const v = await req('POST', '/api/users', { email: 'x', password: '1', name: '' });
    expect(v.statusCode).toBe(400);
    expect(v.json().error.code).toBe('VALIDATION_FAILED');
    expect(Object.keys(v.json().error.details.fields).sort()).toEqual(['email', 'name', 'password']);
    const extra = await req('POST', '/api/users', {
      email: 'e@example.com',
      password: 'password123',
      name: 'a',
      role: 'admin',
    });
    expect(extra.statusCode).toBe(400); // forbidNonWhitelisted: role 주입 불가
    const un = await req('GET', '/api/users/me');
    expect(un.statusCode).toBe(401);
    expect(un.json()).toEqual({ error: { code: 'UNAUTHENTICATED', message: expect.any(String) } });
    const nf = await req('GET', '/api/nope');
    expect(nf.statusCode).toBe(404);
    expect(nf.json().error.code).toBe('NOT_FOUND');
    const bad = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: '{bad',
      headers: { 'content-type': 'application/json' },
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe('VALIDATION_FAILED');
  });

  it('(SV1 일부) /healthz, /readyz, /metrics 200', async () => {
    expect((await req('GET', '/healthz')).statusCode).toBe(200);
    expect((await req('GET', '/readyz')).json()).toEqual({ status: 'ok', checks: { db: true } });
    const m = await req('GET', '/metrics');
    expect(m.statusCode).toBe(200);
    expect(m.body).toContain('http_server_requests_seconds');
  });
});
