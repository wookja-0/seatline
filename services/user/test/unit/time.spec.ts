import { toKst } from '../../src/common/time';
import { uuidv7 } from '../../src/common/uuid';

describe('시간·ID', () => {
  it('(SV4 일부) KST +09:00 RFC3339', () => {
    expect(toKst(new Date('2026-12-07T05:00:00Z'))).toBe('2026-12-07T14:00:00+09:00');
  });
  it('UUIDv7 형식과 시간 순서', () => {
    const a = uuidv7(1000);
    const b = uuidv7(2000);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a < b).toBe(true);
  });
});
