import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { StudentParentEntity } from '../students/entities/student-parent.entity.js';
import { StudentEntity } from '../students/entities/student.entity.js';
import { UsersModule } from '../users/users.module.js';
import { ParentEntity } from './entities/parent.entity.js';
import { ParentsController } from './parents.controller.js';
import { ParentsService } from './parents.service.js';
import { ParentsRepository } from './repositories/parents.repository.js';
import { ParentAccessService } from './parent-access.service.js';
import { ParentImportController } from './parent-import.controller.js';
import { ParentImportService } from './parent-import.service.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ParentEntity,
      StudentParentEntity,
      StudentEntity,
    ]),
    UsersModule,
  ],
  controllers: [ParentImportController, ParentsController],
  providers: [
    ParentsRepository,
    ParentsService,
    ParentAccessService,
    ParentImportService,
  ],
  exports: [ParentsRepository, ParentsService, ParentAccessService],
})
export class ParentsModule {}
