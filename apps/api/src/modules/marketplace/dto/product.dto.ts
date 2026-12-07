import { Transform } from 'class-transformer';
import { ArrayNotEmpty, ArrayUnique, IsArray, IsString, IsNotEmpty, MaxLength, IsNumber, Min, IsOptional, IsUrl, IsIn, ValidateIf, IsInt, Max } from 'class-validator';
import { LIMA_DISTRICTS } from '../districts';

export type DeliveryOption = 'pickup' | 'shipping';

export class CreateProductDto {
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @IsNotEmpty() @MaxLength(200) name: string;
  @IsString() @MaxLength(10000) description: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) price: number;
  @IsString() @IsNotEmpty() @MaxLength(100) category: string;
  @IsString() @IsIn(LIMA_DISTRICTS) district: string;
  @IsOptional() @IsUrl({ protocols: ['http', 'https'], require_protocol: true, require_tld: false }) @MaxLength(500) image?: string;
  @IsOptional() @IsString() @MaxLength(20) contactPhone?: string;
  @IsArray() @ArrayNotEmpty() @ArrayUnique() @IsIn(['pickup', 'shipping'], { each: true }) deliveryOptions: DeliveryOption[];
  @IsOptional() @IsInt() @Min(0) @Max(10080) preparationTimeMinutes?: number;
}

export class UpdateProductDto {
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @IsNotEmpty() @MaxLength(200) name?: string;
  @IsOptional() @IsString() @MaxLength(10000) description?: string;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) price?: number;
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(100) category?: string;
  @IsOptional() @IsString() @IsIn(LIMA_DISTRICTS) district?: string;
  @IsOptional() @IsUrl({ protocols: ['http', 'https'], require_protocol: true, require_tld: false }) @MaxLength(500) image?: string | null;
  @IsOptional() @IsString() @MaxLength(20) contactPhone?: string;
  @ValidateIf((_object, value) => value !== undefined)
  @IsArray() @ArrayNotEmpty() @ArrayUnique() @IsIn(['pickup', 'shipping'], { each: true }) deliveryOptions?: DeliveryOption[];
  @IsOptional() @IsInt() @Min(0) @Max(10080) preparationTimeMinutes?: number;
}

export class ProductStatusDto {
  @IsIn(['Disponible', 'Reservado']) status: 'Disponible' | 'Reservado';
}

export class CreateProductReviewDto {
  @IsNumber() @IsIn([0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5]) rating: number;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @MaxLength(2000) comment?: string;
}

export class UpdateProductReviewDto extends CreateProductReviewDto {}
