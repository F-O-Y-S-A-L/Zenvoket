import { Inject, Injectable } from '@nestjs/common';
import { CryptoService } from '../../common/crypto.service.js';
import { NotFoundError } from '../../common/errors.js';
import type { RequestWithContext } from '../../common/types.js';
import { DatabaseService } from '../../infrastructure/database/database.service.js';
import type { UpdateTestReceiverConfigDto } from './dto/test-receiver.dto.js';

@Injectable()
export class TestReceiverService {
  constructor(
    @Inject(CryptoService) private readonly cryptoService: CryptoService,
    @Inject(DatabaseService) private readonly db: DatabaseService
  ) {}

  async listCaptures(workspaceId: string, token?: string) {
    const captures = await this.db.listTestReceiverCaptures(workspaceId, token);
    const endpoints = await this.db.listEndpoints(workspaceId);
    const receiverEndpoints = endpoints.filter(
      (e) => e.isBuiltInTestReceiver && e.testReceiverToken
    );
    const configs = await Promise.all(
      receiverEndpoints.map((e) => this.db.getTestReceiverConfig(e.testReceiverToken!))
    );
    return {
      captures,
      receivers: receiverEndpoints.map((e, i) => ({
        endpointId: e.id,
        url: e.url,
        token: e.testReceiverToken,
        config: configs[i],
      })),
    };
  }

  async updateConfig(workspaceId: string, dto: UpdateTestReceiverConfigDto) {
    const existing = await this.db.getTestReceiverConfig(dto.token);
    if (!existing || existing.workspaceId !== workspaceId) {
      throw new NotFoundError('Test receiver not found in workspace');
    }
    const updated = await this.db.upsertTestReceiverConfig({
      ...existing,
      responseStatus: dto.responseStatus,
      delayMs: dto.delayMs,
      responseBody: dto.responseBody,
    });
    return { config: updated };
  }

  async receiveWebhook(
    token: string,
    req: RequestWithContext
  ): Promise<
    | { ok: true; status: number; body: string }
    | { ok: false; message: string }
  > {
    const receiverCfg = await this.db.getTestReceiverConfig(token);
    if (!receiverCfg) {
      return { ok: false, message: 'Test receiver not found' };
    }
    const endpoint = await this.db.findEndpointById(receiverCfg.workspaceId, receiverCfg.endpointId);
    if (!endpoint) {
      return { ok: false, message: 'Receiver endpoint not found' };
    }

    if (receiverCfg.delayMs > 0) {
      await new Promise((r) => setTimeout(r, Math.min(receiverCfg.delayMs, 5000)));
    }

    const rawBody =
      req.rawBody ?? (typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {}));
    const eventId = req.get('x-zenvoket-event-id') || '';
    const eventType = req.get('x-zenvoket-event-type') || '';
    const tsHeader = req.get('x-zenvoket-timestamp') || '';
    const sigHeader = req.get('x-zenvoket-signature') || '';

    const primary = this.cryptoService.decryptSigningSecret(endpoint.encryptedSecret);
    const previous = endpoint.previousEncryptedSecret
      ? this.cryptoService.decryptSigningSecret(endpoint.previousEncryptedSecret)
      : null;
    const secrets = [primary, ...(previous ? [previous] : [])];
    const verification = this.cryptoService.verifyWebhookSignature({
      rawBody,
      eventId,
      eventType,
      timestampHeader: tsHeader,
      signatureHeader: sigHeader,
      secrets,
    });

    const safeHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (k === 'authorization' || k === 'cookie' || k === 'x-api-key') continue;
      if (typeof v === 'string') safeHeaders[k] = v.slice(0, 512);
    }

    await this.db.addTestReceiverCapture({
      token,
      workspaceId: receiverCfg.workspaceId,
      endpointId: endpoint.id,
      headers: safeHeaders,
      body: rawBody.slice(0, 8192),
      signatureValid: verification.valid,
      signatureError: verification.reason || null,
      simulatedStatus: receiverCfg.responseStatus,
      receivedAt: new Date().toISOString(),
    });

    return {
      ok: true,
      status: receiverCfg.responseStatus,
      body: receiverCfg.responseBody,
    };
  }
}
