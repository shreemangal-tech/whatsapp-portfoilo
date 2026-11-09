import { IsString, Length } from 'class-validator';

export class UpdateWhatsappAccessTokenDto {
  @IsString()
  @Length(16, 4096)
  accessToken!: string;
}
