import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SignupDto } from '../../src/users/dto';

async function fields(body: Record<string, unknown>): Promise<string[]> {
  const errs = await validate(plainToInstance(SignupDto, body));
  return errs.map((e) => e.property).sort();
}

describe('가입 검증', () => {
  const ok = { email: 'a@example.com', password: '12345678', name: '지우' };
  it.each([
    ['정상', ok, []],
    ['이메일 형식', { ...ok, email: 'not-an-email' }, ['email']],
    ['비밀번호 7자', { ...ok, password: '1234567' }, ['password']],
    ['비밀번호 8자', { ...ok, password: '12345678' }, []],
    ['비밀번호 72자', { ...ok, password: 'a'.repeat(72) }, []],
    ['비밀번호 73자', { ...ok, password: 'a'.repeat(73) }, ['password']],
    ['이름 0자', { ...ok, name: '' }, ['name']],
    ['이름 1자', { ...ok, name: '김' }, []],
    ['이름 20자', { ...ok, name: '가'.repeat(20) }, []],
    ['이름 21자', { ...ok, name: '가'.repeat(21) }, ['name']],
    ['필드 없음', {}, ['email', 'name', 'password']],
  ])('[AU2] %s', async (_n, body, want) => {
    expect(await fields(body)).toEqual(want);
  });
});
