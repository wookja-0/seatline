import { Inject, Injectable } from '@nestjs/common';
import { CONFIG, Config } from '../config';

export class UserNotFound extends Error {}

/** user 내부 API(/internal/users/{id})로 수신자 조회. 5분 캐시, LRU 1,000건 */
@Injectable()
export class UserClient {
  private cache = new Map<string, { at: number; v: { email: string; name: string } }>();

  constructor(@Inject(CONFIG) private readonly config: Config) {}

  async get(userId: string): Promise<{ email: string; name: string }> {
    const hit = this.cache.get(userId);
    if (hit && Date.now() - hit.at < 5 * 60_000) {
      this.cache.delete(userId);
      this.cache.set(userId, hit); // LRU: 최근 사용을 뒤로
      return hit.v;
    }
    const r = await fetch(`${this.config.userServiceUrl}/internal/users/${encodeURIComponent(userId)}`, {
      signal: AbortSignal.timeout(3000),
    });
    if (r.status === 404) throw new UserNotFound(userId);
    if (!r.ok) throw new Error(`user ${r.status}`);
    const v = (await r.json()) as { email: string; name: string };
    this.cache.set(userId, { at: Date.now(), v });
    if (this.cache.size > 1000) this.cache.delete(this.cache.keys().next().value!);
    return v;
  }
}
