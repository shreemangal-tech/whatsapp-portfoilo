import { IsDateString } from 'class-validator';

export class DashboardAnalyticsQueryDto {
  @IsDateString({ strict: true })
  date!: string;
}

export class AppointmentAnalyticsQueryDto {
  @IsDateString({ strict: true })
  from!: string;

  @IsDateString({ strict: true })
  to!: string;
}
