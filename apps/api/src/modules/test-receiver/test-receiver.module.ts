import { Module } from '@nestjs/common';
import { TestReceiverController } from './test-receiver.controller.js';
import { TestReceiverService } from './test-receiver.service.js';

@Module({
  controllers: [TestReceiverController],
  providers: [TestReceiverService],
  exports: [TestReceiverService],
})
export class TestReceiverModule {}
