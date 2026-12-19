import { BadRequestException } from '@nestjs/common';

import { ErrorCodes, ErrorReasons } from '../../common/constants/error-codes';

/** At most this many files per new request or reply. */
export const SUPPORT_MAX_FILES = 3;
/** Per file. Zammad gets them base64-encoded (a third larger). */
export const SUPPORT_MAX_FILE_BYTES = 5 * 1024 * 1024;

/**
 * Accepted files by extension, with the type sent to Zammad. Screenshots,
 * PDFs, text/CSV and the common office formats — nothing executable, no
 * archives, no HTML/SVG (could carry scripts into the agent UI).
 */
const ALLOWED: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  heic: 'image/heic',
  pdf: 'application/pdf',
  txt: 'text/plain',
  log: 'text/plain',
  csv: 'text/csv',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
};

export const SUPPORT_ALLOWED_EXTENSIONS = Object.keys(ALLOWED);

/** Leading bytes for the formats a browser would render. */
const MAGIC: Record<string, (data: Buffer) => boolean> = {
  png: (d) => d.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')),
  jpg: (d) => d[0] === 0xff && d[1] === 0xd8 && d[2] === 0xff,
  gif: (d) => d.subarray(0, 4).toString('latin1') === 'GIF8',
  webp: (d) =>
    d.subarray(0, 4).toString('latin1') === 'RIFF' &&
    d.subarray(8, 12).toString('latin1') === 'WEBP',
  pdf: (d) => d.subarray(0, 5).toString('latin1') === '%PDF-',
};
MAGIC.jpeg = MAGIC.jpg;

/** What multer hands over (memory storage). */
export interface UploadedSupportFile {
  buffer: Buffer;
  originalname?: string;
  mimetype?: string;
  size?: number;
}

export interface SupportFile {
  filename: string;
  contentType: string;
  size: number;
  data: Buffer;
}

/**
 * Multer gives `originalname` as latin1 even when the browser sent UTF-8
 * (busboy default). Turn it back into proper text and keep it short and
 * free of path parts and control characters.
 */
export function cleanFilename(raw: string | undefined): string {
  let name = raw ?? '';
  try {
    const decoded = Buffer.from(name, 'latin1').toString('utf8');
    if (!decoded.includes('�')) name = decoded;
  } catch {
    // keep as is
  }
  name = name.split(/[\\/]/).pop() ?? '';
  // Control characters and quotes out (no regex: lint forbids control chars).
  name = Array.from(name)
    .filter(
      (c) => c.charCodeAt(0) >= 0x20 && c.charCodeAt(0) !== 0x7f && c !== '"',
    )
    .join('')
    .trim();
  if (name.length > 120) {
    const dot = name.lastIndexOf('.');
    const ext = dot > 0 ? name.slice(dot) : '';
    name = `${name.slice(0, 120 - ext.length)}${ext}`;
  }
  return name || 'anhang';
}

function invalid(reason: string, message: string, params: object = {}) {
  return new BadRequestException({
    code: ErrorCodes.VALIDATION_ERROR,
    reason: reason,
    message,
    params,
  });
}

/**
 * Checks count, size and type of the uploaded files. The type comes from
 * the extension (not the browser's claim); images and PDFs must also look
 * like one.
 */
export function validateSupportFiles(
  files: UploadedSupportFile[] | undefined,
): SupportFile[] {
  const list = (files ?? []).filter((f) => f && Buffer.isBuffer(f.buffer));
  if (list.length > SUPPORT_MAX_FILES) {
    throw invalid(
      ErrorReasons.SUPPORT_ATTACHMENTS_TOO_MANY,
      `Höchstens ${SUPPORT_MAX_FILES} Anhänge je Nachricht`,
      { maxFiles: SUPPORT_MAX_FILES },
    );
  }
  return list.map((file) => {
    const filename = cleanFilename(file.originalname);
    const size = file.buffer.length;
    if (size === 0) {
      throw invalid(ErrorReasons.UPLOAD_FILE_MISSING, `${filename} ist leer`, {
        filename,
      });
    }
    if (size > SUPPORT_MAX_FILE_BYTES) {
      throw invalid(
        ErrorReasons.UPLOAD_FILE_TOO_LARGE,
        `${filename} ist größer als ${SUPPORT_MAX_FILE_BYTES / 1024 / 1024} MB`,
        { filename, maxBytes: SUPPORT_MAX_FILE_BYTES },
      );
    }
    const ext = filename.includes('.')
      ? filename.split('.').pop()!.toLowerCase()
      : '';
    // Own keys only (a file named `x.constructor` must not reach the prototype).
    const contentType = Object.hasOwn(ALLOWED, ext) ? ALLOWED[ext] : undefined;
    const magic = Object.hasOwn(MAGIC, ext) ? MAGIC[ext] : undefined;
    if (!contentType || (magic && !magic(file.buffer))) {
      throw invalid(
        ErrorReasons.UPLOAD_FILE_TYPE_INVALID,
        `${filename}: dieser Dateityp geht nicht als Anhang (erlaubt: Bilder, PDF, Text, Office-Dokumente)`,
        { filename, allowed: SUPPORT_ALLOWED_EXTENSIONS },
      );
    }
    return { filename, contentType, size, data: file.buffer };
  });
}

/** Zammad's attachment format for tickets and articles. */
export function zammadAttachments(
  files: Pick<SupportFile, 'filename' | 'contentType' | 'data'>[],
): { filename: string; data: string; 'mime-type': string }[] {
  return files.map((f) => ({
    filename: f.filename,
    data: Buffer.from(f.data).toString('base64'),
    'mime-type': f.contentType,
  }));
}
