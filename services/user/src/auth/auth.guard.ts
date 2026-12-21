import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { AppError } from '../common/errors';
import { AccessClaims, JwtService } from './jwt.service';

export type AuthedRequest = FastifyRequest & { user: AccessClaims };

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly jwt: JwtService) {}

  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const h = req.headers.authorization ?? '';
    const token = h.startsWith('Bearer ') ? h.slice(7) : '';
    const claims = token ? this.jwt.verify(token) : null;
    if (!claims) throw new AppError(401, 'UNAUTHENTICATED', '로그인이 필요해요.');
    req.user = claims;
    return true;
  }
}
