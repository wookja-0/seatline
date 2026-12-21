import { DynamicModule, Module } from '@nestjs/common';
import { AuthController } from './auth/auth.controller';
import { AuthGuard } from './auth/auth.guard';
import { JwtService } from './auth/jwt.service';
import { CONFIG, Config } from './config';
import { HealthController } from './health/health.controller';
import { PrismaService } from './prisma.service';
import { UsersController } from './users/users.controller';
import { UsersService } from './users/users.service';

@Module({})
export class AppModule {
  static forConfig(config: Config): DynamicModule {
    return {
      module: AppModule,
      controllers: [UsersController, AuthController, HealthController],
      providers: [{ provide: CONFIG, useValue: config }, PrismaService, JwtService, UsersService, AuthGuard],
      exports: [UsersService, PrismaService],
    };
  }
}
