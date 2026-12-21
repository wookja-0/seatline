// 통합: Postgres + Mailpit(testcontainers) + 가짜 user API + 발행 캡처
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { GenericContainer, StartedTestContainer, Wait } from 'testcontainers';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from 'pg';
import { PrismaService } from '../../src/prisma.service';
import { SmtpMailer } from '../../src/mail/mailer';
import { NotificationService } from '../../src/mail/notification.service';
import { UserClient } from '../../src/mail/user-client';
import { migrateUp } from '../../src/migrate';
import { examples, validateEvent } from '../contract';
import type { Config } from '../../src/config';
import { uuidv7 } from '../../src/common/uuid';
import type { OutMessage, Producer } from '../../src/kafka/kafka.service';

let pg: StartedPostgreSqlContainer;
let mailpit: StartedTestContainer;
let users: Server;
let db: Client;
let prisma: PrismaService;
let mailpitApi: string;
const published: OutMessage[] = [];
const producer: Producer = { send: async (m) => void published.push(...m) };
const known = new Map<string, string>();

function svc(overrides: Partial<Config> = {}) {
  const config: Config = {
    port: 0,
    databaseUrl: pg.getConnectionUri(),
    kafkaBrokers: [],
    smtpHost: mailpit.getHost(),
    smtpPort: mailpit.getMappedPort(1025),
    smtpFrom: 'seatline <no-reply@seatline.local>',
    publicBaseUrl: 'http://localhost',
    userServiceUrl: `http://127.0.0.1:${(users.address() as AddressInfo).port}`,
    retryDelaysMs: [10, 10, 10],
    slackWebhookUrl: '',
    ...overrides,
  };
  const s = new NotificationService(prisma, new UserClient(config), new SmtpMailer(config), producer, config);
  s.sleep = async () => undefined;
  return s;
}

beforeAll(async () => {
  [pg, mailpit] = await Promise.all([
    new PostgreSqlContainer('postgres:17').start(),
    new GenericContainer('axllent/mailpit:v1.35.1')
      .withExposedPorts(1025, 8025)
      .withWaitStrategy(Wait.forHttp('/readyz', 8025))
      .start(),
  ]);
  mailpitApi = `http://${mailpit.getHost()}:${mailpit.getMappedPort(8025)}`;
  await migrateUp(pg.getConnectionUri());
  db = new Client({ connectionString: pg.getConnectionUri() });
  await db.connect();
  prisma = new PrismaService({ databaseUrl: pg.getConnectionUri() } as never);
  users = createServer((req, res) => {
    const id = req.url!.split('/').pop()!;
    const email = known.get(id);
    if (!email) return res.writeHead(404).end('{}');
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ id, email, name: '수신자' }));
  });
  await new Promise<void>((r) => users.listen(0, r));
});

afterAll(async () => {
  await prisma?.$disconnect();
  await db?.end();
  users?.close();
  await Promise.all([pg?.stop(), mailpit?.stop()]);
});

function confirmedEvent() {
  const userId = uuidv7();
  known.set(userId, `n+${userId.slice(-8)}@example.com`);
  return {
    id: uuidv7(),
    type: 'reservation.confirmed',
    source: 'reservation',
    time: '2026-12-18T14:00:00+09:00',
    version: 1,
    data: {
      reservationId: uuidv7(),
      code: 'R-0193B6C4',
      userId,
      showId: uuidv7(),
      eventId: uuidv7(),
      eventTitle: '겨울 재즈 나이트',
      venue: '한강아트홀',
      startsAt: '2027-01-16T19:30:00+09:00',
      seats: [{ seatId: uuidv7(), zone: 'B', row: 'D', no: 8, grade: 'R', price: 99000 }],
      amount: 99000,
      paymentId: uuidv7(),
      confirmedAt: '2026-12-18T14:00:00+09:00',
    },
  };
}

async function mails(to: string) {
  const r = await fetch(`${mailpitApi}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`);
  return ((await r.json()) as { messages: { ID: string; Subject: string }[] }).messages ?? [];
}

describe('notification', () => {
  it('[N3] M1 발송: Mailpit에 1통, 수신자·제목·헤더 일치', async () => {
    const ev = confirmedEvent();
    expect(await svc().handle(ev as never)).toBe('sent');
    const list = await mails(known.get(ev.data.userId)!);
    expect(list).toHaveLength(1);
    expect(list[0].Subject).toBe('[seatline] 예매가 확정됐어요 · 겨울 재즈 나이트');
    const h = (await (await fetch(`${mailpitApi}/api/v1/message/${list[0].ID}/headers`)).json()) as Record<
      string,
      string[]
    >;
    expect(h['X-Seatline-Mail']).toEqual(['M1']);
    expect(h['X-Seatline-Event-Id']).toEqual([ev.id]);
    expect(h['From'][0]).toContain('no-reply@seatline.local');
    const row = (await db.query(`SELECT mail_type, to_email FROM sent_mails WHERE event_id = $1`, [ev.id])).rows[0];
    expect(row).toEqual({ mail_type: 'M1', to_email: known.get(ev.data.userId) });
  });

  it('[N4] 같은 이벤트 2번 전달 → 메일 1통', async () => {
    const ev = confirmedEvent();
    const s = svc();
    expect(await s.handle(ev as never)).toBe('sent');
    expect(await s.handle(ev as never)).toBe('duplicate');
    expect(await mails(known.get(ev.data.userId)!)).toHaveLength(1);
  });

  it('[N5] SMTP 실패 → 3회 재시도 후 DLQ 1건(attempts=3), 다음 메시지는 정상 처리', async () => {
    published.length = 0;
    const broken = svc({ smtpPort: 1 });
    const ev = confirmedEvent();
    expect(await broken.handle(ev as never)).toBe('dlq');
    expect(published).toHaveLength(1);
    const d = JSON.parse(published[0].value);
    expect(published[0].topic).toBe('notification.dlq');
    expect(d.type).toBe('notification.dlq');
    expect(d.data).toMatchObject({ attempts: 3, original: { id: ev.id } });
    expect(d.data.failedAt).toMatch(/\+09:00$/);
    // inbox에 기록돼 같은 이벤트가 다시 오면 건너뜀(파티션이 막히지 않음)
    expect(await broken.handle(ev as never)).toBe('duplicate');
    const next = confirmedEvent();
    expect(await svc().handle(next as never)).toBe('sent');
  });

  it('[N6] user API 404 → 재시도 없이 DLQ(USER_NOT_FOUND)', async () => {
    published.length = 0;
    const ev = confirmedEvent();
    known.delete(ev.data.userId);
    expect(await svc().handle(ev as never)).toBe('dlq');
    expect(JSON.parse(published[0].value).data).toMatchObject({ error: 'USER_NOT_FOUND', attempts: 1 });
  });

  it('[N7] dlq-replay: Mailpit 복구 후 재처리하면 메일 1통, 재처리 표시', async () => {
    const ev = confirmedEvent();
    expect(await svc({ smtpPort: 1 }).handle(ev as never)).toBe('dlq');
    const s = svc();
    expect(await s.replay(ev as never, true)).toMatch(/^would-replay/);
    expect(await mails(known.get(ev.data.userId)!)).toHaveLength(0);
    expect(await s.replay(ev as never, false)).toBe('sent');
    expect(await mails(known.get(ev.data.userId)!)).toHaveLength(1);
    expect(await s.replay(ev as never, false)).toBe('already-replayed');
    const r = (await db.query(`SELECT result FROM dlq_replays WHERE event_id = $1`, [ev.id])).rows[0];
    expect(r.result).toBe('sent');
  });

  it('REFUNDED·USER_CANCELED 취소는 보내지 않음', async () => {
    const ev = confirmedEvent();
    const c = { ...ev, id: uuidv7(), type: 'reservation.cancelled', data: { ...ev.data, reason: 'REFUNDED' } };
    expect(await svc().handle(c as never)).toBe('skipped');
    expect(await mails(known.get(ev.data.userId)!)).toHaveLength(0);
  });
});

describe('계약', () => {
  it('[K1] DLQ로 보낸 notification.dlq 이벤트가 스키마를 통과', async () => {
    published.length = 0;
    await svc({ smtpPort: 1 }).handle(confirmedEvent() as never);
    expect(published).toHaveLength(1);
    expect(validateEvent(JSON.parse(published[0].value))).toEqual([]);
  });

  it('[K2] 예시 이벤트(confirmed, cancelled, refunded)를 처리', async () => {
    const ex = examples();
    for (const t of ['reservation.confirmed', 'reservation.cancelled', 'payment.refunded']) {
      const env = { ...ex[t], id: uuidv7(), data: { ...ex[t].data, userId: confirmedEvent().data.userId } };
      await expect(svc().handle(env as never)).resolves.toMatch(/sent|skipped/);
    }
  });
});
