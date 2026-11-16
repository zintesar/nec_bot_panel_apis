import {
  Table,
  Column,
  Model,
  DataType,
} from 'sequelize-typescript';

export enum MakerCheckerAction {
  CREATE = 'CREATE',
  UPDATE = 'UPDATE',
  DELETE = 'DELETE',
}

export enum MakerCheckerStatus {
  PENDING = 'PENDING',
  APPROVED = 'APPROVED',
  REJECTED = 'REJECTED',
}

@Table({
  tableName: 'User_Temp',
  schema: 'dbo',
  timestamps: false,
})
export class UserTempModel extends Model {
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
    field: 'Target_User_Id',
  })
  Target_User_Id: string;

  @Column({
    type: DataType.STRING(10),
    allowNull: false,
    field: 'Action_Type', // 'CREATE', 'UPDATE', 'DELETE'
  })
  Action_Type: string;

  @Column({
    type: DataType.STRING(10),
    defaultValue: 'PENDING',
    allowNull: false,
    field: 'Status', // 'PENDING', 'APPROVED', 'REJECTED'
  })
  Status: string;

  @Column({
    type: DataType.STRING(30),
    allowNull: true,
    field: 'Name',
  })
  Name: string;

  @Column({
    type: DataType.STRING(50),
    allowNull: true,
    field: 'Email',
  })
  Email: string;

  @Column({
    type: DataType.STRING(255),
    allowNull: true,
    field: 'Password',
  })
  Password: string;

  @Column({
    type: DataType.STRING(10),
    defaultValue: 'agent',
    allowNull: true,
    field: 'User_Type',
  })
  User_Type: string;

  @Column({
    type: DataType.STRING(20),
    allowNull: true,
    field: 'Phone_Number',
  })
  Phone_Number: string;

  @Column({
    type: DataType.BIGINT,
    allowNull: true,
    field: 'WhatsApp_Id',
  })
  WhatsApp_Id: number;

  @Column({
    type: DataType.STRING(20),
    allowNull: true,
    field: 'User_Id',
  })
  User_Id: string;

  @Column({
    type: DataType.STRING(255),
    allowNull: true,
    field: 'Remarks',
  })
  Remarks: string;

  @Column({
    type: DataType.STRING(50),
    allowNull: true,
    field: 'Created_By',
  })
  Created_By: string;

  @Column({
    type: DataType.DATE,
    allowNull: true,
    field: 'Created_At',
  })
  Created_At: Date;

  @Column({
    type: DataType.STRING(50),
    allowNull: true,
    field: 'Updated_By',
  })
  Updated_By: string;

  @Column({
    type: DataType.DATE,
    allowNull: true,
    field: 'Updated_At',
  })
  Updated_At: Date;

  @Column({
    type: DataType.STRING(50),
    allowNull: true,
    field: 'Approved_By',
  })
  Approved_By: string;

  @Column({
    type: DataType.DATE,
    allowNull: true,
    field: 'Approved_At',
  })
  Approved_At: Date;
}
