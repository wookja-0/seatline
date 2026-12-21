import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JwtService } from '../../src/auth/jwt.service';

function makeKey(kid = '2026-12-13') {
  const dir = mkdtempSync(join(tmpdir(), 'jwt-'));
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  writeFileSync(join(dir, 'private.pem'), privateKey.export({ type: 'pkcs8', format: 'pem' }));
  writeFileSync(join(dir, 'kid'), kid);
  return { path: join(dir, 'private.pem'), privateKey };
}

describe('JwtService', () => {
  const k = makeKey();
  const jwt = new JwtService({ port: 0, databaseUrl: '', jwtPrivateKeyPath: k.path, jwtTtlSeconds: 3600 });
  const user = { id: '0193f000-0000-7000-8000-000000000001', email: 'a@example.com', name: '지우', role: 'user' };

  it('(AU1 일부) 클레임 iss·aud·sub·role·exp(1h)·jti, kid 헤더', () => {
    const now = Date.UTC(2026, 11, 18, 3, 0, 0);
    const { token, claims } = jwt.issue(user, now);
    const header = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString());
    expect(header).toEqual({ alg: 'RS256', typ: 'JWT', kid: '2026-12-13' });
    expect(claims.iss).toBe('seatline-user');
    expect(claims.aud).toBe('seatline');
    expect(claims.sub).toBe(user.id);
    expect(claims.role).toBe('user');
    expect(claims.email).toBe(user.email);
    expect(claims.exp - claims.iat).toBe(3600);
    expect(claims.jti).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
    expect(jwt.verify(token, now + 1000)?.sub).toBe(user.id);
  });

  it('(AU6 일부) JWKS에 kid·RS256, 공개키로 검증 가능', () => {
    const jwks = jwt.jwks();
    expect(jwks.keys).toHaveLength(1);
    expect(jwks.keys[0]).toMatchObject({ kid: '2026-12-13', alg: 'RS256', use: 'sig', kty: 'RSA' });
    expect(jwks.keys[0]).not.toHaveProperty('d');
  });

  it('[SEC1] 만료·서명 변조·다른 aud·다른 키는 거부', () => {
    const now = Date.now();
    const { token } = jwt.issue(user, now);
    expect(jwt.verify(token, now + 3601 * 1000)).toBeNull(); // 만료
    const [h, p, s] = token.split('.');
    const tampered = JSON.parse(Buffer.from(p, 'base64url').toString());
    tampered.role = 'admin';
    expect(jwt.verify(`${h}.${Buffer.from(JSON.stringify(tampered)).toString('base64url')}.${s}`, now)).toBeNull();
    const otherAud = { ...JSON.parse(Buffer.from(p, 'base64url').toString()), aud: 'other' };
    const input = `${h}.${Buffer.from(JSON.stringify(otherAud)).toString('base64url')}`;
    const resigned = `${input}.${sign('RSA-SHA256', Buffer.from(input), k.privateKey).toString('base64url')}`;
    expect(jwt.verify(resigned, now)).toBeNull(); // 올바른 서명이지만 aud 다름
    const other = makeKey();
    const forged = `${h}.${p}.${sign('RSA-SHA256', Buffer.from(`${h}.${p}`), other.privateKey).toString('base64url')}`;
    expect(jwt.verify(forged, now)).toBeNull(); // 다른 키
    expect(jwt.verify('garbage', now)).toBeNull();
  });
});
