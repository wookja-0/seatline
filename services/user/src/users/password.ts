import * as argon2 from 'argon2';

// argon2id, memory 19MiB, iterations 2, parallelism 1 (docs/security.md)
export const ARGON2_OPTIONS = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export function hashPassword(plain: string): Promise<string> {
  return argon2.hash(plain, ARGON2_OPTIONS);
}

export async function verifyPassword(hash: string, plain: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, plain);
  } catch {
    return false;
  }
}

// 없는 이메일도 같은 시간만큼 걸리게 하는 더미 해시(계정 존재 여부를 응답 시간으로 드러내지 않는다)
let dummy: Promise<string> | undefined;
export function dummyHash(): Promise<string> {
  dummy ??= hashPassword('seatline-dummy-password');
  return dummy;
}
