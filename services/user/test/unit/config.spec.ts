import { ConfigError, loadConfig, parseDuration } from '../../src/config';

describe('config', () => {
  it('[CF2] 필수 환경변수 누락이면 이름과 함께 실패', () => {
    expect(() => loadConfig({ SERVICE_NAME: 'user' })).toThrow(ConfigError);
    try {
      loadConfig({ SERVICE_NAME: 'user' });
    } catch (e) {
      expect((e as ConfigError).missing).toEqual(['DATABASE_URL', 'JWT_PRIVATE_KEY_PATH']);
    }
    const c = loadConfig({ SERVICE_NAME: 'user', DATABASE_URL: 'postgresql://x', JWT_PRIVATE_KEY_PATH: '/k' });
    expect(c.jwtTtlSeconds).toBe(3600);
  });
  it('기간 파싱', () => {
    expect(parseDuration('1h')).toBe(3600);
    expect(parseDuration('30m')).toBe(1800);
    expect(parseDuration('45s')).toBe(45);
  });
});
