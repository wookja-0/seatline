import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { IsIn, IsInt, IsString, IsUUID, Min } from 'class-validator';
import { AuthGuard, AuthedRequest } from '../auth/auth.guard';
import { PaymentsService } from './payments.service';

class StartDto {
  @IsUUID()
  reservationId: string;
  @IsIn(['card', 'easy', 'bank'])
  method: string;
}
class ConfirmDto {
  @IsUUID()
  paymentId: string;
  @IsString()
  pgToken: string;
  @IsInt()
  @Min(0)
  amount: number;
}
class FailDto {
  @IsString()
  code: string;
}

@Controller('/api/payments')
@UseGuards(AuthGuard)
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post()
  @HttpCode(201)
  start(@Req() req: AuthedRequest, @Body() dto: StartDto) {
    return this.payments.start(req.user.sub, dto.reservationId, dto.method);
  }

  @Post('/confirm')
  @HttpCode(200)
  confirm(@Req() req: AuthedRequest, @Body() dto: ConfirmDto) {
    return this.payments.confirm(req.user.sub, dto.paymentId, dto.pgToken, dto.amount);
  }

  @Post('/:id/fail')
  @HttpCode(200)
  fail(@Req() req: AuthedRequest, @Param('id') id: string, @Body() dto: FailDto) {
    return this.payments.fail(req.user.sub, id, dto.code);
  }

  @Get('/:id')
  get(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.payments.get(req.user.sub, id);
  }

  @Get()
  list(@Req() req: AuthedRequest, @Query('reservationId') reservationId?: string) {
    return this.payments.list(req.user.sub, reservationId);
  }
}
