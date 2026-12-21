import { generateKeyPairSync, sign } from 'node:crypto';
import { JwksVerifier } from '../../src/auth/jwks';
import { ConfigError, loadConfig, parseDuration } from '../../src/config';
import { orderName } from '../../src/payments/payments.service';

describe('payment 단위', () => {
  it('[CF2] 필수 환경변수 누락이면 이름과 함께 실패', () => {
    try {
      loadConfig({ SERVICE_NAME: 'payment' });
      throw new Error('통과하면 안 됨');
    } catch (e) {
      expect(e).toBeInstanceOf(ConfigError);
      expect((e as ConfigError).missing).toEqual(['DATABASE_URL', 'KAFKA_BROKERS', 'USER_JWKS_URL']);
    }
    expect(parseDuration('200ms')).toBe(200);
    expect(parseDuration('30s')).toBe(30_000);
    expect(parseDuration('1m')).toBe(60_000);
  });

  it('상품명: 등급별 매수', () => {
    const s = (grade: string) => ({ seatId: 'x', zone: 'B', row: 'D', no: 1, grade, price: 1 });
    expect(orderName('겨울 재즈 나이트', [s('R'), s('R')])).toBe('겨울 재즈 나이트 · R석 2매');
    expect(orderName('공연', [s('VIP'), s('R')])).toBe('공연 · VIP석 1매, R석 1매');
  });

  it('(SEC1 일부, payment) JWKS 검증: 만료·다른 aud·서명 오류 거부, 모르는 kid면 다시 받음', async () => {
    const mk = () => generateKeyPairSync('rsa', { modulusLength: 2048 });
    const k1 = mk();
    const k2 = mk();
    let keys = [{ ...k1.publicKey.export({ format: 'jwk' }), kid: 'a' }];
    let fetches = 0;
    const v = new JwksVerifier('x', async () => {
      fetches++;
      return { keys } as never;
    });
    const b = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const tok = (kid: string, key: typeof k1.privateKey, claims: Record<string, unknown>) => {
      const input = `${b({ alg: 'RS256', kid })}.${b({ iss: 'seatline-user', aud: 'seatline', sub: 'u', exp: Math.floor(Date.now() / 1000) + 60, ...claims })}`;
      return `${input}.${sign('RSA-SHA256', Buffer.from(input), key).toString('base64url')}`;
    };
    expect((await v.verify(tok('a', k1.privateKey, {})))?.sub).toBe('u');
    expect(await v.verify(tok('a', k1.privateKey, { exp: 1 }))).toBeNull();
    expect(await v.verify(tok('a', k1.privateKey, { aud: 'other' }))).toBeNull();
    expect(await v.verify(tok('a', k2.privateKey, {}))).toBeNull();
    // 키 교체: 새 kid는 즉시 다시 받아 검증
    keys = [...keys, { ...k2.publicKey.export({ format: 'jwk' }), kid: 'b' }];
    const before = fetches;
    expect((await v.verify(tok('b', k2.privateKey, {})))?.sub).toBe('u');
    expect(fetches).toBe(before + 1);
  });
});
