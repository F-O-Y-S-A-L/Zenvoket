import { Controller, Get } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { ApiTags } from '@nestjs/swagger';
import type { Connection } from 'mongoose';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  @Get()
  liveness() {
    return { status: 'ok', service: 'hookrelay-api', timestamp: new Date().toISOString() };
  }

  @Get('ready')
  async readiness() {
    const dbReady = this.connection.readyState === 1;
    let replicaSet = false;
    if (dbReady && this.connection.db) {
      const hello = await this.connection.db.admin().command({ hello: 1 }).catch(() => null);
      replicaSet = Boolean(hello?.setName);
    }
    return {
      status: dbReady ? 'ready' : 'degraded',
      database: { connected: dbReady, replicaSetTransactions: replicaSet },
      timestamp: new Date().toISOString(),
    };
  }
}
