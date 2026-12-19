import { stripHtmlToText } from './email-template';

describe('stripHtmlToText', () => {
  it('removes tags and collapses whitespace', () => {
    expect(
      stripHtmlToText(
        '<h1>Hallo  Anna!</h1>\n<p>Dein <strong>Fest</strong> &amp; mehr</p>',
      ),
    ).toBe('Hallo Anna! Dein Fest &amp; mehr');
  });

  it('leaves no angle brackets behind, also for nested fragments', () => {
    const text = stripHtmlToText('<scr<script>ipt>alert(1)</script> ok');
    expect(text).not.toMatch(/[<>]/);
    expect(text).toContain('ok');
  });

  it('stays fast on many unclosed brackets', () => {
    const input = '<h1'.repeat(50_000);
    const start = Date.now();
    expect(stripHtmlToText(input)).toBe('h1'.repeat(50_000));
    expect(Date.now() - start).toBeLessThan(1000);
  });
});
