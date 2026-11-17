import {
  Table,
  Column,
  Model,
  DataType,
} from 'sequelize-typescript';

export enum OtpType {
  PASSWORD_RESET = 'PASSWORD_RESET',
}

@Table({
  tableName: 'User_OTP',
  schema: 'dbo',
  timestamps: false,
})
export class UserOtpModel extends Model {
  @Column({
    type: DataType.UUID,
    defaultValue: DataType.UUIDV4,
    allowNull: false,
    primaryKey: true,
    field: 'Id',
  })
  Id: string;

  @Column({
    type: DataType.UUID,
    allowNull: true,
    field: 'User_Id',
  })
  User_Id: string;

  @Column({
    type: DataType.STRING(100),
    allowNull: false,
    field: 'Email',
  })
  Email: string;

  @Column({
    type: DataType.STRING(255),
    allowNull: false,
    field: 'Otp_Hash',
  })
  Otp_Hash: string;

  @Column({
    type: DataType.STRING(30),
    defaultValue: OtpType.PASSWORD_RESET,
    allowNull: false,
    field: 'Type',
  })
  Type: string;

  @Column({
    type: DataType.INTEGER,
    defaultValue: 0,
    allowNull: false,
    field: 'Attempts',
  })
  Attempts: number;

  @Column({
    type: DataType.BOOLEAN,
    defaultValue: false,
    allowNull: false,
    field: 'Is_Used',
  })
  Is_Used: boolean;

  @Column({
    type: DataType.DATE,
    allowNull: false,
    field: 'Expires_At',
  })
  Expires_At: Date;

  @Column({
    type: DataType.DATE,
    defaultValue: DataType.NOW,
    allowNull: false,
    field: 'Created_At',
  })
  Created_At: Date;

  @Column({
    type: DataType.DATE,
    defaultValue: DataType.NOW,
    allowNull: false,
    field: 'Updated_At',
  })
  Updated_At: Date;
}
