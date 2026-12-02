import express from 'express';
import { constructEvent, WebhookVerificationError } from '../src/index.js';

const app = express();
const processedEventIds = new Set<string>();

app.post('/webhooks/hookrelay', express.raw({ type: 'application/json' }), (req, res) => {
  try {
    const event = constructEvent({
      rawBody: req.body as Buffer,
      headers: req.headers,
      secrets: [
        process.env.HOOKRELAY_SIGNING_SECRET || '',
        process.env.HOOKRELAY_PREVIOUS_SECRET || '',
      ].filter(Boolean),
      toleranceSeconds: 300,
    });

    if (processedEventIds.has(event.id)) {
      return res.status(200).json({ ok: true, deduplicated: true });
    }
    processedEventIds.add(event.id);

    // Handle business event asynchronously or fast-acknowledge
    console.log(`Processed event ${event.id} (${event.type})`);
    return res.status(200).json({ ok: true, eventId: event.id });
  } catch (err) {
    if (err instanceof WebhookVerificationError) {
      return res.status(400).json({ error: err.message });
    }
    return res.status(500).json({ error: 'Internal handler error' });
  }
});

export default app;
