import { Transform } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional, PickType } from '@nestjs/swagger';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto.js';
import { EntityStatus } from '../../common/enums/entity-status.enum.js';
import { CreateStudentDto } from '../../students/dto/student-input.dto.js';
import { CreateProfileAccountDto } from '../../users/dto/user-input.dto.js';

const parentPasswordMinLength = 5;

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const normalizeEmail = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

class ParentProfileOptionsDto {
  @ApiPropertyOptional({
    type: String,
    minLength: parentPasswordMinLength,
    maxLength: 128,
    writeOnly: true,
    description:
      'Owner only. Creates a portal account using the contact email or resets the linked account password.',
  })
  @ValidateIf(
    (_dto: ParentProfileOptionsDto, value: unknown) => value !== undefined,
  )
  @IsString()
  @MinLength(parentPasswordMinLength)
  @MaxLength(128)
  portalPassword?: string;

  @ApiPropertyOptional({
    type: 'array',
    items: { type: 'string', format: 'uuid' },
    description:
      'Complete selection of linked students. Omit to preserve existing links on update.',
  })
  @ValidateIf(
    (_dto: ParentProfileOptionsDto, value: unknown) => value !== undefined,
  )
  @Transform(({ value }: { value: unknown }) =>
    Array.isArray(value)
      ? value.map((id: unknown) =>
          typeof id === 'string' ? id.toLowerCase() : id,
        )
      : value,
  )
  @IsArray()
  @ArrayUnique()
  @IsUUID('4', { each: true })
  studentIds?: string[];
}

export class CreateParentAccountDto extends PickType(CreateProfileAccountDto, [
  'email',
]) {
  @ApiProperty({
    minLength: parentPasswordMinLength,
    maxLength: 128,
    writeOnly: true,
  })
  @IsString()
  @MinLength(parentPasswordMinLength)
  @MaxLength(128)
  password: string;
}

export class CreateParentDto extends ParentProfileOptionsDto {
  @ApiProperty({ minLength: 2, maxLength: 150 })
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  name: string;

  @ApiProperty({ maxLength: 20 })
  @Transform(trim)
  @IsString()
  @MinLength(6)
  @MaxLength(20)
  phoneNumber: string;

  @ApiProperty({ format: 'email', maxLength: 150 })
  @Transform(normalizeEmail)
  @IsEmail()
  @MaxLength(150)
  contactEmail: string;

  @ApiPropertyOptional({ enum: EntityStatus, default: EntityStatus.Active })
  @IsOptional()
  @IsEnum(EntityStatus)
  status?: EntityStatus;
}

export class UpdateParentDto extends ParentProfileOptionsDto {
  @ApiPropertyOptional({ minLength: 2, maxLength: 150 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  name?: string;

  @ApiPropertyOptional({ maxLength: 20 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(6)
  @MaxLength(20)
  phoneNumber?: string;

  @ApiPropertyOptional({ format: 'email', maxLength: 150 })
  @IsOptional()
  @Transform(normalizeEmail)
  @IsEmail()
  @MaxLength(150)
  contactEmail?: string;

  @ApiPropertyOptional({ enum: EntityStatus })
  @IsOptional()
  @IsEnum(EntityStatus)
  status?: EntityStatus;
}

export class UpdateMyParentProfileDto extends PickType(CreateParentDto, [
  'name',
  'phoneNumber',
  'contactEmail',
]) {}

export class UpdateMyChildDto extends PickType(CreateStudentDto, [
  'name',
  'gender',
  'educationLevel',
  'school',
  'phoneNumber',
  'address',
]) {}

export class ParentsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: EntityStatus })
  @IsOptional()
  @IsEnum(EntityStatus)
  status?: EntityStatus;
}

export class LinkedParentStudentsQueryDto extends PickType(PaginationQueryDto, [
  'page',
  'limit',
]) {}
