import {
  formatDate,
  formatDateTime,
  modeShortLabel,
} from '../organizations/operating-mode/operating-mode-certificate';
import type { NachschauOverview } from './nachschau-overview';

/**
 * Verfahrensdokumentation (VD) als vorausgefuellte Vorlage. Aufbau und
 * Wortlaut folgen der Vorlage in der Doku (openeos-docs
 * `docs/verfahrensdokumentation.md`, Abschnitte 1–17); was OpenEOS weiss,
 * steht schon drin, was der Verein selbst festlegt (Verantwortlichkeiten,
 * Bargeld und Kassensturz, Kassenanweisung …), bleibt als deutlich
 * markiertes Feld zum Ausfuellen. Dieses Modul baut nur den Inhalt (rein,
 * testbar); gesetzt wird er in `verfahrensdokumentation-pdf.ts`.
 *
 * Keine Steuerberatung: Kopf- und Fusszeile sagen das auf jeder Seite.
 * Keine Preise, Kosten oder Vertragsdetails des Betreibers.
 */

/** Text oder Feld zum Ausfuellen (`fill`, wird farbig in [ ] gesetzt). */
export type VdRun = string | { fill: string };
export type VdInline = VdRun[];

export type VdBlock =
  | { kind: 'h2'; text: string }
  | { kind: 'h3'; text: string }
  | { kind: 'p'; runs: VdInline }
  | { kind: 'note'; runs: VdInline }
  | { kind: 'bullets'; items: VdInline[] }
  | {
      kind: 'table';
      columns: string[];
      /** Anteile an der Breite, Summe 1. */
      widths: number[];
      rows: VdInline[][];
    }
  | {
      kind: 'choices';
      /** `checked: true` = aus den Daten angekreuzt, sonst leeres Kaestchen. */
      items: { checked: boolean; runs: VdInline }[];
    }
  | { kind: 'signature' };

export interface VdContent {
  title: string;
  subtitle: string;
  /** Kopfzeile jeder Seite. */
  header: string;
  /** Fusszeile jeder Seite (Seitenzahl kommt beim Setzen dazu). */
  footer: string;
  legend: string;
  blocks: VdBlock[];
  meta: { organization: string; operator: string };
}

export interface VdDevice {
  name: string;
  type: string;
  role: string;
}

export interface VdInput {
  overview: NachschauOverview;
  generatedAt: Date;
  /** Stand der Daten (Zeitpunkt der Abfrage). */
  dataAsOf: Date;
  timeZone: string;
  operator: string;
  vatExempt: boolean;
  /**
   * Bargeld gerade erlaubt (aktive TSE, Vorgabe oder eine Veranstaltung in
   * „Alle Funktionen“).
   */
  cashAllowed: boolean;
  devices: VdDevice[];
  pfand: {
    types: {
      name: string;
      amount: number;
      vatRate: number;
      isActive: boolean;
    }[];
    tableService: boolean;
    counterPickup: boolean;
  };
  waiters: {
    active: number;
    employees: string[];
    selfSettlement: boolean;
  };
  tokens: {
    name: string;
    value: number;
    kind: 'multi_purpose' | 'single_purpose';
    vatRate: number | null;
    buybackAllowed: boolean;
    isActive: boolean;
  }[];
  receiptPrinting: { enabled: boolean; trigger: string } | null;
  onlineOrdering: boolean;
  /** Namen der Veranstaltungen (bezahlt, neueste zuerst). */
  events: string[];
  /** Langzeitarchiv eingerichtet. */
  archive: boolean;
}

const fill = (text: string): { fill: string } => ({ fill: text });

const euro = (value: number) => `${value.toFixed(2).replace('.', ',')} €`;

const percent = (value: number) => `${String(value).replace('.', ',')} %`;

function deviceTypeLabel(type: string): string {
  switch (type) {
    case 'pos':
      return 'Kasse';
    case 'display':
      return 'Anzeige';
    case 'admin':
      return 'Verwaltung';
    case 'printer_agent':
      return 'Druck-Agent';
    default:
      return type;
  }
}

const NOTIFICATION_KIND: Record<string, string> = {
  registration: 'Anmeldung',
  change: 'Änderung',
  deregistration: 'Abmeldung',
};

const NOTIFICATION_STATUS: Record<string, string> = {
  submitted: 'übermittelt',
  pending: 'geplant',
  blocked: 'wartet auf Angaben',
  submitting: 'wird übermittelt',
  failed: 'fehlgeschlagen',
};

export function notificationKindLabel(kind: string): string {
  return NOTIFICATION_KIND[kind] ?? kind;
}

export function notificationStatusLabel(status: string): string {
  return NOTIFICATION_STATUS[status] ?? status;
}

function durationLabel(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export function buildVerfahrensdokumentation(input: VdInput): VdContent {
  const o = input.overview;
  const tz = input.timeZone;
  const day = (iso: string | Date | null | undefined) =>
    iso ? formatDate(new Date(iso), tz) : '–';
  const org = o.organization;
  const name = org.legalName || org.name;
  const address = org.addressLines.join(', ');
  const defaultMode = o.operatingMode.mode;
  // Alle Betriebsarten im Einsatz: Vorgabe und Veranstaltungen.
  const modes = new Set([
    defaultMode,
    ...o.operatingMode.events.map((e) => e.mode),
  ]);
  const tseUnits = o.tse.units.filter((u) => u.activatedAt);
  const hasTse = tseUnits.length > 0;
  const current = o.tse.current;
  const submitted = o.taxOffice.notifications.filter(
    (n) => n.status === 'submitted',
  );

  const blocks: VdBlock[] = [];
  // Liegt nur bei, solange keine Veranstaltung Bargeld zulaesst.
  const certificateNote = (text: string) =>
    o.certificateAvailable ? ` ${text}` : '';
  const h2 = (text: string) => blocks.push({ kind: 'h2', text });
  const p = (...runs: VdRun[]) => blocks.push({ kind: 'p', runs });
  const note = (...runs: VdRun[]) => blocks.push({ kind: 'note', runs });

  // Kopf der VD
  p(
    `Stand: ${day(input.dataAsOf)} · Fassung: `,
    fill('Nummer'),
    ' · Verantwortlich: ',
    fill('Name, Funktion im Verein'),
  );

  // 1. Zweck
  h2('1. Zweck und Geltungsbereich');
  p(
    `Diese Verfahrensdokumentation beschreibt, wie ${name}, `,
    address ? address : fill('Anschrift'),
    ', Steuernummer ',
    org.taxNumber ? org.taxNumber : fill('Steuernummer'),
    ...(org.vatId ? [` bzw. USt-IdNr. ${org.vatId}`] : []),
    ', seine Umsätze bei ',
    input.events.length
      ? `Veranstaltungen wie ${input.events.slice(0, 4).join(', ')}`
      : fill('Veranstaltungen, z. B. Sommerfest, Weihnachtsmarkt'),
    ' mit dem Kassen- und Bestellsystem OpenEOS aufzeichnet. Sie gilt für alle Geräte, die für den Verein in OpenEOS angemeldet sind, und für alle Personen, die daran bestellen, kassieren oder abrechnen.',
  );
  p(
    'Sie dient dem Nachweis der ordnungsmäßigen Kassenführung (§§ 145–147 AO, § 146a AO, KassenSichV, GoBD) und wird zusammen mit den Kassendaten zehn Jahre aufbewahrt.',
  );

  // 2. System
  h2('2. Eingesetztes System');
  const tseCell: VdInline = current
    ? [
        `${current.manufacturer ?? 'Hersteller laut Zertifikat nicht lesbar'}, ${current.model}${current.certificationId ? ` (BSI-Zertifizierung ${current.certificationId})` : ''}, Seriennummer ${current.serialNumber ?? '–'}, in Betrieb seit ${day(current.activatedAt)}${current.deactivatedAt ? `, außer Betrieb seit ${day(current.deactivatedAt)}` : ''}`,
      ]
    : [
        fill(
          'Hersteller und Modell der TSE laut BSI-Zertifikat, Seriennummer, in Betrieb seit',
        ),
      ];
  const notificationCell: VdInline = submitted.length
    ? [
        `übermittelt am ${day(submitted[submitted.length - 1].submittedAt)} (zuletzt ${day(submitted[0].submittedAt)}) ${o.taxOffice.mode === 'automatic' ? `durch ${input.operator} (Betreiber von OpenEOS) in unserem Auftrag` : 'über Mein ELSTER'}, Transferticket ${submitted[submitted.length - 1].transferTicket ?? '–'}; alle Mitteilungen siehe unten`,
      ]
    : [
        'übermittelt am ',
        fill('Datum'),
        ' über ',
        fill(
          `${input.operator} (Betreiber von OpenEOS) in unserem Auftrag / Mein ELSTER / Bevollmächtigte`,
        ),
        ', Transferticket ',
        fill('Nummer'),
      ];
  blocks.push({
    kind: 'table',
    columns: ['Angabe', 'Wert'],
    widths: [0.34, 0.66],
    rows: [
      [
        ['Software'],
        [
          `${o.register.software} (Kassen- und Bestellsystem, Web-App), Anbieter ${input.operator}`,
        ],
      ],
      [['Version'], [o.register.version]],
      [['Organisation in OpenEOS'], [org.name]],
      [
        ['Kassen-ID (Seriennummer der Kasse, DSFinV-K KASSE_SERIENNR)'],
        [
          `${o.register.clientId} – gleich der Client-ID der TSE; steht auf der Seite Cloud-TSE und auf jedem Bon`,
        ],
      ],
      [['TSE'], tseCell],
      [
        ['Betriebsstätte'],
        o.establishments.length
          ? [o.establishments.map((e) => e.address).join('; ')]
          : [fill('Vereinssitz bzw. festes Festgelände')],
      ],
      [['Mitteilung an das Finanzamt (§ 146a Abs. 4 AO)'], notificationCell],
      [['Geräte (Terminals)'], ['siehe Tabelle unten']],
    ],
  });

  if (tseUnits.length > 1 || (hasTse && current?.state !== 'active')) {
    blocks.push({ kind: 'h3', text: 'Eingesetzte TSEs' });
    blocks.push({
      kind: 'table',
      columns: [
        'Seriennummer',
        'Hersteller / Modell',
        'BSI-Zertifizierung',
        'In Betrieb',
      ],
      widths: [0.34, 0.24, 0.2, 0.22],
      rows: tseUnits.map((u) => [
        [u.serialNumber ?? '–'],
        [`${u.manufacturer ?? '–'}, ${u.model}`],
        [u.certificationId ?? '–'],
        [
          `${day(u.activatedAt)} – ${u.deactivatedAt ? day(u.deactivatedAt) : 'heute'}`,
        ],
      ]),
    });
  }

  if (o.establishments.length) {
    blocks.push({ kind: 'h3', text: 'Betriebsstätten' });
    blocks.push({
      kind: 'table',
      columns: ['Betriebsstätte', 'Anschrift', 'Zeitraum', 'Veranstaltungen'],
      widths: [0.22, 0.3, 0.2, 0.28],
      rows: o.establishments.map((e) => [
        [e.kind === 'organization' ? `Sitz: ${e.name}` : `Festort: ${e.name}`],
        [e.address],
        [e.from ? `${day(e.from)} – ${day(e.to)}` : '–'],
        [
          e.events
            .map((ev) => ev.name)
            .slice(0, 6)
            .join(', ') || '–',
        ],
      ]),
    });
    note(
      'Ob ein Festort steuerlich eine eigene Betriebsstätte ist, entscheidet nicht OpenEOS; OpenEOS gruppiert nur nach Anschrift der Veranstaltungen.',
    );
  }

  if (o.taxOffice.notifications.length) {
    blocks.push({
      kind: 'h3',
      text: 'Mitteilungen an das Finanzamt (§ 146a Abs. 4 AO)',
    });
    blocks.push({
      kind: 'table',
      columns: [
        'Art',
        'Betriebsstätte',
        'Status',
        'Übermittelt',
        'Transferticket',
      ],
      widths: [0.14, 0.3, 0.16, 0.14, 0.26],
      rows: o.taxOffice.notifications.map((n) => [
        [notificationKindLabel(n.kind)],
        [n.establishmentAddress],
        [
          `${notificationStatusLabel(n.status)}${n.testMode ? ' (Testübermittlung)' : ''}`,
        ],
        [day(n.submittedAt)],
        [n.transferTicket ?? '–'],
      ]),
    });
    note(
      'Die Übertragungsprotokolle (PDF) liegen der Nachschau-Mappe bei und stehen in OpenEOS unter „Rechtliches“, Bereich „Mitteilung an das Finanzamt“.',
    );
  }

  blocks.push({ kind: 'h3', text: 'Geräte' });
  blocks.push({
    kind: 'table',
    columns: [
      'Gerät in OpenEOS',
      'Typ in OpenEOS',
      'Einsatz',
      'Art (Tablet, Handy, PC)',
      'Eigentum (Verein, privat)',
    ],
    widths: [0.24, 0.14, 0.26, 0.18, 0.18],
    rows: input.devices.length
      ? input.devices.map((d) => [
          [d.name],
          [deviceTypeLabel(d.type)],
          [d.role],
          [fill('')],
          [fill('')],
        ])
      : [
          [
            [fill('Kasse 1')],
            ['Kasse'],
            [fill('Feste Kasse Theke')],
            [fill('Tablet')],
            [fill('Verein')],
          ],
        ],
  });
  p(
    'Alle Geräte sind Eingabegeräte einer Kasse mit einer TSE (AEAO zu § 146a Nr. 1.6). Die Kassen-ID hängt nicht am Gerät; wechselnde Helfer-Handys ändern sie nicht. Reine Bestell- und Küchengeräte ohne Zahlung sind keine eigenen Kassen.',
  );
  note(
    'Hinweis: Als Anschaffungsdatum für die Mitteilung gilt bei einer gemieteten Software-Kasse der Beginn der Zurverfügungstellung (Freischaltung), als Hersteller und Modell die Angaben des OpenEOS-Anbieters, nicht des Tablets (AEAO zu § 146a Nr. 1.16.2.6). Kläre die Mitteilung im Einzelfall mit deiner Steuerberatung.',
  );

  // 3. Verantwortlichkeiten
  h2('3. Verantwortlichkeiten');
  note('Vom Verein festzulegen.');
  const adminNames = o.contact.admins.map((a) => a.name).join(', ');
  blocks.push({
    kind: 'table',
    columns: ['Aufgabe', 'Person / Funktion'],
    widths: [0.55, 0.45],
    rows: [
      [
        [
          'Admin der Organisation in OpenEOS (Betriebsart, Steuerangaben, Geräte)',
        ],
        adminNames ? [`${adminNames} (laut OpenEOS)`] : [fill('Name')],
      ],
      [['Kassenführung am Festtag, Schichtleitung'], [fill('Namen')]],
      [
        ['Kassenbuch des Vereins, Abgleich mit der Festkasse'],
        [fill('Schatzmeister/in')],
      ],
      [['Exporte und Archivierung'], [fill('Name')]],
      [
        ['Ansprechpartner bei einer Kassen-Nachschau'],
        o.contact.email || o.contact.phone
          ? [
              [o.contact.email, o.contact.phone].filter(Boolean).join(', ') +
                ' (Kontakt der Organisation)',
            ]
          : [fill('Name, Telefon')],
      ],
    ],
  });

  // 4. Betriebsart
  h2('4. Betriebsart');
  const modeChoices: { checked: boolean; runs: VdInline }[] = [
    { checked: modes.has('orders_only'), runs: ['Nur Bons'] },
    { checked: modes.has('cashless'), runs: ['Bargeldlos'] },
    {
      checked: modes.has('full') && !input.cashAllowed,
      runs: [
        'Alle Funktionen ohne aktive TSE (Karte und online, Bargeld gesperrt)',
      ],
    },
    {
      checked: modes.has('full') && input.cashAllowed,
      runs: ['Alle Funktionen (mit Cloud-TSE)'],
    },
  ];
  p(
    'Die Betriebsart ist je Veranstaltung eingestellt; die Organisation hat eine Vorgabe für neue Veranstaltungen. Im Einsatz (Stand der Daten, aus OpenEOS):',
  );
  blocks.push({ kind: 'choices', items: modeChoices });
  if (o.operatingMode.events.length) {
    blocks.push({
      kind: 'table',
      columns: ['Veranstaltung', 'Beginn', 'Betriebsart'],
      widths: [0.5, 0.2, 0.3],
      rows: o.operatingMode.events.map((e) => [
        [e.name],
        [day(e.startDate)],
        [modeShortLabel(e.mode)],
      ]),
    });
  }
  p(
    `Vorgabe für neue Veranstaltungen: ${modeShortLabel(defaultMode)}, seit: ${day(o.operatingMode.since)}. Mit echten Bestellungen und nach dem Ende lässt sich die Betriebsart einer Veranstaltung nicht mehr ändern. Der Verlauf der Betriebsarten aus OpenEOS steht unten und liegt der Nachschau-Mappe als Anlage bei.`,
  );
  if (modes.has('orders_only')) {
    p(
      'Nur Bons. OpenEOS nimmt Bestellungen auf und druckt Küchen- und Bestellbons, ohne Preise und ohne Zahlungen. Kassiert wird außerhalb von OpenEOS: ',
      fill('offene Ladenkasse / Wertmarken, siehe Abschnitt 13'),
      `. Ablauf: Bestellung am Gerät, Küchenbon, Kassieren außerhalb.${certificateNote('Die Herstellerbescheinigung („Bargeld kann nicht erfasst werden“) liegt bei.')} Die Bestelldaten werden exportiert und zehn Jahre aufbewahrt (AEAO zu § 146a Nr. 2.1.1). Kontrolle: Die Bestellmengen werden mit dem Kassenbericht der offenen Ladenkasse und dem Wertmarkenrücklauf abgeglichen durch `,
      fill('Name'),
      '.',
    );
  }
  const fullWithoutCash = modes.has('full') && !input.cashAllowed;
  if (modes.has('cashless') || fullWithoutCash) {
    p(
      modes.has('cashless')
        ? `Bargeldlos. OpenEOS nimmt nur bargeldlose Zahlungen an; eine TSE wird nicht eingesetzt. Grundlage: Das System kann in dieser Betriebsart keine baren Zahlungsvorgänge vor Ort erfassen (BMF-FAQ; AEAO zu § 146a Nr. 1.2).${certificateNote('Die Herstellerbescheinigung liegt bei.')}${fullWithoutCash ? ' Das gilt ebenso für „Alle Funktionen“, solange keine TSE aktiv ist.' : ''} Es gilt:`
        : 'Alle Funktionen ohne aktive TSE. OpenEOS nimmt nur Karte und Online-Zahlungen an; Bargeld und Wertmarken sind technisch gesperrt, bis die Cloud-TSE aktiv ist. Die Herstellerbescheinigung für den Zeitraum ohne aktive TSE liegt bei. Es gilt:',
    );
    blocks.push({
      kind: 'bullets',
      items: [
        [
          'Positivliste der Zahlarten: Karte über ',
          fill('SumUp-Kartenleser / externes Terminal'),
          ', Online-Zahlung über ',
          fill('SumUp Online / Google Pay / Apple Pay'),
          '. Andere Zahlarten weist OpenEOS serverseitig ab.',
        ],
        [
          'Technische Sperre: Bargeld lässt sich ohne aktive Cloud-TSE in keiner Betriebsart einschalten; der Server prüft das bei jeder Barzahlung. Die Betriebsart ändern dürfen nur Admins der Organisation',
          adminNames ? ` (${adminNames})` : '',
          '; jeder Wechsel wird mit Zeit und Person protokolliert.',
        ],
        [
          'Keine Wertmarken, Gutscheine, Guthabenkarten oder Kundenkonten als Zahlung, weder in OpenEOS noch am selben Stand außerhalb von OpenEOS.',
        ],
        [
          'Trennung von anderen Kassen: Die OpenEOS-Kasse hat eine eigene Kassen-ID. Weitere Kassen beim Fest: ',
          fill('keine / Beschreibung'),
          '.',
        ],
        [
          'Abgleich mit den Abrechnungen des Zahlungsdienstleisters: ',
          fill('wöchentlich / nach jeder Veranstaltung'),
          ' durch ',
          fill('Name'),
          ', anhand des Bestellexports mit Zahlungs- und Erstattungsreferenz.',
        ],
        [
          'Erstattungen nur auf das ursprüngliche Zahlungsmittel, keine Barerstattung.',
        ],
      ],
    });
  }
  if (modes.has('full') && (input.cashAllowed || hasTse)) {
    p(
      'Alle Funktionen (mit Cloud-TSE). OpenEOS nimmt Bargeld, Karte und Online-Zahlungen an. Jeder Vorgang wird mit der Cloud-TSE abgesichert, auch Online-Zahlungen, Bestellungen vor dem Küchenbon, Kassenbuch, Kellnerabrechnungen, Verkauf, Annahme und Rücktausch von Wertmarken (Abschnitt 13) und Trainingsbuchungen. Bargeld ist ohne aktive TSE technisch gesperrt.',
    );
  }
  p(
    'Testmodus. Testzahlungen im Testmodus („Bar (Test)“, „Karte (Test)“) sind Simulationen ohne Geld: Sie öffnen keine Kassenlade, stehen nicht im Kassenbuch und nicht im DSFinV-K-Export und werden mit den Testbestellungen beim Aktivieren der Veranstaltung gelöscht.',
  );
  blocks.push({ kind: 'h3', text: 'Verlauf der Betriebsart' });
  blocks.push({
    kind: 'table',
    columns: ['Zeitpunkt', 'Wechsel', 'Durch'],
    widths: [0.3, 0.45, 0.25],
    rows: o.operatingMode.history.length
      ? o.operatingMode.history.map((h) => [
          [formatDateTime(new Date(h.at), tz)],
          [
            `${h.eventName ?? 'Vorgabe'}: ${h.fromMode ? `${modeShortLabel(h.fromMode)} zu ` : 'angelegt mit '}${modeShortLabel(h.toMode)}`,
          ],
          [h.bySupport ? 'OpenEOS-Support' : 'Organisation'],
        ])
      : [[['–'], [`seit Beginn ${modeShortLabel(defaultMode)}`], ['–']]],
  });

  // 5. Pfand
  h2('5. Pfand');
  p(
    'Pfand ist Teil des Entgelts und trägt den Steuersatz der Ware, für die es erhoben wird; die Rückgabe mindert Entgelt und Steuer zum selben Satz (Abschn. 10.1 Abs. 8 UStAE, § 17 UStG). In OpenEOS hat jede Pfandart einen festen Satz.',
  );
  const pfandTypes = input.pfand.types;
  blocks.push({
    kind: 'table',
    columns: ['Pfandart', 'Betrag', 'Steuersatz', 'Begründung'],
    widths: [0.3, 0.15, 0.15, 0.4],
    rows: pfandTypes.length
      ? pfandTypes.map((t) => [
          [`${t.name}${t.isActive ? '' : ' (inaktiv)'}`],
          [euro(t.amount)],
          [input.vatExempt ? '– (§ 19 UStG)' : percent(t.vatRate)],
          [fill('')],
        ])
      : [[['keine Pfandarten in OpenEOS angelegt'], ['–'], ['–'], ['–']]],
  });
  if (pfandTypes.length) {
    p(
      `Pfand berechnet OpenEOS ${
        [
          input.pfand.counterPickup ? 'an der Theke und bei Abholung' : null,
          input.pfand.tableService ? 'im Tischbetrieb' : null,
        ]
          .filter(Boolean)
          .join(' und ') || 'derzeit nicht automatisch'
      } (Einstellung der Organisation). Becher, die für Getränke mit unterschiedlichem Satz genutzt werden: `,
      fill('einheitlich 19 % bei Ausgabe und Rücknahme'),
      '.',
    );
    p(
      'Übergang: Pfand, das vor der Umstellung im November 2026 ohne Umsatzsteuer verkauft wurde (Altsaldo), mindert bei der Rückgabe keine Steuer. OpenEOS bucht Rückgaben zuerst gegen den Altsaldo (nicht steuerbar, DSFinV-K-Schlüssel 5), erst danach zum Satz der Pfandart. Offener Altsaldo zum ',
      fill('Datum'),
      ': ',
      fill('Betrag'),
      '.',
    );
    blocks.push({
      kind: 'choices',
      items: [
        { checked: false, runs: ['Der Altsaldo wird nach und nach abgebaut.'] },
        {
          checked: false,
          runs: [
            'Der Altsaldo wurde in Abstimmung mit der Steuerberatung zum ',
            fill('Datum'),
            ' einmalig nachversteuert.',
          ],
        },
        {
          checked: false,
          runs: [
            'Ein Saldierungsverfahren (Abschn. 10.1 Abs. 8 Satz 5 UStAE) wird nicht angewendet.',
          ],
        },
        {
          checked: false,
          runs: [
            'Ein Saldierungsverfahren wird angewendet, genehmigt am ',
            fill('Datum'),
            '.',
          ],
        },
      ],
    });
  }

  // 6. Trinkgeld
  h2('6. Trinkgeld');
  blocks.push({
    kind: 'bullets',
    items: [
      [
        'Trinkgeld an den Verein (alle ehrenamtlichen Helferinnen und Helfer): Es ist Entgelt (Abschn. 10.1 Abs. 5 UStAE) und wird als TrinkgeldAG mit dem Satz der Hauptleistung gebucht, bei gemischten Bons anteilig im Verhältnis der Nettoentgelte zu 19 % und 7 %. OpenEOS rechnet das automatisch.',
      ],
      [
        'Trinkgeld an Angestellte (TrinkgeldAN, § 3 Nr. 51 EStG): nur für Bedienungen mit dem Kennzeichen „Arbeitnehmer (Lohnkonto)“. ',
        input.waiters.employees.length
          ? `Laut OpenEOS gekennzeichnet: ${input.waiters.employees.join(', ')}.`
          : 'Laut OpenEOS ist keine Bedienung als Arbeitnehmer gekennzeichnet.',
        ' Ehrenamtliche sind keine Arbeitnehmer.',
      ],
      [
        'Trinkgeld ohne Bon (z. B. Trinkgeldglas): wird gezählt von ',
        fill('Name'),
        ' am ',
        fill('Ende jedes Festtags'),
        ', in das Kassenbuch des Vereins übernommen und versteuert ',
        fill(
          'pauschal mit 19 % / im Verhältnis der Tagesumsätze zu 19 % und 7 %',
        ),
        '.',
      ],
      [
        'Auszahlung von Kartentrinkgeld: nur an Angestellte, über OpenEOS mit eigenem TSE-gesichertem Beleg und unterschriebener Quittung. Bei Ehrenamtlichen bleibt das Kartentrinkgeld beim Verein und wird nicht ausgezahlt.',
      ],
    ],
  });

  // 7. Kellnerabrechnung
  h2('7. Kellnerabrechnung');
  if (input.waiters.active === 0) {
    blocks.push({
      kind: 'choices',
      items: [
        {
          checked: true,
          runs: [
            'Wir arbeiten ohne Bedienungsprofile (laut OpenEOS keine aktiven Bedienungen; Abschnitt entfällt).',
          ],
        },
      ],
    });
  } else {
    p(
      `Wir arbeiten mit Bedienungen (laut OpenEOS ${input.waiters.active} aktive Bedienungsprofile).`,
    );
    blocks.push({
      kind: 'bullets',
      items: [
        [
          'Jede Buchung ist der angemeldeten Bedienung zugeordnet (PIN an gemeinsamen Kassen bzw. feste Bedienung je Gerät).',
        ],
        [
          input.waiters.selfSettlement
            ? 'Wer abrechnet (Einstellung in OpenEOS): Bedienungen rechnen sich selbst ab; Schichtleitung und Admins können ebenfalls abrechnen.'
            : 'Wer abrechnet (Einstellung in OpenEOS): nur Schichtleitung und Admins.',
          ' Ablauf: Am Schichtende wird jede Bedienung in OpenEOS abgerechnet. Das Bargeld bleibt in der Schublade der Kasse; ',
          fill('beschreibe, wer wann zählt'),
          '. Offene Tische werden vorher übergeben oder mit Pflichtnotiz abgerechnet.',
        ],
        [
          'Absicherung: Mit Cloud-TSE ist jede Abrechnung ein TSE-gesicherter Vorgang mit Soll, gezähltem Ist und Differenz; die Abrechnung ist unveränderlich, ein Nachdruck trägt „Kopie“.',
        ],
        [
          'Differenzen: ',
          fill(
            'z. B. Differenzen bis [Betrag] werden als Kassendifferenz beim Kassensturz gebucht; größere klärt [Name] mit der Bedienung',
          ),
          '.',
        ],
        [
          'Live-Kassensturz: Bei einer Kassen-Nachschau zeigt der Live-Kassensturz in OpenEOS für jede Bedienung das Soll bar seit der letzten Abrechnung.',
        ],
        [
          'Kellnerabrechnungen werden ausschließlich elektronisch erzeugt und aufbewahrt.',
        ],
      ],
    });
  }

  // 8. Ausfallregel
  h2('8. Ausfallregel');
  blocks.push({
    kind: 'bullets',
    items: [
      [
        'Der Beleg wird erst ausgegeben (gedruckt oder digital), wenn die TSE den Vorgang abgeschlossen und signiert hat (AEAO zu § 146a Nr. 2.2.3.3, 2.5.2, 2.5.7).',
      ],
      [
        'Antwortet die TSE nicht innerhalb weniger Sekunden, gibt OpenEOS einen Ausfallbeleg mit dem Vermerk „TSE nicht erreichbar – Beleg ohne Signatur“ aus. Es wird weiter kassiert; die Belegpflicht bleibt (AEAO zu § 146a Nr. 1.14.2, 1.14.3).',
      ],
      [
        'Es wird nicht nachsigniert. Geht eine Signatur nach der Belegausgabe noch ein, bleibt der Beleg ein Ausfallbeleg; OpenEOS speichert die Signatur mit dem Vermerk „Signatur nach Belegausgabe“.',
      ],
      [
        'OpenEOS führt ein Ausfallprotokoll (Beginn, Ende, Grund) und benachrichtigt die Admins (AEAO zu § 146a Nr. 1.14.1). Die Ursache beheben wir unverzüglich (Nr. 1.14.4): ',
        fill(
          'z. B. Prüfung des Internetzugangs, Ersatz-Router, Rückmeldung an den Support',
        ),
        '.',
      ],
      [
        'Fällt die Internetverbindung ganz aus, nimmt OpenEOS keine Zahlungen an; es wird ',
        fill(
          'nicht kassiert / mit offener Ladenkasse nach Kassenanweisung weiterkassiert',
        ),
        '.',
      ],
    ],
  });
  p(
    'Ausfallstatistik (aus dem Ausfallprotokoll von OpenEOS, jährlich fortschreiben):',
  );
  blocks.push({
    kind: 'table',
    columns: ['Jahr', 'Anzahl Ausfälle', 'Dauer gesamt', 'Häufigster Grund'],
    widths: [0.2, 0.2, 0.25, 0.35],
    rows: o.outages.byYear.length
      ? o.outages.byYear.map((y) => [
          [String(y.year)],
          [String(y.count)],
          [durationLabel(y.durationMinutes)],
          [y.topReason ?? '–'],
        ])
      : [
          [
            [day(input.dataAsOf).slice(-4)],
            ['0'],
            ['–'],
            ['keine Ausfälle protokolliert'],
          ],
        ],
  });

  // 9. Wechselgeld
  h2('9. Wechselgeld, Geldtransit und Kassensturz');
  if (!modes.has('full')) {
    note(
      'Nur mit Bargeld – in den aktuellen Betriebsarten erfasst OpenEOS kein Bargeld; der Abschnitt entfällt, solange das so bleibt.',
    );
  } else {
    blocks.push({
      kind: 'bullets',
      items: [
        [
          'Anfangsbestand ist nur das Bargeld, das bei der Eröffnung schon in der Kasse liegt (Restbestand aus dem letzten Kassensturz).',
        ],
        [
          'Wechselgeld aus der Vereinskasse wird als Geldtransit „Wechselgeld aus Vereinskasse“ gebucht, das Abschöpfen an die Vereinskasse als Geldtransit „Abschöpfung an Vereinskasse“. Eine Privateinlage gibt es beim Verein nicht.',
        ],
        [
          'Gegenbeleg ist das Kassenbuch des Schatzmeisters: Jede Ausgabe von Wechselgeld und jede Rückgabe steht dort mit demselben Betrag und Datum.',
        ],
      ],
    });
    note('Vom Verein festzulegen: Bargeldhandling und Kassensturz.');
    p(
      'Ablauf am Festtag: ',
      fill('Wechselgeld je Kasse, wer es ausgibt, wann abgeschöpft wird'),
      '. Kassensturz: ',
      fill(
        'wann (z. B. Schichtende, Tagesende), wer zählt, wer gegenzeichnet, Umgang mit Differenzen',
      ),
      '. Verwahrung: ',
      fill('wo das Geld bis zur Einzahlung verwahrt wird'),
      '.',
    );
  }

  // 10. Belegausgabe
  h2('10. Belegausgabe');
  const printing = input.receiptPrinting?.enabled === true;
  blocks.push({
    kind: 'choices',
    items: [
      {
        checked: true,
        runs: [
          'QR-Code zum Abruf als PDF/PNG – erscheint nach jeder Zahlung immer (AEAO zu § 146a Nr. 2.5.3, 2.5.6).',
        ],
      },
      {
        checked: printing,
        runs: [
          printing
            ? `gedruckt – automatischer Belegdruck eingeschaltet (${input.receiptPrinting?.trigger === 'order_completed' ? 'bei Abschluss der Bestellung' : input.receiptPrinting?.trigger === 'manual' ? 'auf Knopfdruck' : 'nach Zahlungseingang'})`
            : 'gedruckt (automatischer Belegdruck derzeit aus; Druck auf Wunsch)',
        ],
      },
      {
        checked: false,
        runs: ['per E-Mail (an der Kasse auf Wunsch des Gastes)'],
      },
    ],
  });
  blocks.push({
    kind: 'bullets',
    items: [
      [
        '„Kein Beleg“ wählt das Personal nur, nachdem der Beleg erstellt und angeboten wurde – gedruckt oder als QR-Code angezeigt (Nr. 2.5.8). Die bloße Anzeige ohne Möglichkeit zur Entgegennahme reicht nicht (Nr. 2.5.4).',
      ],
      ['E-Mail-Adressen werden nur für den Versand verwendet.'],
      ['Nachdrucke tragen „NACHDRUCK“ und dieselben TSE-Angaben.'],
    ],
  });

  // 11. Bestellungen
  h2('11. Bestellungen und Küchenbons');
  p(
    'Mit Cloud-TSE wird jede Bestellung ohne sofortige Zahlung vor dem Küchenbon als Bestellung abgesichert; bei Sofortzahlung wird die Zahlung vor dem Küchenbon signiert. Es gibt keine Küchenbons ohne TSE-Spur. Der Kassenbon trägt den Bestellbeginn (DSFinV-K Tz. 2.7.3; AEAO zu § 146a Nr. 2.2.2).',
  );

  // 12. Online
  h2('12. Online-Bestellungen');
  blocks.push({
    kind: 'choices',
    items: [
      {
        checked: !input.onlineOrdering,
        runs: ['Wir nutzen keinen Online-Shop und keine QR-Bestellung.'],
      },
      {
        checked: input.onlineOrdering,
        runs: [
          'Wir nutzen ',
          input.onlineOrdering
            ? 'Online-Bestellungen (laut OpenEOS eingeschaltet): '
            : '',
          fill('Online-Shop / QR-Bestellung am Tisch'),
          '.',
        ],
      },
    ],
  });
  blocks.push({
    kind: 'bullets',
    items: [
      [
        'Mit Cloud-TSE: Jede Online-Zahlung wird beim Zahlungseingang mit der TSE signiert und steht im DSFinV-K-Export (Zahlart Zahlungsdienstleister). Erstattungen laufen als Erstattungsbeleg zurück an den Zahlungsdienstleister.',
      ],
      [
        'Ohne TSE: Online-Bestellungen werden nicht bar nachbezahlt oder bar erstattet; sie sind von jeder Kasse mit Bargeld getrennt.',
      ],
      [
        'Die Bestelldaten werden über den Bestellexport (mit Zahlungsreferenz) zehn Jahre aufbewahrt.',
      ],
    ],
  });

  // 13. Wertmarken
  h2('13. Gutscheine und Wertmarken');
  p(
    'Kostenlose Bons des Vereins (z. B. Helferbons, Freigetränke) werden in OpenEOS als Rabatt-Bon gebucht; sie sind ein Rabatt, keine Zahlart. Ausgegeben von ',
    fill('Name/Funktion'),
    ' an ',
    fill('Personenkreis'),
    '.',
  );
  if (input.tokens.length) {
    p(
      'Wir verkaufen Wertmarken in OpenEOS und nehmen sie dort als Zahlung an (Betriebsart „Alle Funktionen“ mit Cloud-TSE). Markentypen laut OpenEOS:',
    );
    blocks.push({
      kind: 'table',
      columns: [
        'Markentyp',
        'Nennwert',
        'Art',
        'Rücktausch',
        'Kennzeichnung der Marke',
      ],
      widths: [0.22, 0.13, 0.25, 0.14, 0.26],
      rows: input.tokens.map((t) => [
        [`${t.name}${t.isActive ? '' : ' (inaktiv)'}`],
        [euro(t.value)],
        [
          t.kind === 'single_purpose'
            ? `Einzweckgutschein${t.vatRate !== null ? ` ${percent(t.vatRate)}` : ''}`
            : 'Mehrzweckgutschein',
        ],
        [t.buybackAllowed ? 'ja' : 'nein'],
        [fill('z. B. gelber Chip mit Vereinslogo')],
      ]),
    });
    blocks.push({
      kind: 'bullets',
      items: [
        [
          'Ausgabe: Marken vor dem Fest vorhanden ',
          fill('Anzahl je Typ'),
          ', verwahrt von ',
          fill('Name'),
          '. Jeder Verkauf über OpenEOS ist ein TSE-gesicherter Beleg „WERTMARKEN – Verkauf“.',
        ],
        [
          'Einlösung an ',
          fill('Ständen / allen Kassen'),
          '. Wechselgeld in Marken gibt es nicht; eine Überzahlung wird nur nach Bestätigung als Trinkgeld gebucht.',
        ],
        [
          'Abgabe und Verwahrung: Angenommene Marken zählt ',
          fill('Name'),
          ' je Typ und verwahrt sie in ',
          fill('Ort'),
          '.',
        ],
        [
          'Rücktausch nur ',
          fill('Bedingungen, z. B. am Ende des Festes, am Infostand'),
          '; immer bar, mit TSE-gesichertem Beleg, den der Gast unterschreibt.',
        ],
        [
          'Kontrolle nach jeder Veranstaltung durch ',
          fill('Name'),
          ': Markenrücklauf je Typ gegen „Eingelöst“ im Bericht Wertmarken, Bestand vorher/nachher gegen „Verkauft“, Bargeld aus Markenverkauf und Rücktausch gegen den Kassensturz.',
        ],
      ],
    });
  } else {
    blocks.push({
      kind: 'choices',
      items: [
        {
          checked: false,
          runs: ['Wir verkaufen keine Wertmarken oder Gutscheine.'],
        },
        {
          checked: false,
          runs: [
            'Wir verkaufen Wertmarken außerhalb von OpenEOS: Ausgabe durch ',
            fill('Stelle'),
            ', Einlösung an ',
            fill('Ständen'),
            ', Rücktausch ',
            fill('ja/nein, wie'),
            ', Restmarken ',
            fill('Umgang'),
            '.',
          ],
        },
      ],
    });
    note('In OpenEOS sind keine Wertmarken angelegt.');
  }

  // 14. Umsatzsteuer
  h2('14. Umsatzsteuerstatus');
  blocks.push({
    kind: 'choices',
    items: [
      {
        checked: input.vatExempt,
        runs: [
          'Kleinunternehmer nach § 19 UStG: Alle Umsätze stehen im DSFinV-K-Export mit USt-Schlüssel 6; Belege tragen den Hinweis „Steuerfrei nach § 19 Abs. 1 UStG (Kleinunternehmer)“. Die Umsatzgrenzen überwacht ',
          fill('Name'),
          '.',
        ],
      },
      {
        checked: !input.vatExempt,
        runs: [
          'Umsatzsteuerpflichtig: Umsätze mit 19 % (Schlüssel 1) und 7 % (Schlüssel 2).',
        ],
      },
    ],
  });
  note(
    'Stand laut Einstellung der Organisation in OpenEOS. Ein Wechsel läuft über „Steuerstatus ändern“: erst Kassenabschluss, dann Stammdatenwechsel.',
  );

  // 15. Aufbewahrung
  h2('15. Aufbewahrung');
  p('Einheitlich zehn Jahre (§ 147 Abs. 1 Nr. 1, Abs. 3 AO):');
  blocks.push({
    kind: 'bullets',
    items: [
      ['DSFinV-K-Exporte und Kassenabschlüsse,'],
      [
        'TSE-Exporte (TAR), auch die Abschlussexporte stillgelegter TSEs (AEAO zu § 146a Nr. 1.15.2),',
      ],
      ['Trainingsbuchungen und Daten zu TSE-Ausfällen,'],
      ['Kellnerabrechnungen, Kassenbuch und Bestelldaten,'],
      [
        'unterschriebene Rücktauschbelege für Wertmarken und die Zählprotokolle des Markenrücklaufs,',
      ],
      ['diese Verfahrensdokumentation in allen Fassungen mit Anlagen.'],
    ],
  });
  p(
    input.archive
      ? 'OpenEOS bewahrt die Kassendaten zehn Jahre auf; TSE-Exporte, DSFinV-K-Exporte und Übertragungsprotokolle liegen zusätzlich in einem revisionssicheren Langzeitarchiv des Anbieters in Deutschland. '
      : 'OpenEOS bewahrt die Kassendaten zehn Jahre auf. ',
    'Digitale Belege, die ein Gast nie abgerufen hat, werden nicht als Bild aufbewahrt; sie lassen sich aus den gespeicherten Daten inhaltsgleich neu erzeugen. Gelöscht wird erst nach Ablauf der Frist; eine Ablaufhemmung nach § 147 Abs. 3 AO beachten wir.',
  );

  // 16. Export
  h2('16. Datensicherung und Export');
  blocks.push({
    kind: 'bullets',
    items: [
      [
        'OpenEOS speichert die Daten beim Anbieter und holt die TSE-Daten jede Nacht ab.',
      ],
      [
        'Zusätzlich lädt ',
        fill('Name'),
        ' nach jeder Veranstaltung herunter und legt ab unter ',
        fill('Ablageort, z. B. Vereinslaufwerk, verschlüsselter USB-Stick'),
        ': die Nachschau-Mappe aus OpenEOS (DSFinV-K-Export, TSE-Export, Übertragungsprotokolle, Verläufe).',
      ],
      [
        'Die Prüfsummen (SHA-256) der Exporte werden mit abgelegt (Datei SHA256SUMS.txt in der Mappe).',
      ],
      [
        'Bei einer Kassen-Nachschau (§ 146b AO) übergeben wir DSFinV-K- und TSE-Export für den gewünschten Zeitraum; die Übersicht auf der Seite Cloud-TSE in OpenEOS zeigt Kassen-ID, TSE und Betriebsstätten auf einen Blick.',
      ],
    ],
  });

  // 17. Kassenanweisung
  h2('17. Kassenanweisung');
  note(
    'Vom Verein festzulegen: die Anweisung für alle, die an der Kasse arbeiten. Sie liegt der VD als Anlage bei.',
  );
  blocks.push({
    kind: 'table',
    columns: ['Punkt', 'Regel des Vereins'],
    widths: [0.35, 0.65],
    rows: [
      [['Anmelden an der Kasse'], [fill('PIN, Gerät, wer darf kassieren')]],
      [['Beleg anbieten'], [fill('immer QR-Code zeigen, Druck auf Wunsch')]],
      [['Storno und Erstattung'], [fill('nur Schichtleitung, mit Begründung')]],
      [
        ['Kassenlade, Wechselgeld, Abschöpfen'],
        [fill('wer, wann, wie dokumentiert')],
      ],
      [
        ['TSE- oder Internetausfall'],
        [fill('Ausfallbeleg ausgeben, Schichtleitung informieren')],
      ],
      [
        ['Kassen-Nachschau'],
        [
          fill(
            'Prüfer an Ansprechpartner verweisen, Nachschau-Mappe bereitstellen',
          ),
        ],
      ],
    ],
  });

  // Anlagen
  h2('18. Anlagen');
  blocks.push({
    kind: 'bullets',
    items: [
      ['Herstellerbescheinigung (für Zeiträume ohne aktive TSE)'],
      ['Verlauf der Betriebsarten (aus OpenEOS)'],
      ['Ausfallprotokoll der Cloud-TSE (aus OpenEOS)'],
      ['Übertragungsprotokolle der Mitteilungen an das Finanzamt'],
      ['Kassenanweisung (Abschnitt 17)'],
    ],
  });

  // Aenderungshistorie
  h2('19. Änderungshistorie');
  blocks.push({
    kind: 'table',
    columns: ['Fassung', 'Datum', 'Änderung', 'Wer'],
    widths: [0.12, 0.18, 0.5, 0.2],
    rows: [
      [
        ['1'],
        [fill('Datum')],
        ['Erstfassung (Vorlage aus OpenEOS)'],
        [fill('Name')],
      ],
      [[fill('')], [fill('')], [fill('')], [fill('')]],
      [[fill('')], [fill('')], [fill('')], [fill('')]],
      [[fill('')], [fill('')], [fill('')], [fill('')]],
    ],
  });

  h2('Bestätigung');
  p(
    `Die Verfahrensdokumentation wurde geprüft, ergänzt und gilt für ${name} ab dem unten genannten Datum.`,
  );
  blocks.push({ kind: 'signature' });

  const generated = formatDate(input.generatedAt, tz);
  const asOf = formatDateTime(input.dataAsOf, tz);
  return {
    title: `${name} – Verfahrensdokumentation der Kasse`,
    subtitle: `Vorausgefüllt aus OpenEOS · Kassen-ID ${o.register.clientId}`,
    header: `Vorlage – erstellt mit OpenEOS am ${generated}, Stand der Daten ${asOf}`,
    footer: 'Keine Steuerberatung – bitte prüfen, ergänzen und unterschreiben',
    legend:
      'Farbig in eckigen Klammern gesetzte Felder ergänzt ihr selbst. Angekreuzte Kästchen und alle übrigen Angaben stammen aus OpenEOS (Stand der Daten oben). Streicht, was für euch nicht gilt.',
    blocks,
    meta: { organization: name, operator: input.operator },
  };
}
