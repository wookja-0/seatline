import { Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Req, UseGuards } from '@nestjs/common';
import { AuthGuard, AuthedRequest } from '../auth/auth.guard';
import { AppError } from '../common/errors';
import { SignupDto } from './dto';
import { UsersService } from './users.service';

@Controller()
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Post('/api/users')
  @HttpCode(201)
  signup(@Body() dto: SignupDto) {
    return this.users.create(dto.email, dto.password, dto.name);
  }

  @Get('/api/users/me')
  @UseGuards(AuthGuard)
  async me(@Req() req: AuthedRequest) {
    const u = await this.users.findById(req.user.sub);
    if (!u) throw new AppError(401, 'UNAUTHENTICATED', '로그인이 필요해요.');
    return u;
  }

  // 내부 전용: notification 이 수신자 조회(Istio AuthorizationPolicy 로 호출자 제한)
  @Get('/internal/users/:id')
  async internal(@Param('id') id: string) {
    const u = await this.users.findById(id);
    if (!u) throw new NotFoundException();
    return { id: u.id, email: u.email, name: u.name };
  }
}
