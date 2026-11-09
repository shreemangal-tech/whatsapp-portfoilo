import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  ValidateIf,
} from 'class-validator';

import {
  grantableClinicPermissionValues,
  type GrantableClinicPermission,
  type ReplaceStaffPermissions,
  type ResetStaffPassword,
} from '@clinic/contracts';

export class CreateTeamMemberDto {
  @ValidateIf((input: CreateTeamMemberDto) => input.role !== 'DOCTOR')
  @IsEmail()
  email?: string;

  @ValidateIf((input: CreateTeamMemberDto) => input.role !== 'DOCTOR')
  @IsString()
  @Length(1, 120)
  name?: string;

  @ValidateIf((input: CreateTeamMemberDto) => input.role === 'DOCTOR')
  @IsUUID()
  doctorId?: string;

  @ValidateIf((input: CreateTeamMemberDto) => input.role === 'DOCTOR')
  @IsString()
  @Length(3, 254)
  @Matches(/^[a-z0-9][a-z0-9._-]*@[a-z0-9][a-z0-9-]*$/i)
  loginId?: string;

  @ValidateIf(
    (input: CreateTeamMemberDto) =>
      input.role === 'DOCTOR' || input.initialPassword !== undefined,
  )
  @IsString()
  @Length(12, 200)
  initialPassword?: string;

  @IsIn(['ADMIN', 'RECEPTIONIST', 'DOCTOR'])
  role!: 'ADMIN' | 'RECEPTIONIST' | 'DOCTOR';
}

export class UpdateTeamMemberDto {
  @IsOptional()
  @IsIn(['ADMIN', 'RECEPTIONIST'])
  role?: 'ADMIN' | 'RECEPTIONIST';

  @IsOptional()
  @IsIn(['ACTIVE', 'DISABLED'])
  status?: 'ACTIVE' | 'DISABLED';
}

export class ResetStaffPasswordDto implements ResetStaffPassword {
  @IsString()
  @Length(12, 128)
  temporaryPassword!: string;
}

export class ReplaceStaffPermissionsDto implements ReplaceStaffPermissions {
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(grantableClinicPermissionValues.length)
  @IsIn([...grantableClinicPermissionValues], { each: true })
  permissions!: GrantableClinicPermission[];
}
