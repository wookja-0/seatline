// 템플릿 렌더(src/templates/{M1..M4}.{subject,html,txt}.hbs). 시간은 web과 같은 표기(format.ts).
import Handlebars from 'handlebars';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { dateTime, won } from '../common/format';
import type { MailType } from './decide';

const DIR = join(__dirname, '..', 'templates');
const hb = Handlebars.create();
hb.registerPartial('layout.html', readFileSync(join(DIR, '_layout.html.hbs'), 'utf8'));
hb.registerPartial('layout.txt', readFileSync(join(DIR, '_layout.txt.hbs'), 'utf8'));
const compiled = new Map<string, HandlebarsTemplateDelegate>();
function tpl(name: string, text = false) {
  if (!compiled.has(name))
    compiled.set(name, hb.compile(readFileSync(join(DIR, `${name}.hbs`), 'utf8'), { noEscape: text }));
  return compiled.get(name)!;
}

export interface SeatRef {
  zone: string;
  row: string;
  no: number;
  grade: string;
}

const zoneName = (z: string) => (z === '2F' ? '2층' : `1층 ${z}구역`);

/** "1층 B구역 D8, D9 (R석 2매)" */
export function seatText(seats: SeatRef[]) {
  const byZone = new Map<string, string[]>();
  const grades = new Map<string, number>();
  for (const s of seats) {
    byZone.set(s.zone, [...(byZone.get(s.zone) ?? []), `${s.row}${s.no}`]);
    grades.set(s.grade, (grades.get(s.grade) ?? 0) + 1);
  }
  const where = [...byZone].map(([z, list]) => `${zoneName(z)} ${list.join(', ')}`).join(' · ');
  return `${where} (${[...grades].map(([g, n]) => `${g}석 ${n}매`).join(', ')})`;
}

const methodName: Record<string, string> = {
  card: '테스트 카드 •••• 0000',
  easy: '테스트 간편결제',
  bank: '테스트 계좌',
};

export interface Rendered {
  subject: string;
  html: string;
  text: string;
}

export function renderMail(type: MailType, d: Record<string, any>, baseUrl: string): Rendered {
  const kst = (iso?: string) => (iso ? `${dateTime(iso)} KST` : '');
  const rows: Record<MailType, [string, string][]> = {
    M1: [
      ['예매번호', d.code],
      ['공연', d.eventTitle],
      ['일시', kst(d.startsAt)],
      ['공연장', d.venue],
      ['좌석', seatText(d.seats ?? [])],
      ['결제 금액', won(d.amount)],
    ],
    M2: [
      ['공연', d.eventTitle],
      ['일시', kst(d.startsAt)],
      ['좌석', seatText(d.seats ?? [])],
    ],
    M3: [
      ['공연', d.eventTitle],
      ['일시', kst(d.startsAt)],
      ['좌석', seatText(d.seats ?? [])],
    ],
    M4: [
      ['예매번호', d.code],
      ['공연', d.eventTitle],
      ['환불 금액', won(d.amount)],
      ['환불 수단', methodName[d.method] ?? '테스트 카드 •••• 0000'],
      ['환불 시각', kst(d.refundedAt)],
    ],
  };
  const ctx = {
    ...d,
    rows: rows[type],
    myUrl: `${baseUrl}/me/reservations`,
    eventUrl: `${baseUrl}/events/${d.eventId ?? ''}`,
  };
  const subject = tpl(`${type}.subject`, true)(ctx).trim();
  return {
    subject,
    html: tpl(`${type}.html`)({ ...ctx, subject }),
    text:
      tpl(
        `${type}.txt`,
        true,
      )(ctx)
        .replace(/\n{3,}/g, '\n\n')
        .trim() + '\n',
  };
}
