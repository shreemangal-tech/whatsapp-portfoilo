import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length, MaxLength } from 'class-validator';

import type { LoginInput } from '@clinic/contracts';

export class LoginDto implements LoginInput {
  @ApiProperty({
    example: 'owner@example.com or reception@clinic',
    maxLength: 254,
  })
  @IsString()
  @Length(3, 254)
  @MaxLength(254)
  identifier!: string;

  @ApiProperty({ format: 'password', minLength: 8, maxLength: 128 })
  @IsString()
  @Length(8, 128)
  password!: string;
}
