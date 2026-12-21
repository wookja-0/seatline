import { createPublicKey, verify, type KeyObject } from 'node:crypto';

export interface Claims {
  iss: string;
  aud: string | string[];
  sub: string;
  role?: string;
  exp: number;
}

type Fetcher = (url: string) => Promise<{ keys: (Record<string, unknown> & { kid?: string })[] }>;

// RS256 검증. JWKS 5분 캐시, 모르는 kid면 즉시 다시 받는다(docs/security.md).
export class JwksVerifier {
  private keys = new Map<string, KeyObject>();
  private fetchedAt = 0;

  constructor(
    private readonly url: string,
    private readonly fetcher: Fetcher = async (u) => {
      const r = await fetch(u, { signal: AbortSignal.timeout(5000) });
      if (!r.ok) throw new Error(`jwks ${r.status}`);
      return r.json() as never;
    },
    private readonly ttlMs = 5 * 60_000,
  ) {}

  private async refresh() {
    const doc = await this.fetcher(this.url);
    const next = new Map<string, KeyObject>();
    for (const k of doc.keys) {
      if (k.kty === 'RSA' && k.kid) next.set(k.kid, createPublicKey({ key: k as never, format: 'jwk' }));
    }
    this.keys = next;
    this.fetchedAt = Date.now();
  }

  private async key(kid: string): Promise<KeyObject | undefined> {
    if (this.keys.has(kid) && Date.now() - this.fetchedAt < this.ttlMs) return this.keys.get(kid);
    try {
      await this.refresh();
    } catch {
      /* 받기 실패면 캐시 사용 */
    }
    return this.keys.get(kid);
  }

  async verify(token: string, iss = 'seatline-user', aud = 'seatline', now = Date.now()): Promise<Claims | null> {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    try {
      const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
      if (header.alg !== 'RS256') return null;
      const key = await this.key(header.kid);
      if (!key) return null;
      const ok = verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], 'base64url'));
      if (!ok) return null;
      const c = JSON.parse(Buffer.from(parts[1], 'base64url').toString()) as Claims;
      const auds = Array.isArray(c.aud) ? c.aud : [c.aud];
      if (c.iss !== iss || !auds.includes(aud) || typeof c.exp !== 'number' || c.exp * 1000 <= now || !c.sub)
        return null;
      return c;
    } catch {
      return null;
    }
  }
}
