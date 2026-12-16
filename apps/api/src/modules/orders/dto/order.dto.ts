import { Transform } from 'class-transformer';
import { IsDateString, IsIn, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { PAYMENT_METHODS } from '../domain/order';
import { BILLING_TYPES } from '../../billing/flowfacture';

const trim = ({ value }) => (typeof value === 'string' ? value.trim() : value);

export class CreateOrderDto {
  @IsString() @IsNotEmpty() @MaxLength(100) productId: string;
  @IsOptional() @IsInt() @Min(1) @Max(99) quantity?: number;
  @IsIn(['pickup', 'shipping']) deliveryMethod: 'pickup' | 'shipping';
  @IsOptional() @IsDateString() @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/) pickupAt?: string;
  @IsOptional() @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(500) deliveryAddress?: string;
  @IsOptional() @IsNumber() @Min(-90) @Max(90) deliveryLatitude?: number;
  @IsOptional() @IsNumber() @Min(-180) @Max(180) deliveryLongitude?: number;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(500) note?: string;
}

export class OrderActionDto {
  @IsOptional() @IsIn(PAYMENT_METHODS) paymentMethod?: typeof PAYMENT_METHODS[number];
  @IsOptional() @IsString() @MaxLength(500) paymentProof?: string;
  @IsOptional() @IsIn(BILLING_TYPES) billingType?: typeof BILLING_TYPES[number];
  @IsOptional() @Transform(trim) @IsString() @MaxLength(11) billingDocument?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) billingName?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(500) note?: string;
}
