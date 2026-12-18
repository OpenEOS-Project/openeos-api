#!/usr/bin/env node
/**
 * Fake Zammad for local development and manual tests.
 *
 * Implements the calls OpenEOS uses (tickets, ticket_articles,
 * ticket_attachment) in memory, plus a few control endpoints to play the
 * support team:
 *
 *   POST /_fake/tickets/:id/agent-reply    HTML email reply from an agent
 *                                          (signature, quoted text, inline
 *                                          image, PDF attachment)
 *   POST /_fake/tickets/:id/internal-note  internal note (must stay hidden)
 *   POST /_fake/tickets/:id/state          {"state":"pending close"} etc.
 *   POST /_fake/outage                     {"on":true} → API answers 503
 *   GET  /_fake/tickets                    everything, for a quick look
 *
 * Usage:
 *   FAKE_ZAMMAD_PORT=4020 FAKE_ZAMMAD_TOKEN=dev-token node scripts/fake-zammad.mjs
 * and in the API's .env:
 *   ZAMMAD_URL=http://127.0.0.1:4020/api/v1
 *   ZAMMAD_TOKEN=dev-token
 *
 * Never use this outside development.
 */
import { createServer } from 'node:http';
import { deflateSync } from 'node:zlib';

const PORT = Number(process.env.FAKE_ZAMMAD_PORT || 4020);
const TOKEN = process.env.FAKE_ZAMMAD_TOKEN || 'dev-token';
const GROUP = process.env.FAKE_ZAMMAD_GROUP || 'OpenEOS';

const STATES = {
  1: 'new',
  2: 'open',
  3: 'pending reminder',
  4: 'closed',
  6: 'pending close',
};
const stateId = (name) =>
  Number(Object.entries(STATES).find(([, n]) => n === name)?.[0] ?? 2);

let outage = false;
let nextTicketId = 101;
let nextNumber = 31001;
let nextArticleId = 1001;
let nextAttachmentId = 5001;
/** @type {Map<number, any>} */
const tickets = new Map();
/** @type {Map<number, any[]>} */
const articles = new Map();
/** @type {Map<number, {data: Buffer, type: string}>} */
const files = new Map();

// --- tiny PNG (no dependencies) -------------------------------------------
function crc32(buf) {
  let c;
  let crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function png(width, height) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 3 + 1)] = 0;
    for (let x = 0; x < width; x++) {
      const i = y * (width * 3 + 1) + 1 + x * 3;
      const stripe = Math.floor((x + y) / 12) % 2 === 0;
      raw[i] = stripe ? 0x1f : 0xf5;
      raw[i + 1] = stripe ? 0x8a : 0xa6;
      raw[i + 2] = stripe ? 0x70 : 0x23;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
const PDF = Buffer.from(
  '%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
);

// --- helpers ----------------------------------------------------------------
const now = () => new Date().toISOString();
function send(res, status, body, type = 'application/json') {
  const data =
    Buffer.isBuffer(body) || typeof body === 'string'
      ? body
      : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': type });
  res.end(data);
}
async function readJson(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return {};
  }
}
function expandTicket(t) {
  return { ...t, state: STATES[t.state_id] ?? 'open', group: GROUP };
}
function addArticle(ticketId, fields) {
  const article = {
    id: nextArticleId++,
    ticket_id: ticketId,
    created_at: now(),
    updated_at: now(),
    internal: false,
    attachments: [],
    ...fields,
  };
  articles.get(ticketId).push(article);
  const ticket = tickets.get(ticketId);
  ticket.updated_at = article.created_at;
  if (!article.internal) ticket.last_contact_at = article.created_at;
  return article;
}
function attach(data, filename, type, extra = {}) {
  const id = nextAttachmentId++;
  files.set(id, { data, type });
  return {
    id,
    filename,
    size: String(data.length),
    preferences: { 'Content-Type': type, 'Mime-Type': type, ...extra },
  };
}

// --- server -------------------------------------------------------------------
const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const path = url.pathname;
  const method = req.method;
  let m;

  // Control endpoints (no auth: local only).
  if (path.startsWith('/_fake/')) {
    if (method === 'POST' && path === '/_fake/outage') {
      outage = Boolean((await readJson(req)).on);
      return send(res, 200, { outage });
    }
    if (method === 'GET' && path === '/_fake/tickets') {
      return send(res, 200, {
        outage,
        tickets: [...tickets.values()].map((t) => ({
          ...expandTicket(t),
          articles: articles.get(t.id),
        })),
      });
    }
    if ((m = /^\/_fake\/tickets\/(\d+)\/agent-reply$/.exec(path)) && method === 'POST') {
      const id = Number(m[1]);
      if (!tickets.has(id)) return send(res, 404, { error: 'not found' });
      const input = await readJson(req);
      const image = attach(png(160, 90), 'screenshot.png', 'image/png', {
        'Content-ID': 'img001@fake.zammad',
        'Content-Disposition': 'inline',
      });
      const pdf = attach(PDF, 'Anleitung Drucker.pdf', 'application/pdf');
      const article = addArticle(id, {
        sender: 'Agent',
        type: 'email',
        from: 'Support Team via OpenEOS <support@example.org>',
        subject: `RE: ${tickets.get(id).title}`,
        content_type: 'text/html',
        body:
          input.html ??
          `<div><p>Hallo,</p><p>danke für deine Nachricht! Bitte prüfe, ob der Drucker im <b>gleichen WLAN</b> ist, und starte den Druck-Agenten neu. Eine <a href="https://docs.openeos.de">Anleitung</a> hängt an.</p>` +
            `<p><img src="cid:img001@fake.zammad" alt="Screenshot" style="width:160px"></p>` +
            `<p onclick="alert(1)">Viele Grüße</p><script>alert('xss')</script>` +
            `<img src="https://tracker.example.com/pixel.gif">` +
            `<div data-signature="true" data-signature-id="1"><p>--<br>OpenEOS Support · LUXCODE by Lukas Lukic-Spitznagel</p></div>` +
            `<blockquote type="cite"><p>Am Vortag schrieb der Kunde: alte Nachricht</p></blockquote></div>`,
        attachments: [image, pdf],
      });
      tickets.get(id).state_id = stateId(input.state ?? 'pending reminder');
      return send(res, 201, article);
    }
    if ((m = /^\/_fake\/tickets\/(\d+)\/internal-note$/.exec(path)) && method === 'POST') {
      const id = Number(m[1]);
      if (!tickets.has(id)) return send(res, 404, { error: 'not found' });
      const note = attach(PDF, 'intern.pdf', 'application/pdf');
      return send(
        res,
        201,
        addArticle(id, {
          sender: 'Agent',
          type: 'note',
          internal: true,
          from: 'Support Team',
          content_type: 'text/html',
          body: '<p>INTERNE NOTIZ: Kunde zahlt erst nächste Woche.</p>',
          attachments: [note],
        }),
      );
    }
    if ((m = /^\/_fake\/tickets\/(\d+)\/state$/.exec(path)) && method === 'POST') {
      const id = Number(m[1]);
      if (!tickets.has(id)) return send(res, 404, { error: 'not found' });
      tickets.get(id).state_id = stateId((await readJson(req)).state);
      return send(res, 200, expandTicket(tickets.get(id)));
    }
    return send(res, 404, { error: 'unknown control endpoint' });
  }

  if (!path.startsWith('/api/v1/')) return send(res, 404, { error: 'not found' });
  if (req.headers.authorization !== `Token token=${TOKEN}`) {
    return send(res, 401, { error: 'authentication failed' });
  }
  if (outage) return send(res, 503, { error: 'maintenance' });

  if (method === 'POST' && path === '/api/v1/tickets') {
    const body = await readJson(req);
    if (!body.title || !body.article?.body || body.group !== GROUP) {
      return send(res, 422, { error: 'title, group and article required' });
    }
    const id = nextTicketId++;
    const ticket = {
      id,
      number: String(nextNumber++),
      title: body.title,
      group_id: 1,
      state_id: 1,
      customer: String(body.customer_id ?? '').replace(/^guess:/, ''),
      tags: body.tags,
      created_at: now(),
      updated_at: now(),
      last_contact_at: now(),
    };
    tickets.set(id, ticket);
    articles.set(id, []);
    addArticle(id, {
      sender: 'Customer',
      type: body.article.type ?? 'web',
      from: ticket.customer,
      subject: body.article.subject,
      content_type: body.article.content_type ?? 'text/plain',
      body: body.article.body,
      internal: false,
    });
    return send(res, 201, expandTicket(ticket));
  }
  if (method === 'GET' && path === '/api/v1/tickets') {
    const list = [...tickets.values()].map(expandTicket);
    if (url.searchParams.get('order_by') === 'desc') list.reverse();
    return send(res, 200, list.slice(0, Number(url.searchParams.get('per_page') || 50)));
  }
  if ((m = /^\/api\/v1\/tickets\/(\d+)$/.exec(path))) {
    const ticket = tickets.get(Number(m[1]));
    if (!ticket) return send(res, 404, { error: 'not found' });
    if (method === 'GET') return send(res, 200, expandTicket(ticket));
    if (method === 'PUT') {
      const body = await readJson(req);
      if (body.state) ticket.state_id = stateId(body.state);
      ticket.updated_at = now();
      return send(res, 200, expandTicket(ticket));
    }
  }
  if (method === 'POST' && path === '/api/v1/ticket_articles') {
    const body = await readJson(req);
    const id = Number(body.ticket_id);
    if (!tickets.has(id)) return send(res, 422, { error: 'ticket not found' });
    return send(
      res,
      201,
      addArticle(id, {
        sender: body.sender ?? 'Customer',
        type: body.type ?? 'web',
        from: tickets.get(id).customer,
        content_type: body.content_type ?? 'text/plain',
        body: body.body,
        internal: Boolean(body.internal),
      }),
    );
  }
  if ((m = /^\/api\/v1\/ticket_articles\/by_ticket\/(\d+)$/.exec(path)) && method === 'GET') {
    const list = articles.get(Number(m[1]));
    if (!list) return send(res, 404, { error: 'not found' });
    return send(res, 200, list);
  }
  if ((m = /^\/api\/v1\/ticket_attachment\/(\d+)\/(\d+)\/(\d+)$/.exec(path)) && method === 'GET') {
    const [, t, a, f] = m.map(Number);
    const article = (articles.get(t) ?? []).find((x) => x.id === a);
    const file = files.get(f);
    if (!article || !file || !article.attachments.some((x) => x.id === f)) {
      return send(res, 404, { error: 'not found' });
    }
    return send(res, 200, file.data, file.type);
  }
  return send(res, 404, { error: 'not found' });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Fake Zammad on http://127.0.0.1:${PORT}/api/v1 (token "${TOKEN}")`);
});
