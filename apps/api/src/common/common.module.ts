import { Global, Module } from '@nestjs/common';
import { CryptoService } from './crypto.service.js';
import { AllExceptionsFilter } from './filters/all-exceptions.filter.js';
import { EventIngestorAuthGuard, UserAuthGuard, WorkspaceAccessGuard } from './guards/auth.guards.js';

@Global()
@Module({
  providers: [
    CryptoService,
    UserAuthGuard,
    EventIngestorAuthGuard,
    WorkspaceAccessGuard,
    AllExceptionsFilter,
  ],
  exports: [
    CryptoService,
    UserAuthGuard,
    EventIngestorAuthGuard,
    WorkspaceAccessGuard,
    AllExceptionsFilter,
  ],
})
export class CommonModule {}
