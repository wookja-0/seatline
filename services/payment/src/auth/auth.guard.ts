import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { AppError } from '../common/errors';
import { Claims, JwksVerifier } from './jwks';

export const VERIFIER = Symbol('VERIFIER');
export type AuthedRequest = FastifyRequest & { user: Claims };

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(@Inject(VERIFIER) private readonly verifier: JwksVerifier) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const h = req.headers.authorization ?? '';
    const claims = h.startsWith('Bearer ') ? await this.verifier.verify(h.slice(7)) : null;
    if (!claims) throw new AppError(401, 'UNAUTHENTICATED', '로그인이 필요해요.');
    req.user = claims;
    return true;
  }
}
