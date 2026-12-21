import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AppError } from '../common/errors';
import { uuidv7 } from '../common/uuid';
import { PrismaService } from '../prisma.service';
import { dummyHash, hashPassword, verifyPassword } from './password';

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: string;
}

const pub = (u: PublicUser): PublicUser => ({ id: u.id, email: u.email, name: u.name, role: u.role });

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async create(email: string, password: string, name: string, role: 'user' | 'admin' = 'user'): Promise<PublicUser> {
    const passwordHash = await hashPassword(password);
    try {
      const u = await this.prisma.user.create({
        data: { id: uuidv7(), email: email.trim(), passwordHash, name: name.trim(), role },
      });
      return pub(u);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new AppError(409, 'EMAIL_TAKEN', '이미 가입된 이메일이에요.');
      }
      throw e;
    }
  }

  // 틀린 비밀번호와 없는 이메일은 같은 오류(INVALID_CREDENTIALS)
  async authenticate(email: string, password: string): Promise<PublicUser> {
    const u = await this.prisma.user.findUnique({ where: { email: email.trim() } });
    const ok = u
      ? await verifyPassword(u.passwordHash, password)
      : await verifyPassword(await dummyHash(), password + 'x');
    if (!u || !ok) throw new AppError(401, 'INVALID_CREDENTIALS', '이메일 또는 비밀번호가 맞지 않아요.');
    return pub(u);
  }

  async findById(id: string): Promise<PublicUser | null> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const u = await this.prisma.user.findUnique({ where: { id } });
    return u ? pub(u) : null;
  }

  // seed: 있으면 비밀번호·이름·역할을 맞춘다(멱등)
  async upsert(email: string, password: string, name: string, role: 'user' | 'admin'): Promise<PublicUser> {
    const passwordHash = await hashPassword(password);
    const u = await this.prisma.user.upsert({
      where: { email },
      create: { id: uuidv7(), email, passwordHash, name, role },
      update: { passwordHash, name, role },
    });
    return pub(u);
  }
}
