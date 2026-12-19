import { BadRequestException } from '@nestjs/common';

import {
  cleanFilename,
  SUPPORT_MAX_FILE_BYTES,
  validateSupportFiles,
  zammadAttachments,
} from './support-attachments';

const png = Buffer.concat([
  Buffer.from('89504e470d0a1a0a', 'hex'),
  Buffer.from('rest'),
]);

function reasonOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    return ((error as BadRequestException).getResponse() as { reason: string })
      .reason;
  }
  return undefined;
}

describe('support attachments', () => {
  it('accepts images, PDFs, text and office files; type from the extension', () => {
    const files = validateSupportFiles([
      { buffer: png, originalname: 'Bildschirmfoto.PNG', mimetype: 'x/y' },
      { buffer: Buffer.from('%PDF-1.7'), originalname: 'rechnung.pdf' },
      { buffer: Buffer.from('a;b'), originalname: 'export.csv' },
    ]);
    expect(files.map((f) => [f.filename, f.contentType, f.size])).toEqual([
      ['Bildschirmfoto.PNG', 'image/png', png.length],
      ['rechnung.pdf', 'application/pdf', 8],
      ['export.csv', 'text/csv', 3],
    ]);
    expect(validateSupportFiles(undefined)).toEqual([]);
  });

  it('rejects more than three files, too large, empty and unknown types', () => {
    const one = { buffer: png, originalname: 'a.png' };
    expect(reasonOf(() => validateSupportFiles([one, one, one, one]))).toBe(
      'SUPPORT_ATTACHMENTS_TOO_MANY',
    );
    expect(
      reasonOf(() =>
        validateSupportFiles([
          {
            buffer: Buffer.alloc(SUPPORT_MAX_FILE_BYTES + 1),
            originalname: 'gross.txt',
          },
        ]),
      ),
    ).toBe('UPLOAD_FILE_TOO_LARGE');
    expect(
      reasonOf(() =>
        validateSupportFiles([
          { buffer: Buffer.alloc(0), originalname: 'a.txt' },
        ]),
      ),
    ).toBe('UPLOAD_FILE_MISSING');
    for (const name of [
      'virus.exe',
      'seite.html',
      'bild.svg',
      'archiv.zip',
      'ohne',
    ]) {
      expect(
        reasonOf(() =>
          validateSupportFiles([
            { buffer: Buffer.from('x'), originalname: name },
          ]),
        ),
      ).toBe('UPLOAD_FILE_TYPE_INVALID');
    }
  });

  it('an image or PDF must look like one', () => {
    expect(
      reasonOf(() =>
        validateSupportFiles([
          { buffer: Buffer.from('<script>'), originalname: 'foto.jpg' },
        ]),
      ),
    ).toBe('UPLOAD_FILE_TYPE_INVALID');
    expect(
      reasonOf(() =>
        validateSupportFiles([
          { buffer: Buffer.from('hello'), originalname: 'doc.pdf' },
        ]),
      ),
    ).toBe('UPLOAD_FILE_TYPE_INVALID');
  });

  it('cleans file names (UTF-8 from multer, paths, control characters)', () => {
    const latin1 = Buffer.from('Übersicht März.pdf', 'utf8').toString('latin1');
    expect(cleanFilename(latin1)).toBe('Übersicht März.pdf');
    expect(cleanFilename('C:\\Users\\x\\bild.png')).toBe('bild.png');
    expect(cleanFilename('../../etc/passwd.txt')).toBe('passwd.txt');
    expect(cleanFilename('a"\u0000b.txt')).toBe('ab.txt');
    expect(cleanFilename(`${'x'.repeat(300)}.pdf`)).toHaveLength(120);
    expect(cleanFilename('')).toBe('anhang');
  });

  it('builds Zammad attachments (base64 + mime-type)', () => {
    expect(
      zammadAttachments([
        {
          filename: 'a.txt',
          contentType: 'text/plain',
          data: Buffer.from('hi'),
        },
      ]),
    ).toEqual([{ filename: 'a.txt', data: 'aGk=', 'mime-type': 'text/plain' }]);
  });
});
