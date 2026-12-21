import { IsEmail, IsString, Length, MaxLength } from 'class-validator';

export class SignupDto {
  @IsEmail({}, { message: '이메일 형식이 아니에요.' })
  @MaxLength(254, { message: '이메일이 너무 길어요.' })
  email: string;

  @IsString({ message: '비밀번호를 입력해 주세요.' })
  @Length(8, 72, { message: '비밀번호는 8–72자로 입력해 주세요.' })
  password: string;

  @IsString({ message: '이름을 입력해 주세요.' })
  @Length(1, 20, { message: '이름은 1–20자로 입력해 주세요.' })
  name: string;
}

export class LoginDto {
  @IsString({ message: '이메일을 입력해 주세요.' })
  @MaxLength(254)
  email: string;

  @IsString({ message: '비밀번호를 입력해 주세요.' })
  @MaxLength(200)
  password: string;
}
