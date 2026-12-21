import { decideMail } from '../../src/mail/decide';
import { renderMail, seatText } from '../../src/mail/render';

const seats = [
  { seatId: 'a', zone: 'B', row: 'D', no: 8, grade: 'R', price: 99000 },
  { seatId: 'b', zone: 'B', row: 'D', no: 9, grade: 'R', price: 99000 },
];
const base = {
  reservationId: 'r',
  code: 'R-0193B6C4',
  userId: 'u',
  eventId: 'e1',
  eventTitle: '겨울 재즈 나이트',
  venue: '한강아트홀',
  startsAt: '2027-01-16T19:30:00+09:00',
  seats,
  amount: 198000,
};

describe('메일 종류 결정표', () => {
  it.each([
    ['reservation.confirmed', {}, 'M1'],
    ['reservation.cancelled', { reason: 'PAYMENT_FAILED' }, 'M2'],
    ['reservation.cancelled', { reason: 'EXPIRED' }, 'M3'],
    ['reservation.cancelled', { reason: 'REFUNDED' }, null],
    ['reservation.cancelled', { reason: 'USER_CANCELED' }, null],
    ['payment.refunded', {}, 'M4'],
    ['reservation.held', {}, null],
  ])('[N1] %s %j → %s', (type, data, want) => {
    expect(decideMail(type, data)).toBe(want);
  });
});

describe('템플릿 렌더', () => {
  it('[N2] M1: 제목·공연명·좌석·KST 시각·금액·입장 코드·링크, 빈 값 없음', () => {
    const m = renderMail('M1', base, 'http://localhost');
    expect(m.subject).toBe('[seatline] 예매가 확정됐어요 · 겨울 재즈 나이트');
    for (const s of [
      '예매가 확정됐어요',
      '겨울 재즈 나이트',
      '2027.01.16(토) 19:30 KST',
      '한강아트홀',
      '1층 B구역 D8, D9 (R석 2매)',
      '198,000원',
      'R-0193B6C4',
      'http://localhost/me/reservations',
      '입장 코드',
    ]) {
      expect(m.html).toContain(s);
      if (s !== '입장 코드') expect(m.text).toContain(s);
    }
    expect(m.html).not.toMatch(/undefined|null|\{\{/);
    expect(m.text).not.toMatch(/undefined|null|\{\{/);
  });
  it('[N2] M2·M3: 청구 없음 문구, 다시 예매 링크 / M4: 환불 금액·수단·시각', () => {
    const m2 = renderMail('M2', { ...base, reason: 'PAYMENT_FAILED' }, 'http://localhost');
    expect(m2.subject).toBe('[seatline] 결제가 완료되지 않아 예매가 취소됐어요');
    expect(m2.html).toContain('청구된 금액은 없어요');
    expect(m2.html).toContain('http://localhost/events/e1');
    expect(m2.html).not.toContain('입장 코드');
    const m3 = renderMail('M3', { ...base, reason: 'EXPIRED' }, 'http://localhost');
    expect(m3.subject).toBe('[seatline] 선점 시간이 지나 예매가 취소됐어요');
    expect(m3.text).toContain('5분 안에 결제가 끝나지 않아');
    const m4 = renderMail(
      'M4',
      { ...base, method: 'card', refundedAt: '2026-12-13T00:40:00+09:00' },
      'http://localhost',
    );
    expect(m4.subject).toBe('[seatline] 환불이 완료됐어요 · 겨울 재즈 나이트');
    for (const s of ['198,000원', '테스트 카드 •••• 0000', '2026.12.13(일) 00:40 KST', 'R-0193B6C4'])
      expect(m4.html).toContain(s);
  });
  it('좌석 표기', () => {
    expect(
      seatText([
        { zone: '2F', row: 'A', no: 1, grade: 'S' },
        { zone: 'A', row: 'A', no: 3, grade: 'VIP' },
      ]),
    ).toBe('2층 A1 · 1층 A구역 A3 (S석 1매, VIP석 1매)');
  });
});
