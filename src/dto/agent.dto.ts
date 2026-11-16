import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';

export class AgentProfileQueryDto {
  @ApiPropertyOptional({
    description: 'Page number for pagination (minimum 1)',
    default: 1,
    example: 1,
  })
  @IsOptional()
  page?: number | string = 1;

  @ApiPropertyOptional({
    description: 'Number of items per page (minimum 1, maximum 100)',
    default: 15,
    example: 15,
  })
  @IsOptional()
  limit?: number | string = 15;

  @ApiPropertyOptional({
    description: 'Search keyword matching agent name, email, phone number, or user ID',
    example: 'agent',
  })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({
    description: 'Filter agents by workload status: "all", "active" (has ongoing chats), "idle" (no active chats)',
    example: 'all',
  })
  @IsOptional()
  @IsString()
  status?: string;
}

export class CreateAgentDto {
  @ApiProperty({
    description: 'Full name of the agent',
    example: 'Agent Smith',
  })
  @IsNotEmpty()
  @IsString()
  readonly name: string;

  @ApiProperty({
    description: 'Email address of the agent',
    example: 'agent.smith@example.com',
  })
  @IsNotEmpty()
  @IsEmail()
  readonly email: string;

  @ApiProperty({
    description: 'Password of the agent (minimum 6 characters)',
    example: 'Agent@123456',
    minLength: 6,
  })
  @IsNotEmpty()
  @IsString()
  @MinLength(6)
  readonly password: string;

  @ApiPropertyOptional({
    description: 'Phone number of the agent',
    example: '+8801700000000',
  })
  @IsOptional()
  @IsString()
  readonly phone_number?: string;

  @ApiPropertyOptional({
    description: 'WhatsApp number/ID of the agent',
    example: 8801700000000,
  })
  @IsOptional()
  @IsNumber()
  readonly whatsapp_id?: number;

  @ApiPropertyOptional({
    description: 'Unique agent workforce identifier (e.g. AGENT01)',
    example: 'AGENT01',
  })
  @IsOptional()
  @IsString()
  readonly user_id?: string;
}

export class UpdateAgentDto {
  @ApiPropertyOptional({
    description: 'Full name of the agent',
    example: 'Agent Smith Updated',
  })
  @IsOptional()
  @IsString()
  readonly name?: string;

  @ApiPropertyOptional({
    description: 'Email address of the agent',
    example: 'agent.updated@example.com',
  })
  @IsOptional()
  @IsEmail()
  readonly email?: string;

  // @ApiPropertyOptional({
  //   description: 'Password of the agent (minimum 6 characters)',
  //   example: 'NewAgent@123',
  //   minLength: 6,
  // })
  // @IsOptional()
  // @IsString()
  // @MinLength(6)
  // readonly password?: string;

  // @ApiPropertyOptional({
  //   description: 'Phone number of the agent',
  //   example: '+8801700000001',
  // })
  // @IsOptional()
  // @IsString()
  // readonly phone_number?: string;

  // @ApiPropertyOptional({
  //   description: 'WhatsApp number/ID of the agent',
  //   example: 8801700000001,
  // })
  // @IsOptional()
  // @IsNumber()
  // readonly whatsapp_id?: number;

  // @ApiPropertyOptional({
  //   description: 'Unique agent workforce identifier (e.g. AGENT01)',
  //   example: 'AGENT01',
  // })
  // @IsOptional()
  // @IsString()
  // readonly user_id?: string;
}

export class MakerCheckerActionDto {
  @ApiPropertyOptional({
    description: 'Optional remarks or rejection reason from maker or checker',
    example: 'Approved after verification',
  })
  @IsOptional()
  @IsString()
  readonly remarks?: string;
}

export class PendingMakerCheckerQueryDto {
  @ApiPropertyOptional({
    description: 'Page number for pagination (minimum 1)',
    default: 1,
    example: 1,
  })
  @IsOptional()
  page?: number | string = 1;

  @ApiPropertyOptional({
    description: 'Number of items per page (minimum 1, maximum 100)',
    default: 15,
    example: 15,
  })
  @IsOptional()
  limit?: number | string = 15;

  @ApiPropertyOptional({
    description: 'Filter pending requests by action type: "CREATE", "UPDATE", "DELETE", or "all"',
    example: 'all',
  })
  @IsOptional()
  @IsString()
  action?: string;
}

