import { IsString, Length } from 'class-validator';

import type { ChangePassword } from '@clinic/contracts';

export class ChangePasswordDto implements ChangePassword {
  @IsString()
  @Length(12, 128)
  password!: string;
}
