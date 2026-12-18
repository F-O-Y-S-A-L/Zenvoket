import { Body, Controller, Get, Header, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { NotFoundError } from '../../common/errors.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { RequestWithContext } from '../../common/types.js';
import {
  localAgentAckSchema,
  localAgentPollSchema,
  type LocalAgentAckDto,
  type LocalAgentPollDto,
} from './dto/local-agent.dto.js';
import { LocalAgentService } from './local-agent.service.js';

@Controller('local-agent')
export class LocalAgentController {
  constructor(@Inject(LocalAgentService) private readonly localAgentService: LocalAgentService) {}

  @Post('heartbeat')
  @HttpCode(200)
  async heartbeat(@Req() req: RequestWithContext) {
    const endpoint = await this.localAgentService.authenticateAgentToken(req.get('authorization'));
    return this.localAgentService.recordHeartbeat(endpoint);
  }

  @Post('poll')
  @HttpCode(200)
  async poll(
    @Req() req: RequestWithContext,
    @Body(new ZodValidationPipe(localAgentPollSchema)) dto: LocalAgentPollDto
  ) {
    const endpoint = await this.localAgentService.authenticateAgentToken(req.get('authorization'));
    return this.localAgentService.pollDeliveries(endpoint, dto.limit);
  }

  @Post('ack')
  @HttpCode(200)
  async ack(
    @Req() req: RequestWithContext,
    @Body(new ZodValidationPipe(localAgentAckSchema)) dto: LocalAgentAckDto,
    @Res({ passthrough: true }) res: Response
  ) {
    const endpoint = await this.localAgentService.authenticateAgentToken(req.get('authorization'));
    try {
      return await this.localAgentService.acknowledgeDelivery(endpoint, dto);
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404);
        return { error: 'NotFound', message: err.message };
      }
      throw err;
    }
  }

  @Get('script')
  @Header('Content-Type', 'text/javascript; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="zenvoket-local-agent.mjs"')
  getScript() {
    return this.localAgentService.getAgentCliScript();
  }
}
