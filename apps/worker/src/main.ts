import { bootstrapHeadlessRoleProcess } from '@zenvoket/api';

bootstrapHeadlessRoleProcess({ role: 'worker' }).catch((err: unknown) => {
  console.error('Failed to start Zenvoket NestJS worker:', (err as Error).message);
  process.exit(1);
});
