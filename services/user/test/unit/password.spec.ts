import * as argon2 from 'argon2';
import { hashPassword, verifyPassword } from '../../src/users/password';

describe('password', () => {
  it('[AU5] argon2id 해시, 파라미터 m=19456 t=2 p=1, 평문 없음', async () => {
    const h = await hashPassword('correct horse battery');
    expect(h.startsWith('$argon2id$v=19$m=19456,t=2,p=1$')).toBe(true);
    expect(h).not.toContain('correct horse battery');
    expect(await verifyPassword(h, 'correct horse battery')).toBe(true);
    expect(await verifyPassword(h, 'wrong')).toBe(false);
    expect(argon2.needsRehash(h, { memoryCost: 19456, timeCost: 2, parallelism: 1 })).toBe(false);
  });
});
