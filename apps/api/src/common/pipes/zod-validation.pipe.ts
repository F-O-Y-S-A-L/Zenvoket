import type { PipeTransform } from '@nestjs/common';
import type { ZodType } from 'zod';
import { ApiDomainError } from '../errors.js';

export class ZodValidationPipe<T> implements PipeTransform<unknown, T> {
  constructor(
    private readonly schema: ZodType<T>,
    private readonly customMessage?: (firstIssue: string | undefined) => string
  ) {}

  transform(value: unknown): T {
    const parsed = this.schema.safeParse(value);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message;
      const details = parsed.error.flatten();
      throw new ApiDomainError(
        400,
        'ValidationError',
        this.customMessage ? this.customMessage(firstIssue) : firstIssue || 'Validation failed',
        { details }
      );
    }
    return parsed.data;
  }
}
