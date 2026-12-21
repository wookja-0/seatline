import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { toKst } from '../common/time';
import { LoginDto } from '../users/dto';
import { UsersService } from '../users/users.service';
import { JwtService } from './jwt.service';

@Controller('/api/auth')
export class AuthController {
  constructor(
    private readonly users: UsersService,
    private readonly jwt: JwtService,
  ) {}

  @Post('/login')
  @HttpCode(200)
  async login(@Body() dto: LoginDto) {
    const user = await this.users.authenticate(dto.email, dto.password);
    const { token, claims } = this.jwt.issue(user);
    return { accessToken: token, expiresAt: toKst(new Date(claims.exp * 1000)), user };
  }

  @Get('/.well-known/jwks.json')
  jwks() {
    return this.jwt.jwks();
  }
}
