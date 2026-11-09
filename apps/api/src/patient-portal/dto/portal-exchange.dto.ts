import { Matches } from 'class-validator';

export class PortalExchangeDto {
  @Matches(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/)
  portalToken!: string;
}
