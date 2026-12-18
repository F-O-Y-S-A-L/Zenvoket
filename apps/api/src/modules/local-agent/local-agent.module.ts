import { Module } from '@nestjs/common';
import { LocalAgentController } from './local-agent.controller.js';
import { LocalAgentService } from './local-agent.service.js';

@Module({
  controllers: [LocalAgentController],
  providers: [LocalAgentService],
  exports: [LocalAgentService],
})
export class LocalAgentModule {}
