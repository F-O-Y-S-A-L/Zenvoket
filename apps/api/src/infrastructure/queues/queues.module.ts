import { Global, Module } from '@nestjs/common';
import { DeliveryEngineService } from './delivery-engine.service.js';

@Global()
@Module({
  providers: [DeliveryEngineService],
  exports: [DeliveryEngineService],
})
export class QueuesModule {}
