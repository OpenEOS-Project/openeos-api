import PDFDocument from 'pdfkit';
import * as fs from 'fs';
import * as path from 'path';

import type { VdBlock, VdContent, VdInline } from './verfahrensdokumentation';

const INK = '#111111';
const MUTE = '#555555';
const LINE = '#BBBBBB';
const FILL = '#B45309';
const HEAD_BG = '#F2F2F2';

const TOP = 64;
const BOTTOM = 60;
const SIDE = 50;

/**
 * Die Standardschriften von PDF (WinAnsi) kennen manche Zeichen nicht;
 * die wenigen, die vorkommen koennen, werden ersetzt.
 */
export function pdfSafe(text: string): string {
  return text
    .replace(/[→⇒▸]/g, '>')
    .replace(/[←]/g, '<')
    .replace(/[↔]/g, '<->')
    .replace(/[−‑]/g, '-')
    .replace(/[\u2009\u202f]/g, ' ')
    .replace(/[☐]/g, '[ ]');
}

function resolveLogoPath(): string | null {
  const candidates = [
    path.resolve(process.cwd(), 'assets/logo_dark.png'),
    path.resolve(__dirname, '../../../assets/logo_dark.png'),
    path.resolve(__dirname, '../../../../assets/logo_dark.png'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

const runText = (runs: VdInline) =>
  runs
    .map((r) => (typeof r === 'string' ? r : `[${r.fill || '        '}]`))
    .join('');

/** Setzt die Verfahrensdokumentation als A4-PDF mit Kopf- und Fusszeile. */
export function renderVerfahrensdokumentationPdf(
  content: VdContent,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: TOP, bottom: BOTTOM, left: SIDE, right: SIDE },
      bufferPages: true,
      info: {
        Title: pdfSafe(content.title),
        Author: content.meta.organization,
        Creator: `OpenEOS (${content.meta.operator})`,
        Subject: 'Verfahrensdokumentation – Vorlage',
      },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    try {
      const left = SIDE;
      const width = doc.page.width - SIDE * 2;
      const bottomLimit = () => doc.page.height - BOTTOM;
      const ensure = (height: number) => {
        if (doc.y + height > bottomLimit()) doc.addPage();
      };

      /** Fliesstext mit farbigen Feldern zum Ausfuellen. */
      const inline = (
        runs: VdInline,
        x: number,
        w: number,
        size: number,
        options: { italic?: boolean; color?: string } = {},
      ) => {
        const parts = runs.filter((r) => typeof r !== 'string' || r.length > 0);
        if (parts.length === 0) parts.push('');
        const base = options.italic ? 'Helvetica-Oblique' : 'Helvetica';
        doc.fontSize(size);
        parts.forEach((r, i) => {
          const isFill = typeof r !== 'string';
          const text = pdfSafe(isFill ? `[${r.fill || '        '}]` : r);
          doc
            .font(isFill ? 'Helvetica-Bold' : base)
            .fillColor(isFill ? FILL : (options.color ?? INK));
          const opts = {
            width: w,
            continued: i < parts.length - 1,
            lineGap: 1.5,
          };
          if (i === 0) doc.text(text, x, doc.y, opts);
          else doc.text(text, opts);
        });
        doc.fillColor(INK);
        doc.x = left;
      };

      const table = (block: Extract<VdBlock, { kind: 'table' }>) => {
        const widths = block.widths.map((f) => f * width);
        const pad = 4;
        const size = 8.5;
        const rowHeight = (cells: VdInline[], bold: boolean) => {
          doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size);
          return (
            Math.max(
              ...cells.map((c, i) =>
                doc.heightOfString(pdfSafe(runText(c)) || ' ', {
                  width: widths[i] - pad * 2,
                  lineGap: 1.5,
                }),
              ),
            ) +
            pad * 2
          );
        };
        const drawRow = (cells: VdInline[], header: boolean) => {
          const h = rowHeight(cells, header);
          if (doc.y + h > bottomLimit()) {
            doc.addPage();
            if (!header)
              drawRow(
                block.columns.map((c) => [c]),
                true,
              );
          }
          const y = doc.y;
          if (header) {
            doc.rect(left, y, width, h).fill(HEAD_BG);
          }
          let x = left;
          cells.forEach((c, i) => {
            doc.y = y + pad;
            if (header) {
              doc
                .font('Helvetica-Bold')
                .fontSize(size)
                .fillColor(INK)
                .text(pdfSafe(runText(c)), x + pad, y + pad, {
                  width: widths[i] - pad * 2,
                  lineGap: 1.5,
                });
            } else {
              inline(c, x + pad, widths[i] - pad * 2, size);
            }
            x += widths[i];
          });
          doc
            .moveTo(left, y + h)
            .lineTo(left + width, y + h)
            .strokeColor(LINE)
            .lineWidth(0.5)
            .stroke();
          doc.x = left;
          doc.y = y + h;
        };
        ensure(40);
        drawRow(
          block.columns.map((c) => [c]),
          true,
        );
        for (const row of block.rows) drawRow(row, false);
        doc.moveDown(0.6);
      };

      // Titel
      const logo = resolveLogoPath();
      if (logo) {
        doc.image(logo, left, TOP, { height: 20 });
        doc.y = TOP + 32;
      }
      doc
        .font('Helvetica-Bold')
        .fontSize(18)
        .fillColor(INK)
        .text(pdfSafe(content.title), left, doc.y, { width });
      doc.moveDown(0.2);
      doc
        .font('Helvetica')
        .fontSize(10)
        .fillColor(MUTE)
        .text(pdfSafe(content.subtitle), { width });
      doc.moveDown(0.6);

      // Legende in einem Kasten
      {
        doc.font('Helvetica').fontSize(8.5);
        const text = pdfSafe(content.legend);
        const h = doc.heightOfString(text, { width: width - 16 }) + 12;
        const y = doc.y;
        doc.rect(left, y, width, h).lineWidth(0.8).strokeColor(FILL).stroke();
        doc.fillColor(INK).text(text, left + 8, y + 6, { width: width - 16 });
        doc.y = y + h + 10;
        doc.x = left;
      }

      for (const block of content.blocks) {
        switch (block.kind) {
          case 'h2':
            ensure(48);
            doc.moveDown(0.4);
            doc
              .font('Helvetica-Bold')
              .fontSize(12.5)
              .fillColor(INK)
              .text(pdfSafe(block.text), left, doc.y, { width });
            doc.moveDown(0.3);
            break;
          case 'h3':
            ensure(40);
            doc
              .font('Helvetica-Bold')
              .fontSize(10)
              .fillColor(INK)
              .text(pdfSafe(block.text), left, doc.y, { width });
            doc.moveDown(0.25);
            break;
          case 'p':
            inline(block.runs, left, width, 9.5);
            doc.moveDown(0.45);
            break;
          case 'note':
            inline(block.runs, left, width, 8.5, {
              italic: true,
              color: MUTE,
            });
            doc.moveDown(0.45);
            break;
          case 'bullets':
            for (const item of block.items) {
              ensure(14);
              const y = doc.y;
              doc.circle(left + 4, y + 5, 1.4).fill(INK);
              doc.y = y;
              inline(item, left + 12, width - 12, 9.5);
              doc.moveDown(0.25);
            }
            doc.moveDown(0.25);
            break;
          case 'choices':
            for (const item of block.items) {
              ensure(14);
              const y = doc.y;
              const box = 8;
              doc
                .rect(left + 1, y + 1.5, box, box)
                .lineWidth(0.8)
                .strokeColor(item.checked ? INK : FILL)
                .stroke();
              if (item.checked) {
                doc
                  .moveTo(left + 2.5, y + 5.5)
                  .lineTo(left + 4.6, y + 8)
                  .lineTo(left + 8, y + 3)
                  .lineWidth(1.2)
                  .strokeColor(INK)
                  .stroke();
              }
              doc.y = y;
              inline(item.runs, left + 16, width - 16, 9.5);
              doc.moveDown(0.3);
            }
            doc.moveDown(0.3);
            break;
          case 'table':
            table(block);
            break;
          case 'signature': {
            ensure(90);
            doc.moveDown(2.2);
            const y = doc.y;
            const col = (width - 30) / 2;
            const line = (x: number, label: string) => {
              doc
                .moveTo(x, y)
                .lineTo(x + col, y)
                .lineWidth(0.7)
                .strokeColor(INK)
                .stroke();
              doc
                .font('Helvetica')
                .fontSize(8.5)
                .fillColor(MUTE)
                .text(label, x, y + 4, { width: col });
            };
            line(left, 'Ort, Datum');
            line(
              left + col + 30,
              'Unterschrift (Vorstand bzw. Verantwortliche/r)',
            );
            doc.y = y + 40;
            const y2 = doc.y;
            doc
              .moveTo(left + col + 30, y2)
              .lineTo(left + width, y2)
              .lineWidth(0.7)
              .strokeColor(INK)
              .stroke();
            doc
              .font('Helvetica')
              .fontSize(8.5)
              .fillColor(MUTE)
              .text(
                'Name in Druckbuchstaben, Funktion',
                left + col + 30,
                y2 + 4,
                {
                  width: col,
                },
              );
            doc.x = left;
            break;
          }
        }
      }

      // Kopf- und Fusszeile auf jeder Seite
      const range = doc.bufferedPageRange();
      for (let i = range.start; i < range.start + range.count; i++) {
        doc.switchToPage(i);
        const margins = doc.page.margins;
        doc.page.margins = { top: 0, bottom: 0, left: 0, right: 0 };
        doc
          .font('Helvetica')
          .fontSize(7.5)
          .fillColor(MUTE)
          .text(pdfSafe(content.header), SIDE, 28, {
            width,
            align: 'left',
            lineBreak: false,
          });
        doc
          .moveTo(SIDE, 42)
          .lineTo(SIDE + width, 42)
          .lineWidth(0.4)
          .strokeColor(LINE)
          .stroke();
        const footY = doc.page.height - 40;
        doc
          .moveTo(SIDE, footY - 6)
          .lineTo(SIDE + width, footY - 6)
          .lineWidth(0.4)
          .strokeColor(LINE)
          .stroke();
        doc
          .font('Helvetica-Bold')
          .fontSize(7.5)
          .fillColor(FILL)
          .text(pdfSafe(content.footer), SIDE, footY, {
            width: width - 80,
            lineBreak: false,
          });
        doc
          .font('Helvetica')
          .fillColor(MUTE)
          .text(
            `Seite ${i - range.start + 1} von ${range.count}`,
            SIDE + width - 80,
            footY,
            { width: 80, align: 'right', lineBreak: false },
          );
        doc.page.margins = margins;
      }
    } catch (err) {
      reject(err as Error);
      return;
    }

    doc.end();
  });
}
