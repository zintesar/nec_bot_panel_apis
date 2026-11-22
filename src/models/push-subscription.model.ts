import {
  Table,
  Column,
  Model,
  DataType,
} from 'sequelize-typescript';

@Table({
  tableName: 'Push_Subscriptions',
  schema: 'dbo',
  timestamps: false,
})
export class PushSubscriptionModel extends Model {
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
    type: DataType.STRING(1000),
    allowNull: false,
    unique: true,
    field: 'Endpoint',
  })
  Endpoint: string;

  @Column({
    type: DataType.STRING(255),
    allowNull: false,
    field: 'P256dh',
  })
  P256dh: string;

  @Column({
    type: DataType.STRING(255),
    allowNull: false,
    field: 'Auth',
  })
  Auth: string;

  @Column({
    type: DataType.STRING(500),
    allowNull: true,
    field: 'User_Agent',
  })
  User_Agent: string;

  @Column({
    type: DataType.BOOLEAN,
    defaultValue: true,
    field: 'Is_Active',
  })
  Is_Active: boolean;

  @Column({
    type: DataType.DATE,
    defaultValue: DataType.NOW,
    field: 'Created_At',
  })
  Created_At: Date;

  @Column({
    type: DataType.DATE,
    defaultValue: DataType.NOW,
    field: 'Updated_At',
  })
  Updated_At: Date;
}
