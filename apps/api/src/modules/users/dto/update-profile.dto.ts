import { Transform } from 'class-transformer';
import { IsEmail, IsString, IsNotEmpty, MaxLength, IsOptional, IsUrl, IsNumber, Min, Max, Matches } from 'class-validator';

export class UpdateProfileDto {
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;

  @Transform(({ value }) => typeof value === 'string' ? value.trim().toLowerCase() : value)
  @IsEmail()
  @MaxLength(255)
  email: string;

  @Transform(({ value }) => typeof value === 'string' ? value.trim() || null : value)
  @IsOptional()
  @IsUrl({ protocols: ['https', 'http'], require_protocol: true, require_tld: false },
    { message: 'La foto debe tener una URL HTTP o HTTPS valida' })
  @MaxLength(500)
  avatar?: string | null;

  @Transform(({ value }) => typeof value === 'string' ? value.trim() || null : value)
  @IsOptional()
  @IsUrl({ protocols: ['https', 'http'], require_protocol: true, require_tld: false },
    { message: 'La foto de portada debe tener una URL HTTP o HTTPS valida' })
  @MaxLength(500)
  coverImage?: string | null;

  @Transform(({ value }) => typeof value === 'string' ? value.trim() || null : value)
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  bio?: string | null;

  @Transform(({ value }) => typeof value === 'string' ? value.trim() || null : value)
  @IsOptional()
  @IsString()
  @MaxLength(500)
  businessAddress?: string | null;

  @IsOptional()
  @IsNumber()
  @Min(-90)
  @Max(90)
  businessLatitude?: number | null;

  @IsOptional()
  @IsNumber()
  @Min(-180)
  @Max(180)
  businessLongitude?: number | null;

  @Transform(({ value }) => typeof value === 'string' ? value.trim() || null : value)
  @IsOptional()
  @IsString()
  @MaxLength(500)
  businessHours?: string | null;

  @Transform(({ value }) => typeof value === 'string' ? value.trim() || null : value)
  @IsOptional()
  @IsString()
  @Matches(/^\+?[0-9][0-9 -]{5,18}$/, { message: 'Escribe un teléfono válido, por ejemplo 987 654 321 o +51 987654321' })
  businessPhone?: string | null;

  @Transform(({ value }) => typeof value === 'string' ? value.trim() || null : value)
  @IsOptional()
  @IsString()
  @Matches(/^(10|15|16|17|20)\d{9}$/, { message: 'El RUC debe tener 11 dígitos y empezar con 10, 15, 16, 17 o 20' })
  businessRuc?: string | null;
}
