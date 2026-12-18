import type { BlockingWorkspaceInfo } from './types.js';

export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConflictError';
  }
}

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

export class PendingRegistrationExistsError extends ConflictError {
  readonly email: string;
  readonly expiresAt: string;
  readonly resendAvailableAt: string;

  constructor(params: { email: string; expiresAt: string; resendAvailableAt: string; message?: string }) {
    super(
      params.message ||
        'A verification code has already been sent to this email. Please verify your code or resend after the cooldown.'
    );
    this.name = 'PendingRegistrationExistsError';
    this.email = params.email;
    this.expiresAt = params.expiresAt;
    this.resendAvailableAt = params.resendAvailableAt;
  }
}

export type OtpErrorCode =
  | 'NotFound'
  | 'Expired'
  | 'InvalidOtp'
  | 'MaxAttemptsExceeded'
  | 'CooldownActive';

export class OtpVerificationError extends Error {
  readonly code: OtpErrorCode;
  readonly statusCode: number;
  readonly remainingAttempts?: number;
  readonly retryAfterSeconds?: number;

  constructor(
    code: OtpErrorCode,
    statusCode: number,
    message: string,
    extra?: { remainingAttempts?: number; retryAfterSeconds?: number }
  ) {
    super(message);
    this.name = 'OtpVerificationError';
    this.code = code;
    this.statusCode = statusCode;
    this.remainingAttempts = extra?.remainingAttempts;
    this.retryAfterSeconds = extra?.retryAfterSeconds;
  }
}

export class QueryValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'QueryValidationError';
  }
}

export class SsrfBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SsrfBlockedError';
  }
}

export class AccountDeletionValidationError extends Error {
  readonly statusCode = 400;
  readonly code = 'ValidationError';

  constructor(message: string) {
    super(message);
    this.name = 'AccountDeletionValidationError';
  }
}

export class InvalidReauthenticationError extends Error {
  readonly statusCode = 401;
  readonly code = 'InvalidCredentials';

  constructor(message = 'Current password is incorrect') {
    super(message);
    this.name = 'InvalidReauthenticationError';
  }
}

export class OwnershipTransferRequiredError extends Error {
  readonly statusCode = 409;
  readonly code = 'OwnershipTransferRequired';
  readonly blockingWorkspaces: BlockingWorkspaceInfo[];

  constructor(blockingWorkspaces: BlockingWorkspaceInfo[]) {
    const names = blockingWorkspaces.map((w) => w.workspaceName).join(', ');
    super(
      `Transfer ownership or remove other members from shared workspace(s) before deleting your account: ${names}`
    );
    this.name = 'OwnershipTransferRequiredError';
    this.blockingWorkspaces = blockingWorkspaces;
  }
}

export class AccountDeletionNotFoundError extends Error {
  readonly statusCode = 404;
  readonly code = 'AccountNotFound';

  constructor(message = 'User account not found') {
    super(message);
    this.name = 'AccountDeletionNotFoundError';
  }
}

export class OAuthError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly targetOrigin?: string;

  constructor(statusCode: number, code: string, message: string, targetOrigin?: string) {
    super(message);
    this.name = 'OAuthError';
    this.statusCode = statusCode;
    this.code = code;
    this.targetOrigin = targetOrigin;
  }
}

export class ApiDomainError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(statusCode: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'ApiDomainError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}
