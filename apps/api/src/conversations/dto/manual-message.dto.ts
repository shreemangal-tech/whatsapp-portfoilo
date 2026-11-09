import { IsNotEmpty, IsString, Matches, MaxLength } from 'class-validator';

export class ManualMessageDto {
  @IsString()
  @IsNotEmpty()
  @Matches(/\S/u)
  @MaxLength(4096)
  text!: string;
}
