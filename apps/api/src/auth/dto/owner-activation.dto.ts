import { IsEmail, IsString, Length, MaxLength } from 'class-validator';

import type {
  OwnerActivationConfirm,
  OwnerActivationRequest,
} from '@clinic/contracts';

export class OwnerActivationRequestDto implements OwnerActivationRequest {
  @IsEmail()
  @MaxLength(254)
  email!: string;
}

export class OwnerActivationConfirmDto implements OwnerActivationConfirm {
  @IsString()
  @Length(32, 512)
  token!: string;

  @IsString()
  @Length(12, 128)
  password!: string;
}
