import { IsObject, IsUUID, Matches } from 'class-validator';

// The global whitelist rejects any supplied properties for this empty body.
// eslint-disable-next-line @typescript-eslint/no-extraneous-class
export class PortalEmptyDto {}

export class PortalVerifyCodeDto {
  @IsUUID()
  challengeId!: string;

  @Matches(/^\d{6}$/)
  code!: string;
}

export class PortalReschedulePrepareDto {
  @IsObject()
  target!: object;
}
