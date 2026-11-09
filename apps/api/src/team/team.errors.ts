import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';

export const teamMemberNotFound = () =>
  new NotFoundException({
    code: 'TEAM_MEMBER_NOT_FOUND',
    message: 'Team member not found.',
  });
export const teamMemberConflict = () =>
  new ConflictException({
    code: 'TEAM_MEMBER_CONFLICT',
    message: 'That user is already a clinic team member.',
  });
export const initialPasswordRequired = () =>
  new BadRequestException({
    code: 'TEAM_INITIAL_PASSWORD_REQUIRED',
    message: 'An initial password is required for a new user.',
  });
export const legacyAdminRoleRetired = () =>
  new BadRequestException({
    code: 'CLINIC_ADMIN_ROLE_RETIRED',
    message:
      'The Manager/Admin role has been retired. Use Receptionist and assign the needed permissions instead.',
  });
export const ownerMembershipProtected = () =>
  new ConflictException({
    code: 'TEAM_OWNER_PROTECTED',
    message: 'Owner memberships cannot be changed from team settings.',
  });
export const staffPasswordResetNotAllowed = () =>
  new ConflictException({
    code: 'STAFF_PASSWORD_RESET_NOT_ALLOWED',
    message:
      'This account has protected or cross-clinic access and cannot be reset here.',
  });
export const doctorProfileNotFound = () =>
  new NotFoundException({
    code: 'DOCTOR_PROFILE_NOT_FOUND',
    message: 'Doctor profile not found.',
  });
export const doctorProfileLinkConflict = () =>
  new ConflictException({
    code: 'DOCTOR_PROFILE_LINK_CONFLICT',
    message: 'That doctor profile already has a login.',
  });
export const doctorProfileInactive = () =>
  new ConflictException({
    code: 'DOCTOR_PROFILE_INACTIVE',
    message: 'Reactivate the doctor profile before creating its login.',
  });
export const doctorRoleChangeNotAllowed = () =>
  new ConflictException({
    code: 'DOCTOR_ROLE_CHANGE_NOT_ALLOWED',
    message: 'A linked Doctor account cannot be converted to another role.',
  });
export const staffLoginIdConflict = () =>
  new ConflictException({
    code: 'STAFF_LOGIN_ID_CONFLICT',
    message: 'That login ID is already in use.',
  });
