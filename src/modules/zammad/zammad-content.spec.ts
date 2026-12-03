import {
  plainTextToHtml,
  renderArticleHtml,
  stripContextBlock,
} from './zammad-content';
import { mapZammadState } from './zammad-state';
import { normalizeZammadBaseUrl, zammadConfigFromEnv } from './zammad.config';
import type { ZammadArticle } from './zammad.types';

const article = (fields: Partial<ZammadArticle>): ZammadArticle => ({
  id: 7,
  ticket_id: 3,
  created_at: '2026-12-03T10:00:00Z',
  sender: 'Agent',
  type: 'email',
  internal: false,
  body: '',
  content_type: 'text/html',
  attachments: [],
  ...fields,
});

describe('Zammad article rendering', () => {
  it('escapes plain text and keeps line breaks', () => {
    expect(plainTextToHtml('a < b\nzweite Zeile\n\n<script>x</script>')).toBe(
      '<p>a &lt; b<br />zweite Zeile</p><p>&lt;script&gt;x&lt;/script&gt;</p>',
    );
  });

  it('strips the context block from customer messages only', () => {
    const body = 'Hallo\n\n-- Kontext --\nVerein: X\nOrg-ID: 1';
    expect(stripContextBlock(body)).toBe('Hallo');
    expect(
      renderArticleHtml(
        article({ sender: 'Customer', content_type: 'text/plain', body }),
      ),
    ).toBe('<p>Hallo</p>');
  });

  it.each([
    ['<p>ok</p><script>alert(1)</script>', '<p>ok</p>'],
    ['<p onclick="x()" style="color:red" class="c">ok</p>', '<p>ok</p>'],
    ['<iframe src="https://evil.example"></iframe><p>ok</p>', '<p>ok</p>'],
    ['<form action="/x"><input name="a"></form><p>ok</p>', '<p>ok</p>'],
    [
      '<a href="javascript:alert(1)">x</a>',
      '<a target="_blank" rel="noopener noreferrer nofollow">x</a>',
    ],
    [
      '<a href="//evil.example/x">x</a>',
      '<a target="_blank" rel="noopener noreferrer nofollow">x</a>',
    ],
    ['<img src="https://tracker.example/p.gif"><p>ok</p>', '<p>ok</p>'],
    ['<img src="data:image/png;base64,AAAA"><p>ok</p>', '<p>ok</p>'],
    ['<svg onload="x()"><circle/></svg><p>ok</p>', '<p>ok</p>'],
    ['<p>ok</p><style>body{display:none}</style>', '<p>ok</p>'],
  ])('sanitizes %s', (input, expected) => {
    expect(renderArticleHtml(article({ body: input }))).toBe(expected);
  });

  it('drops signatures and quoted earlier mails', () => {
    const html = renderArticleHtml(
      article({
        body:
          '<p>Antwort</p><div data-signature="true" data-signature-id="1"><p>--<br>Team</p></div>' +
          '<blockquote type="cite"><p>Alt</p></blockquote><div class="gmail_quote">Am Montag …</div>',
      }),
    );
    expect(html).toBe('<p>Antwort</p>');
  });

  it('maps inline images of the same article only', () => {
    const attachments = [
      {
        id: 11,
        filename: 'a.png',
        preferences: { 'Content-ID': '<cid-a@host>' },
      },
      { id: 12, filename: 'b.png', preferences: {} },
    ];
    const html = renderArticleHtml(
      article({
        attachments,
        body:
          '<img src="cid:cid-a@host">' +
          '<img src="/api/v1/ticket_attachment/3/7/12?view=inline" alt="B">' +
          // Other ticket / article: removed.
          '<img src="/api/v1/ticket_attachment/4/7/12">' +
          '<img src="/api/v1/ticket_attachment/3/8/12">',
      }),
    );
    expect(html).toBe(
      '<img data-attachment-id="11" alt="a.png" /><img data-attachment-id="12" alt="B" />',
    );
  });
});

describe('Zammad state and config', () => {
  it.each([
    ['new', 'new'],
    ['open', 'open'],
    ['pending reminder', 'pending'],
    ['pending close', 'pending'],
    ['closed', 'closed'],
    ['merged', 'closed'],
    ['something custom', 'open'],
  ])('maps %s → %s', (state, expected) => {
    expect(mapZammadState(state)).toBe(expected);
  });

  it('normalizes the base URL', () => {
    expect(normalizeZammadBaseUrl('https://z.example/')).toBe(
      'https://z.example/api/v1',
    );
    expect(normalizeZammadBaseUrl('https://z.example/api/v1/')).toBe(
      'https://z.example/api/v1',
    );
    expect(normalizeZammadBaseUrl('')).toBe('');
  });

  it('is off without URL and token (self-hosted default)', () => {
    expect(zammadConfigFromEnv({}).enabled).toBe(false);
    expect(
      zammadConfigFromEnv({ ZAMMAD_URL: 'https://z.example' }).enabled,
    ).toBe(false);
    expect(
      zammadConfigFromEnv({
        ZAMMAD_URL: 'https://z.example',
        ZAMMAD_TOKEN: 't',
      }),
    ).toMatchObject({
      enabled: true,
      group: 'OpenEOS',
      appTag: 'openeos-chat',
      formTag: 'openeos-formular',
    });
  });
});
