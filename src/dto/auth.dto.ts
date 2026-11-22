import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNotEmpty,
  MinLength,
  IsEmail,
  IsString,
  IsEnum,
  IsOptional,
} from 'class-validator';

export enum UserType {
  AGENT = 'agent',
  ADMIN = 'admin',
}

export class LoginAuthDto {
  @ApiProperty({
    description: 'Username for user authentication',
    example: 'john_doe',
  })
  @IsNotEmpty()
  readonly username: string;

  @ApiProperty({
    description: 'Password for user authentication',
    example: 'password123',
  })
  @IsNotEmpty()
  readonly password: string;
}

export class RefreshAuthDto {
  @ApiProperty({
    description: 'JWT refresh token',
    example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
  })
  @IsNotEmpty()
  @IsString()
  refresh_token: string;
}

export class RegisterAuthDto {
  @ApiProperty({
    description: 'Username for registration',
    example: 'john_doe',
  })
  @IsNotEmpty()
  readonly username: string;

  @ApiProperty({
    description: 'Email address of the user',
    example: 'john.doe@example.com',
  })
  @IsEmail()
  readonly email: string;

  @ApiProperty({
    description: 'Password for registration (min 6 characters)',
    example: 'password123',
    minLength: 6,
  })
  @IsNotEmpty()
  @MinLength(6)
  readonly password: string;

  @ApiProperty({
    description: 'User type for registration',
    enum: UserType,
    enumName: 'UserType',
    example: UserType.AGENT,
  })
  @IsNotEmpty()
  @IsEnum(UserType, {
    message: 'user_type must be either agent or admin',
  })
  readonly user_type: UserType;
}

export class AssignAgentDto {
  @ApiProperty({
    description: 'Chat activity ID',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  @IsNotEmpty()
  @IsString()
  readonly chat_activity_id: string;

  @ApiProperty({
    description: 'Agent ID',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  @IsNotEmpty()
  @IsString()
  readonly agent_id: string;
}

export class UnAssignAgentDto {
  @ApiProperty({
    description: 'Chat activity ID',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  @IsNotEmpty()
  @IsString()
  readonly chat_activity_id: string;
}

export class BotLoginDto {
  @ApiPropertyOptional({
    description: 'Chatbot service username',
    example: 'nec-engagement',
    default: 'nec-engagement',
  })
  @IsOptional()
  @IsString()
  readonly username?: string;

  @ApiPropertyOptional({
    description: 'Chatbot service password',
    example: '6sZzS0ICpguS0yvGlh1JwUCL',
    default: '6sZzS0ICpguS0yvGlh1JwUCL',
  })
  @IsOptional()
  @IsString()
  readonly password?: string;

  @ApiPropertyOptional({
    description: 'Chatbot bearer token to store directly in Redis for 1 day',
    example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
  })
  @IsOptional()
  @IsString()
  readonly token?: string;
}

export class ForgotPasswordDto {
  @ApiProperty({
    description: 'Registered email address of the account',
    example: 'agent.smith@example.com',
  })
  @IsNotEmpty({ message: 'Email address is required' })
  @IsEmail({}, { message: 'Must be a valid email address' })
  readonly email: string;
}

export class VerifyOtpResetPasswordDto {
  @ApiProperty({
    description: 'Registered email address of the account',
    example: 'agent.smith@example.com',
  })
  @IsNotEmpty({ message: 'Email address is required' })
  @IsEmail({}, { message: 'Must be a valid email address' })
  readonly email: string;

  @ApiProperty({
    description: '6-digit OTP code received via email',
    example: '592814',
  })
  @IsNotEmpty({ message: 'OTP verification code is required' })
  @IsString()
  readonly otp: string;
}


