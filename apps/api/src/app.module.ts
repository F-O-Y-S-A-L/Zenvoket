import { type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { CommonModule } from './common/common.module.js';
import { RequestContextMiddleware } from './common/middleware/request-context.middleware.js';
import { AppConfigModule } from './config/app-config.module.js';
import { HealthModule } from './health/health.module.js';
import { DatabaseModule } from './infrastructure/database/database.module.js';
import { MailModule } from './infrastructure/mail/mail.module.js';
import { QueuesModule } from './infrastructure/queues/queues.module.js';
import { RateLimitModule } from './infrastructure/rate-limit/rate-limit.module.js';
import { AnalyticsModule } from './modules/analytics/analytics.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { DeliveriesModule } from './modules/deliveries/deliveries.module.js';
import { EndpointsModule } from './modules/endpoints/endpoints.module.js';
import { EventsModule } from './modules/events/events.module.js';
import { LocalAgentModule } from './modules/local-agent/local-agent.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { OAuthModule } from './modules/oauth/oauth.module.js';
import { SystemModule } from './modules/system/system.module.js';
import { TestReceiverModule } from './modules/test-receiver/test-receiver.module.js';
import { WorkspacesModule } from './modules/workspaces/workspaces.module.js';

@Module({
  imports: [
    AppConfigModule,
    CommonModule,
    DatabaseModule,
    RateLimitModule,
    MailModule,
    NotificationsModule,
    QueuesModule,
    HealthModule,
    AuthModule,
    OAuthModule,
    WorkspacesModule,
    EndpointsModule,
    EventsModule,
    DeliveriesModule,
    AnalyticsModule,
    TestReceiverModule,
    LocalAgentModule,
    SystemModule,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestContextMiddleware).forRoutes('*');
  }
}
