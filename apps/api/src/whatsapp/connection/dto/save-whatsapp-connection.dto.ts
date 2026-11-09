import { IsOptional, IsString, Length, Matches } from 'class-validator';

export class SaveWhatsappConnectionDto {
  @IsString()
  @Length(16, 4096)
  accessToken!: string;

  @IsString()
  @Length(16, 4096)
  verifyToken!: string;

  @IsString()
  @Matches(/^\d{1,32}$/)
  wabaId!: string;

  @IsString()
  @Matches(/^\d{1,32}$/)
  phoneNumberId!: string;

  @IsString()
  @Length(7, 30)
  displayPhoneNumber!: string;

  @IsOptional()
  @IsString()
  @Length(1, 120)
  businessAccountName?: string | null;
}
