import { Transform } from 'class-transformer';
import { IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { PAYMENT_METHODS } from '../domain/order';

const trim = ({ value }) => (typeof value === 'string' ? value.trim() : value);

export class CreateOrderDto {
  @IsString() @IsNotEmpty() @MaxLength(100) productId: string;
  @IsOptional() @IsInt() @Min(1) @Max(99) quantity?: number;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(500) note?: string;
}

export class OrderActionDto {
  @IsOptional() @IsIn(PAYMENT_METHODS) paymentMethod?: typeof PAYMENT_METHODS[number];
  @IsOptional() @IsString() @MaxLength(500) paymentProof?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(500) note?: string;
}
