import {
  Table,
  Column,
  Model,
  DataType,
} from 'sequelize-typescript';

@Table({
  tableName: 'Chats',
  schema: 'dbo',
  timestamps: false,
})
export class ChatModel extends Model {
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
    field: 'Activity_Id',
  })
  Activity_Id: string;

  @Column({
    type: DataType.STRING(50),
    allowNull: true,
    field: 'From',
  })
  From: string;

  @Column({
    type: DataType.STRING(50),
    allowNull: true,
    field: 'To',
  })
  To: string;

  @Column({
    type: DataType.DATE,
    allowNull: true,
    field: 'Timestamp',
  })
  Timestamp: Date;

  @Column({
    type: DataType.STRING(10),
    allowNull: true,
    field: 'Type',
  })
  Type: string;

  @Column({
    type: DataType.TEXT,
    allowNull: true,
    field: 'Content',
  })
  Content: string;

  @Column({
    type: DataType.TEXT,
    allowNull: true,
    field: 'Message_Id',
  })
  Message_Id: string;

  @Column({
    type: DataType.TEXT,
    allowNull: true,
    field: 'User_type',
  })
  User_type: string;

  @Column({
    type: DataType.FLOAT,
    allowNull: true,
    field: 'Total_Cost_Usd',
  })
  Total_Cost_Usd: number;

  @Column({
    type: DataType.INTEGER,
    allowNull: true,
    field: 'Total_Tokens',
  })
  Total_Tokens: number;

  @Column({
    type: DataType.BOOLEAN,
    allowNull: false,
    defaultValue: false,
    field: 'Is_Read',
  })
  Is_Read: boolean;

  @Column({
    type: DataType.DATE,
    allowNull: true,
    field: 'Read_At',
  })
  Read_At: Date;

  @Column({
    type: DataType.UUID,
    allowNull: true,
    field: 'Read_By',
  })
  Read_By: string;

  @Column({
    type: DataType.STRING(20),
    allowNull: true,
    field: 'Delivery_Status',
  })
  Delivery_Status: string;

  @Column({
    type: DataType.DATE,
    allowNull: true,
    field: 'Delivered_At',
  })
  Delivered_At: Date;
}

export { ChatModel as Chat };
