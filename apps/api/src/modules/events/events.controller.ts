import { Body, Controller, Get, Inject, Param, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import {
  CurrentAuth,
  CurrentWorkspaceAccess,
  MinWorkspaceRole,
} from '../../common/decorators/auth.decorators.js';
import { NotFoundError } from '../../common/errors.js';
import {
  EventIngestorAuthGuard,
  UserAuthGuard,
  WorkspaceAccessGuard,
} from '../../common/guards/auth.guards.js';
import { parseOptionalIsoParam, parsePositiveLimitParam } from '../../common/http-helpers.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { RealtimeBusService, type WorkspaceRealtimeMessage } from '../../common/realtime-bus.service.js';
import type {
  AuthContext,
  RequestWithContext,
  WorkspaceAccessContext,
} from '../../common/types.js';
import { RateLimiterService } from '../../infrastructure/rate-limit/rate-limiter.service.js';
import { ingestEventSchema, type IngestEventDto } from './dto/events.dto.js';
import { EventsService } from './events.service.js';

@Controller('events')
export class EventsController {
  constructor(
    @Inject(EventsService) private readonly eventsService: EventsService,
    @Inject(RateLimiterService) private readonly rateLimiter: RateLimiterService,
    @Inject(RealtimeBusService) private readonly realtimeBus: RealtimeBusService
  ) {}

  @Post()
  @UseGuards(EventIngestorAuthGuard, WorkspaceAccessGuard)
  @MinWorkspaceRole('Developer')
  async ingest(
    @Req() req: RequestWithContext,
    @Res({ passthrough: true }) res: Response,
    @CurrentAuth() auth: AuthContext,
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Body() rawBody: unknown
  ) {
    const rateKey =
      auth.kind === 'api_key' && auth.apiKey
        ? `ingest:key:${auth.apiKey.id}`
        : `ingest:ws:${access.workspaceId}`;
    if (!(await this.rateLimiter.applyRateLimit(req, res, rateKey, 600, 60_000))) {
      return;
    }

    const dto: IngestEventDto = new ZodValidationPipe(ingestEventSchema).transform(rawBody);
    const idempotencyKey = req.get('idempotency-key')?.trim() || null;
    const outcome = await this.eventsService.ingestEvent(access.workspaceId, dto, idempotencyKey);
    res.status(outcome.deduplicated ? 200 : 201);
    return outcome.payload;
  }

  @Get('stream')
  @UseGuards(UserAuthGuard, WorkspaceAccessGuard)
  @MinWorkspaceRole('Viewer')
  streamWorkspaceEvents(
    @Req() req: RequestWithContext,
    @Res() res: Response,
    @CurrentAuth() auth: AuthContext,
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext
  ): void {
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const writeSse = (eventName: string, data: unknown) => {
      if (res.writableEnded || res.destroyed) return;
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    writeSse('connected', {
      workspaceId: access.workspaceId,
      timestamp: new Date().toISOString(),
    });

    const unsubscribe = this.realtimeBus.subscribeWorkspace(
      access.workspaceId,
      (msg: WorkspaceRealtimeMessage) => {
        if (msg.kind === 'notification.created' && msg.userId !== auth.user?.id) {
          return;
        }
        writeSse(msg.kind, msg);
      }
    );

    const heartbeat = setInterval(() => {
      if (res.writableEnded || res.destroyed) return;
      res.write(`: heartbeat ${Date.now()}\n\n`);
    }, 15_000);
    heartbeat.unref();

    const cleanup = () => {
      clearInterval(heartbeat);
      unsubscribe();
      if (!res.writableEnded) {
        res.end();
      }
    };

    req.on('close', cleanup);
    res.on('close', cleanup);
  }

  @Get()
  @UseGuards(UserAuthGuard, WorkspaceAccessGuard)
  @MinWorkspaceRole('Viewer')
  async list(
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Query('type') type?: string,
    @Query('status') status?: string,
    @Query('search') search?: string,
    @Query('cursor') cursor?: unknown,
    @Query('limit') limit?: unknown
  ) {
    return this.eventsService.listEvents({
      workspaceId: access.workspaceId,
      type: typeof type === 'string' ? type : undefined,
      status: typeof status === 'string' ? status : undefined,
      search: typeof search === 'string' ? search : undefined,
      cursor: parseOptionalIsoParam(cursor, 'cursor'),
      limit: parsePositiveLimitParam(limit, 25, 100),
    });
  }

  @Get(':id')
  @UseGuards(UserAuthGuard, WorkspaceAccessGuard)
  @MinWorkspaceRole('Viewer')
  async getOne(
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Param('id') eventId: string,
    @Res({ passthrough: true }) res: Response
  ) {
    try {
      return await this.eventsService.getEventDetails(access.workspaceId, eventId);
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404);
        return { error: 'NotFound', message: 'Event not found' };
      }
      throw err;
    }
  }
}
