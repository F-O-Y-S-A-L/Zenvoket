import { Module } from '@nestjs/common';
import { AccountDeletionService } from './account-deletion.service.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';

@Module({
  controllers: [AuthController],
  providers: [AuthService, AccountDeletionService],
  exports: [AuthService, AccountDeletionService],
})
export class AuthModule {}
