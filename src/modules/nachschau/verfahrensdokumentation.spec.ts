import {
  buildVerfahrensdokumentation,
  type VdBlock,
  type VdContent,
} from './verfahrensdokumentation';
import {
  pdfSafe,
  renderVerfahrensdokumentationPdf,
} from './verfahrensdokumentation-pdf';
import { sampleOverview, sampleVdInput } from './testing-fixtures';

const runsText = (runs: (string | { fill: string })[]) =>
  runs.map((r) => (typeof r === 'string' ? r : `[${r.fill}]`)).join('');

function allText(content: VdContent): string {
  const parts: string[] = [content.title, content.header, content.footer];
  const block = (b: VdBlock) => {
    switch (b.kind) {
      case 'h2':
      case 'h3':
        parts.push(b.text);
        break;
      case 'p':
      case 'note':
        parts.push(runsText(b.runs));
        break;
      case 'bullets':
        b.items.forEach((i) => parts.push(runsText(i)));
        break;
      case 'choices':
        b.items.forEach((i) =>
          parts.push(`${i.checked ? '(x)' : '( )'} ${runsText(i.runs)}`),
        );
        break;
      case 'table':
        parts.push(b.columns.join(' | '));
        b.rows.forEach((r) => parts.push(r.map(runsText).join(' | ')));
        break;
      default:
        break;
    }
  };
  content.blocks.forEach(block);
  return parts.join('\n');
}

describe('Verfahrensdokumentation', () => {
  it('prefills master data, register id, TSE, establishments and notices', () => {
    const text = allText(buildVerfahrensdokumentation(sampleVdInput()));
    expect(text).toContain(
      'Musikverein Beispielstadt e.V. – Verfahrensdokumentation der Kasse',
    );
    expect(text).toContain('Hauptstraße 1, 79100 Freiburg');
    expect(text).toContain('Steuernummer 06/123/45678');
    expect(text).toContain('OEOS-3C620C9FEDE6');
    expect(text).toContain(
      'Swissbit AG, Cloud-TSE (BSI-Zertifizierung BSI-K-TR-0612-2024)',
    );
    expect(text).toContain('Festort: Festplatz am See');
    expect(text).toContain('eh3512d6t84ost3jxpd17km74nms0xb2');
    expect(text).toContain('Anbieter LUXCODE by Lukas Lukic-Spitznagel');
    expect(text).toContain(
      'Kasse Theke | Kasse | Kasse an der Theke | [] | []',
    );
    expect(text).toContain('Becher | 2,00 € | 19 %');
    expect(text).toContain('Laut OpenEOS gekennzeichnet: Bernd.');
    expect(text).toContain('nur Schichtleitung und Admins');
    expect(text).toContain('2026 | 2 | 17 min | E_TIMEOUT');
    expect(text).toContain('2-€-Marke | 2,00 € | Mehrzweckgutschein | nein');
    expect(text).toContain('(x) Alle Funktionen (mit Cloud-TSE)');
    expect(text).toContain('( ) Bargeldlos');
    expect(text).toContain('(x) Umsatzsteuerpflichtig');
    expect(text).toContain(
      'revisionssicheren Langzeitarchiv des Anbieters in Deutschland',
    );
  });

  it('keeps club decisions as fill-in fields and adds history and signature', () => {
    const content = buildVerfahrensdokumentation(sampleVdInput());
    const text = allText(content);
    expect(text).toContain(
      'Kassenführung am Festtag, Schichtleitung | [Namen]',
    );
    expect(text).toContain(
      'Kassenbuch des Vereins, Abgleich mit der Festkasse | [Schatzmeister/in]',
    );
    expect(text).toContain('17. Kassenanweisung');
    expect(text).toContain('Kassensturz: [');
    expect(text).toContain('19. Änderungshistorie');
    expect(content.blocks.some((b) => b.kind === 'signature')).toBe(true);
    expect(content.header).toBe(
      'Vorlage – erstellt mit OpenEOS am 19.12.2026, Stand der Daten 19.12.2026, 11:00 Uhr',
    );
    expect(content.footer).toBe(
      'Keine Steuerberatung – bitte prüfen, ergänzen und unterschreiben',
    );
  });

  it('never mentions prices, costs or contract details of the operator', () => {
    const text = allText(buildVerfahrensdokumentation(sampleVdInput()));
    expect(text).not.toMatch(
      /Swissbit.*(Vertrag|Preis|Kosten)|IONOS|Hetzner|S3|monatlich \d|Paket S/i,
    );
    expect(text).not.toMatch(/\d+,\d{2} € (pro|je) (Monat|TSE)/);
  });

  it('adapts to a cashless club without TSE data', () => {
    const overview = sampleOverview({
      hasTse: false,
      tse: { current: null, units: [], firstActivatedAt: null },
      establishments: [],
      taxOffice: { mode: 'manual', mandate: 'none', notifications: [] },
      operatingMode: {
        mode: 'cashless',
        since: null,
        history: [],
        events: [],
      },
      certificateAvailable: true,
      outages: {
        total: 0,
        open: 0,
        durationMinutes: 0,
        failedTransactions: 0,
        byYear: [],
        recent: [],
      },
      contact: { email: null, phone: null, admins: [] },
    });
    const text = allText(
      buildVerfahrensdokumentation(
        sampleVdInput({
          overview,
          cashAllowed: false,
          vatExempt: true,
          tokens: [],
          pfand: { types: [], tableService: false, counterPickup: true },
          waiters: { active: 0, employees: [], selfSettlement: false },
          archive: false,
          events: [],
        }),
      ),
    );
    expect(text).toContain('(x) Bargeldlos');
    expect(text).toContain('Positivliste der Zahlarten');
    expect(text).toContain(
      '[Hersteller und Modell der TSE laut BSI-Zertifikat',
    );
    expect(text).toContain('Transferticket [Nummer]');
    expect(text).toContain('Nur mit Bargeld');
    expect(text).toContain('(x) Wir arbeiten ohne Bedienungsprofile');
    expect(text).toContain('(x) Kleinunternehmer');
    expect(text).toContain('keine Ausfälle protokolliert');
    expect(text).toContain(
      '[Veranstaltungen, z. B. Sommerfest, Weihnachtsmarkt]',
    );
    expect(text).not.toContain('Langzeitarchiv');
    expect(text).not.toContain(
      'Alle Funktionen (mit Cloud-TSE). OpenEOS nimmt Bargeld',
    );
  });

  it('renders a multi-page A4 PDF', async () => {
    const pdf = await renderVerfahrensdokumentationPdf(
      buildVerfahrensdokumentation(sampleVdInput()),
    );
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    const pages = pdf.toString('latin1').match(/\/Type \/Page\b/g) ?? [];
    expect(pages.length).toBeGreaterThanOrEqual(4);
  });

  it('replaces characters the standard PDF fonts cannot show', () => {
    expect(pdfSafe('Rechtliches → Mitteilung − 5 ↔ x')).toBe(
      'Rechtliches > Mitteilung - 5 <-> x',
    );
  });
});
