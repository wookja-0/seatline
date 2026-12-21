import { Inject, Injectable } from '@nestjs/common';
import { KeyObject, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { CONFIG, Config } from '../config';
import { uuidv7 } from '../common/uuid';

export const ISSUER = 'seatline-user';
export const AUDIENCE = 'seatline';

export interface AccessClaims {
  iss: string;
  aud: string;
  sub: string;
  email: string;
  name: string;
  role: 'user' | 'admin';
  iat: number;
  exp: number;
  jti: string;
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');

// RS256 JWT 발급·검증과 JWKS. 키는 Secret user-jwt-keys(private.pem, kid)를 마운트한 경로에서 읽는다.
@Injectable()
export class JwtService {
  private readonly privateKey: KeyObject;
  private readonly publicKey: KeyObject;
  readonly kid: string;

  constructor(@Inject(CONFIG) private readonly config: Config) {
    const pem = readFileSync(config.jwtPrivateKeyPath, 'utf8');
    this.privateKey = createPrivateKey(pem);
    this.publicKey = createPublicKey(this.privateKey);
    let kid = 'default';
    try {
      kid = readFileSync(join(dirname(config.jwtPrivateKeyPath), 'kid'), 'utf8').trim() || kid;
    } catch {
      /* kid 파일이 없으면 기본값 */
    }
    this.kid = kid;
  }

  issue(user: { id: string; email: string; name: string; role: string }, now = Date.now()) {
    const iat = Math.floor(now / 1000);
    const claims: AccessClaims = {
      iss: ISSUER,
      aud: AUDIENCE,
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role === 'admin' ? 'admin' : 'user',
      iat,
      exp: iat + this.config.jwtTtlSeconds,
      jti: uuidv7(now),
    };
    const header = { alg: 'RS256', typ: 'JWT', kid: this.kid };
    const input = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`;
    const sig = sign('RSA-SHA256', Buffer.from(input), this.privateKey);
    return { token: `${input}.${b64url(sig)}`, claims };
  }

  jwks() {
    const jwk = this.publicKey.export({ format: 'jwk' });
    return { keys: [{ ...jwk, kid: this.kid, alg: 'RS256', use: 'sig' }] };
  }

  // 서명·iss·aud·exp 확인. 실패하면 null
  verify(token: string, now = Date.now()): AccessClaims | null {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    try {
      const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
      if (header.alg !== 'RS256' || header.kid !== this.kid) return null;
      const ok = verify(
        'RSA-SHA256',
        Buffer.from(`${parts[0]}.${parts[1]}`),
        this.publicKey,
        Buffer.from(parts[2], 'base64url'),
      );
      if (!ok) return null;
      const c = JSON.parse(Buffer.from(parts[1], 'base64url').toString()) as AccessClaims;
      if (c.iss !== ISSUER || c.aud !== AUDIENCE) return null;
      if (typeof c.exp !== 'number' || c.exp * 1000 <= now) return null;
      return c;
    } catch {
      return null;
    }
  }
}
