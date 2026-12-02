import {
  Catch,
  HttpException,
  Inject,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Response } from 'express';
import { AppConfigService } from '../../config/app-config.service.js';
import {
  AccountDeletionNotFoundError,
  AccountDeletionValidationError,
  ApiDomainError,
  ConflictError,
  InvalidReauthenticationError,
  NotFoundError,
  OAuthError,
  OtpVerificationError,
  OwnershipTransferRequiredError,
  PendingRegistrationExistsError,
  QueryValidationError,
  SsrfBlockedError,
} from '../errors.js';
import type { RequestWithContext } from '../types.js';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(@Inject(AppConfigService) private readonly config: AppConfigService) {}

  catch(err: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<RequestWithContext>();
    const res = ctx.getResponse<Response>();
    if (res.headersSent) return;

    const correlationId = req.correlationId;

    if (err instanceof HttpException) {
      const status = err.getStatus();
      const body = err.getResponse();
      if (typeof body === 'object' && body !== null) {
        res.status(status).json({ ...body, correlationId });
      } else {
        res.status(status).json({ error: 'HttpException', message: String(body), correlationId });
      }
      return;
    }

    if (err instanceof QueryValidationError) {
      res.status(400).json({ error: 'ValidationError', message: err.message, correlationId });
      return;
    }
    if (err instanceof SsrfBlockedError) {
      res.status(400).json({ error: 'SsrfBlockedError', message: err.message, correlationId });
      return;
    }
    if (err instanceof PendingRegistrationExistsError) {
      res.status(409).json({
        error: 'PendingVerificationExists',
        message: err.message,
        email: err.email,
        expiresAt: err.expiresAt,
        resendAvailableAt: err.resendAvailableAt,
        correlationId,
      });
      return;
    }
    if (err instanceof OtpVerificationError) {
      if (err.retryAfterSeconds !== undefined) {
        res.setHeader('Retry-After', String(err.retryAfterSeconds));
      }
      res.status(err.statusCode).json({
        error: err.code,
        message: err.message,
        remainingAttempts: err.remainingAttempts,
        retryAfterSeconds: err.retryAfterSeconds,
        correlationId,
      });
      return;
    }
    if (err instanceof AccountDeletionValidationError) {
      res.status(err.statusCode).json({ error: err.code, message: err.message, correlationId });
      return;
    }
    if (err instanceof InvalidReauthenticationError) {
      res.status(err.statusCode).json({ error: err.code, message: err.message, correlationId });
      return;
    }
    if (err instanceof OwnershipTransferRequiredError) {
      res.status(err.statusCode).json({
        error: err.code,
        message: err.message,
        blockingWorkspaces: err.blockingWorkspaces,
        correlationId,
      });
      return;
    }
    if (err instanceof OAuthError) {
      res.status(err.statusCode).json({ error: err.code, message: err.message, correlationId });
      return;
    }
    if (err instanceof AccountDeletionNotFoundError) {
      res.status(err.statusCode).json({ error: err.code, message: err.message, correlationId });
      return;
    }
    if (err instanceof ApiDomainError) {
      res.status(err.statusCode).json({
        error: err.code,
        message: err.message,
        ...(err.details || {}),
        correlationId,
      });
      return;
    }
    if (err instanceof ConflictError) {
      res.status(409).json({ error: 'ConflictError', message: err.message, correlationId });
      return;
    }
    if (err instanceof NotFoundError) {
      res.status(404).json({ error: 'NotFoundError', message: err.message, correlationId });
      return;
    }

    const message = err instanceof Error ? err.message : 'Internal Server Error';
    this.config.logger.error({ err: message, correlationId }, 'Unhandled API error');
    res.status(500).json({
      error: 'InternalServerError',
      message: this.config.isProd ? 'An unexpected error occurred' : message,
      correlationId,
    });
  }
}
