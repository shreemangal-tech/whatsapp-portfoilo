import { Type } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsString,
  Length,
  Matches,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

export class BootstrapPlatformOwnerDto {
  @IsEmail()
  email!: string;

  @IsString()
  @Length(1, 120)
  name!: string;

  @IsString()
  @Length(12, 128)
  password!: string;
}

class ProvisionClinicDetailsDto {
  @IsString()
  @Length(1, 160)
  name!: string;

  @ValidateIf((_details: unknown, slug: unknown) => slug !== undefined)
  @IsString()
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  slug?: string;

  @IsString()
  @Length(1, 100)
  timezone!: string;

  @Matches(/^[A-Z]{3}$/)
  currency!: string;
}

class ProvisionClinicOwnerDto {
  @IsEmail()
  email!: string;

  @IsString()
  @Length(1, 120)
  name!: string;
}

export class ProvisionClinicDto {
  @ValidateNested()
  @Type(() => ProvisionClinicDetailsDto)
  clinic!: ProvisionClinicDetailsDto;

  @ValidateNested()
  @Type(() => ProvisionClinicOwnerDto)
  owner!: ProvisionClinicOwnerDto;
}

export class UpdatePlatformClinicStatusDto {
  @IsIn(['ACTIVE', 'SUSPENDED', 'INACTIVE'])
  status!: 'ACTIVE' | 'SUSPENDED' | 'INACTIVE';
}

export class UpdateOwnerInvitationEmailDto {
  @IsEmail()
  email!: string;
}

export class CompleteEmbeddedSignupDto {
  @IsString()
  @Length(8, 4096)
  code!: string;

  @IsString()
  @Length(32, 512)
  state!: string;

  @IsString()
  @Matches(/^\d{1,32}$/)
  wabaId!: string;

  @IsString()
  @Matches(/^\d{1,32}$/)
  phoneNumberId!: string;
}
