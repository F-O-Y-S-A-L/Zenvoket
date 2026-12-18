import { bootstrapHeadlessRoleProcess } from '@zenvoket/api';

bootstrapHeadlessRoleProcess({ role: 'outbox' }).catch((err: unknown) => {
  console.error('Failed to start Zenvoket NestJS outbox dispatcher:', (err as Error).message);
  process.exit(1);
});
