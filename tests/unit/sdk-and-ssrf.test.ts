import { describe, expect, test } from 'vitest';
import { constructEvent, WebhookVerificationError } from '../../packages/sdk-node/src/index.js';
import { isRestrictedIpAddress, signWebhook } from '../../packages/shared/src/index.js';

describe('Monorepo Shared & SDK Unit Tests', () => {
  test('verifies canonical HMAC-SHA256 signatures and rejects invalid timestamps', () => {
    const secret = 'whsec_monorepo_test';
    const ts = Math.floor(Date.now() / 1000);
    const body = JSON.stringify({ id: 'evt_1', type: 'invoice.paid', createdAt: new Date().toISOString(), data: { paid: true } });
    const sig = signWebhook({ secret, timestamp: ts, eventId: 'evt_1', eventType: 'invoice.paid', rawBody: body });

    const evt = constructEvent({
      rawBody: body,
      headers: {
        'x-zenvoket-event-id': 'evt_1',
        'x-zenvoket-event-type': 'invoice.paid',
        'x-zenvoket-timestamp': String(ts),
        'x-zenvoket-signature': sig,
      },
      secrets: [secret],
    });
    expect(evt.id).toBe('evt_1');

    expect(() =>
      constructEvent({
        rawBody: body,
        headers: {
          'x-zenvoket-event-id': 'evt_1',
          'x-zenvoket-event-type': 'invoice.paid',
          'x-zenvoket-timestamp': String(ts - 1000),
          'x-zenvoket-signature': sig,
        },
        secrets: [secret],
      })
    ).toThrow(WebhookVerificationError);
  });

  test('blocks RFC1918, metadata, and IPv6 loopback addresses', () => {
    expect(isRestrictedIpAddress('127.0.0.1')).toBe(true);
    expect(isRestrictedIpAddress('169.254.169.254')).toBe(true);
    expect(isRestrictedIpAddress('::1')).toBe(true);
    expect(isRestrictedIpAddress('::ffff:127.0.0.1')).toBe(true);
    expect(isRestrictedIpAddress('1.1.1.1')).toBe(false);
  });
});
