import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsInt,
  IsString,
  Min,
  Max,
  IsUUID,
  IsOptional,
  IsArray,
} from 'class-validator';
import { Type } from 'class-transformer';

export class SetPriorityDto {
  @ApiProperty({
    description: 'Chat activity UUID',
    example: '62352FF5-B6B4-4131-8F15-FCE693CB2F33',
  })
  @IsNotEmpty()
  @IsString()
  readonly activity_id: string;

  @ApiProperty({
    description: 'Priority level (1 = Low, 2 = Medium, 3 = High, 4 = Urgent)',
    example: 2,
    minimum: 1,
    maximum: 4,
  })
  @IsNotEmpty()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(4)
  readonly priority: number;
}

export class MarkMessagesReadDto {
  @ApiProperty({
    description: 'Chat activity UUID whose customer messages should be marked as read',
    example: '62352FF5-B6B4-4131-8F15-FCE693CB2F33',
  })
  @IsNotEmpty({ message: 'chat_activity_id is required' })
  @IsUUID('4', { message: 'chat_activity_id must be a valid UUID' })
  readonly chat_activity_id: string;

  @ApiPropertyOptional({
    description: 'Optional list of specific Chat Id UUIDs to mark as read',
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  readonly message_ids?: string[];
}

