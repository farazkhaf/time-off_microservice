import { Entity, Column, PrimaryColumn, VersionColumn } from 'typeorm';

@Entity()
export class Balance {
  @PrimaryColumn()
  employeeId: string;

  @PrimaryColumn()
  locationId: string;

  @Column()
  total: number;          // cached HCM balance

  @Column({ default: 0 })
  reserved: number;       // days locked by pending requests

  @VersionColumn()
  version: number;
}