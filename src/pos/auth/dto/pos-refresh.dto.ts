import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class PosRefreshDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  refreshToken: string;
}
