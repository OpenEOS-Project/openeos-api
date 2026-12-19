import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { createHmac } from 'crypto';

import type { ZammadConfig } from '../zammad/zammad.config';
import {
  verifyZammadSignature,
  ZammadWebhookController,
} from './zammad-webhook.controller';

const SECRET = 'a-long-webhook-secret';
const body = Buffer.from('{"ticket":{"id":1},"article":{"id":5}}');
const sign = (data: Buffer, secret = SECRET, algorithm = 'sha1') =>
  `${algorithm}=${createHmac(algorithm, secret).update(data).digest('hex')}`;

describe('Zammad webhook', () => {
  it('verifies X-Hub-Signature (sha1, also sha256)', () => {
    expect(verifyZammadSignature(SECRET, body, sign(body))).toBe(true);
    expect(
      verifyZammadSignature(SECRET, body, sign(body, SECRET, 'sha256')),
    ).toBe(true);
    expect(verifyZammadSignature(SECRET, body, sign(body, 'other'))).toBe(
      false,
    );
    expect(
      verifyZammadSignature(
        SECRET,
        Buffer.from(`${body.toString()} `),
        sign(body),
      ),
    ).toBe(false);
    expect(verifyZammadSignature(SECRET, body, undefined)).toBe(false);
    expect(verifyZammadSignature(SECRET, body, 'sha1=zz')).toBe(false);
    expect(verifyZammadSignature('', body, sign(body, ''))).toBe(false);
  });

  function controller(webhookSecret: string, enabled = true) {
    const tickets = {
      handleWebhook: jest.fn(() => Promise.resolve({ handled: true })),
    };
    const config = { enabled, webhookSecret } as ZammadConfig;
    return {
      tickets,
      controller: new ZammadWebhookController(config, tickets as never),
    };
  }
  const request = (raw: Buffer | undefined) =>
    ({
      rawBody: raw,
      body: raw ? (JSON.parse(raw.toString()) as unknown) : undefined,
    }) as never;

  it('does not exist without a secret', async () => {
    const { controller: c } = controller('');
    await expect(c.webhook(request(body), sign(body))).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('rejects a missing or wrong signature', async () => {
    const { controller: c, tickets } = controller(SECRET);
    await expect(c.webhook(request(body), undefined)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      c.webhook(request(body), sign(body, 'wrong')),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(tickets.handleWebhook).not.toHaveBeenCalled();
  });

  it('passes a correctly signed payload on', async () => {
    const { controller: c, tickets } = controller(SECRET);
    await expect(c.webhook(request(body), sign(body))).resolves.toEqual({
      received: true,
    });
    expect(tickets.handleWebhook).toHaveBeenCalledWith({
      ticket: { id: 1 },
      article: { id: 5 },
    });
  });
});
