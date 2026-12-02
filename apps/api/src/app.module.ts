import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { LoggerModule } from 'nestjs-pino';
import { loadConfig } from '@hookrelay/config';
import { HealthController } from './health/health.controller.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { WorkspacesModule } from './modules/workspaces/workspaces.module.js';
import { EndpointsModule } from './modules/endpoints/endpoints.module.js';
import { EventsModule } from './modules/events/events.module.js';
import { DeliveriesModule } from './modules/deliveries/deliveries.module.js';
import { AnalyticsModule } from './modules/analytics/analytics.module.js';

@Module({
  imports: [
    LoggerModule.forRootAsync({
      useFactory: () => {
        const cfg = loadConfig();
        return {
          pinoHttp: {
            level: cfg.nodeEnv === 'production' ? 'info' : 'debug',
            redact: ['req.headers.authorization', 'req.headers.cookie', 'req.headers["x-api-key"]'],
          },
        };
      },
    }),
    MongooseModule.forRootAsync({
      useFactory: () => {
        const cfg = loadConfig();
        return {
          uri: cfg.mongodbUri,
          dbName: cfg.mongodbDbName,
          maxPoolSize: 20,
        };
      },
    }),
    AuthModule,
    WorkspacesModule,
    EndpointsModule,
    EventsModule,
    DeliveriesModule,
    AnalyticsModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
