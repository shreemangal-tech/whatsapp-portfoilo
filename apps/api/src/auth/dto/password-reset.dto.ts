import { IsEmail, IsString, Length, MaxLength } from 'class-validator';

import type { ForgotPassword, ResetPassword } from '@clinic/contracts';

export class ForgotPasswordDto implements ForgotPassword {
  @IsEmail()
  @MaxLength(254)
  email!: string;
}

export class ResetPasswordDto implements ResetPassword {
  @IsString()
  @Length(32, 512)
  token!: string;

  @IsString()
  @Length(12, 128)
  password!: string;
}
