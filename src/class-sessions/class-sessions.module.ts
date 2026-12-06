import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ClassSessionEntity } from './entities/class-session.entity.js';
import { ClassSessionStudentEntity } from './entities/class-session-student.entity.js';
import { StudyGroupConfigurationEntity } from './entities/study-group-configuration.entity.js';
import {
  ClassSessionsController,
  ConfigurationsController,
} from './class-sessions.controller.js';
import { ClassSessionsService } from './class-sessions.service.js';
import { ConfigurationsService } from './configurations.service.js';
import { ParentsModule } from '../parents/parents.module.js';
import { ParentSessionsService } from './parent-sessions.service.js';
import { ParentSessionsController } from './parent-sessions.controller.js';
@Module({
  imports: [
    ParentsModule,
    TypeOrmModule.forFeature([
      ClassSessionEntity,
      ClassSessionStudentEntity,
      StudyGroupConfigurationEntity,
    ]),
  ],
  controllers: [
    ClassSessionsController,
    ConfigurationsController,
    ParentSessionsController,
  ],
  providers: [
    ClassSessionsService,
    ConfigurationsService,
    ParentSessionsService,
  ],
  exports: [ConfigurationsService, ClassSessionsService],
})
export class ClassSessionsModule {}
