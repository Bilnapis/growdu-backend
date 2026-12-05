import notificationsConfig from './config/notifications.config.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { Module } from '@nestjs/common';
import { ReportsModule } from './learning-reports/reports.module.js';
import { InvoicesModule } from './invoices/invoices.module.js';
import { PayrollModule } from './payroll/payroll.module.js';
import { AnnouncementsModule } from './announcements/announcements.module.js';
import { ConfigModule, ConfigType } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { AdminPanelModule } from './admin/admin-panel.module.js';
import { OperatorsModule } from './operators/operators.module.js';
import { AuthModule } from './auth/auth.module.js';
import adminConfig from './config/admin.config.js';
import appConfig from './config/app.config.js';
import authConfig from './config/auth.config.js';
import databaseConfig from './config/database.config.js';
import { environmentValidationSchema } from './config/environment.validation.js';
import { ParentsModule } from './parents/parents.module.js';
import { PlatformAdminModule } from './platform-admin/platform-admin.module.js';
import { OwnersModule } from './owners/owners.module.js';
import { RoomsModule } from './rooms/rooms.module.js';
import { SchedulesModule } from './schedules/schedules.module.js';
import { StudentsModule } from './students/students.module.js';
import { StudyGroupsModule } from './study-groups/study-groups.module.js';
import { TenantsModule } from './tenants/tenants.module.js';
import { TutorsModule } from './tutors/tutors.module.js';
import { UsersModule } from './users/users.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      load: [
        adminConfig,
        appConfig,
        authConfig,
        databaseConfig,
        notificationsConfig,
      ],
      validationSchema: environmentValidationSchema,
    }),
    TypeOrmModule.forRootAsync({
      inject: [databaseConfig.KEY],
      useFactory: (config: ConfigType<typeof databaseConfig>) => ({
        type: 'mysql',
        host: config.host,
        port: config.port,
        username: config.username,
        password: config.password,
        database: config.name,
        logging: config.logging,
        poolSize: config.poolSize,
        autoLoadEntities: true,
        synchronize: false,
        migrationsRun: false,
        retryAttempts: 5,
        retryDelay: 3_000,
      }),
    }),
    AuthModule,
    NotificationsModule,
    ReportsModule,
    AnnouncementsModule,
    OwnersModule,
    OperatorsModule,
    TenantsModule,
    UsersModule,
    TutorsModule,
    ParentsModule,
    StudentsModule,
    InvoicesModule,
    PayrollModule,
    RoomsModule,
    SchedulesModule,
    StudyGroupsModule,
    PlatformAdminModule,
    AdminPanelModule.register(),
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
