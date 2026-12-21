// 이벤트·사유 → 메일 종류(docs/notification.md "메일 종류"). REFUNDED·USER_CANCELED는 보내지 않는다.
export type MailType = 'M1' | 'M2' | 'M3' | 'M4';

export function decideMail(type: string, data: { reason?: string }): MailType | null {
  switch (type) {
    case 'reservation.confirmed':
      return 'M1';
    case 'reservation.cancelled':
      return data.reason === 'PAYMENT_FAILED' ? 'M2' : data.reason === 'EXPIRED' ? 'M3' : null;
    case 'payment.refunded':
      return 'M4';
    default:
      return null;
  }
}
