import { createHash } from 'crypto';
import { OrderItemStatus } from '../../database/entities';
import type { OrderItem } from '../../database/entities';
import { bestellungProcessData } from '../tse/tse-process-data';
import { snapshotItems } from '../tse/tse-signing.service';
import { buildClosing } from './dsfinvk-builder';
import { buildExportZip, mergeRows } from './dsfinvk-export';
import { parseCsv } from './dsfinvk-format';
import { validateZip } from './dsfinvk-validator';
import { readZip } from './dsfinvk-zip';
import {
  Sequence,
  VAT_LIABLE,
  closingInput,
  sale,
  type ItemSpec,
} from './testing/dsfinvk-fixtures';

/**
 * Abgewaehlte Zutaten („ohne Zitrone“) in TSE-Kopie und DSFinV-K.
 *
 * Golden-Werte: Die Hashes der Bestellung ohne abgewaehlte Zutaten wurden
 * mit dem Stand vor der Aenderung erzeugt — Exporte solcher Bestellungen
 * muessen Byte fuer Byte gleich bleiben.
 */

const SUPPLIER = { name: 'TSV Musterdorf e. V.', location: 'Musterdorf' };
const Z1 = new Date('2026-11-04T05:20:00Z');
const Z2 = new Date('2026-11-05T05:20:00Z');

function exportZip(items: ItemSpec[]): Buffer {
  // Fixe Zaehler, damit die Golden-Werte nicht von der Testreihenfolge
  // abhaengen (die Fixtures zaehlen modulweit hoch).
  const tx = {
    ...sale(new Sequence(), VAT_LIABLE, { items }),
    id: 'tx-1',
    transactionNumber: 1,
    signatureCounter: 100,
  };
  const rows = mergeRows([buildClosing(closingInput(1, Z1, [tx])).rows]);
  const zip = buildExportZip(rows, SUPPLIER, Z2);
  const result = validateZip(zip);
  expect(result.errors).toEqual([]);
  return zip;
}

function fileText(zip: Buffer, name: string): string {
  return readZip(zip)
    .find((e) => e.name === name)!
    .data.toString('utf8');
}

function rowsOf(zip: Buffer, file: string): Record<string, string>[] {
  const [header, ...records] = parseCsv(fileText(zip, file)).records;
  return records.map((r) =>
    Object.fromEntries(header.values.map((h, i) => [h, r.values[i]])),
  );
}

function hashes(zip: Buffer): Record<string, string> {
  return Object.fromEntries(
    readZip(zip)
      .filter((e) => e.name.endsWith('.csv'))
      .map((e) => [
        e.name,
        createHash('sha256').update(e.data).digest('hex').slice(0, 16),
      ]),
  );
}

const NORMAL: ItemSpec[] = [
  {
    name: 'Cola',
    quantity: 2,
    price: 3,
    rate: 19,
    options: [
      { group: 'Größe', option: '0,5 l', priceModifier: 1 },
      { group: 'Zutaten', option: 'Eis', priceModifier: 0 },
    ],
  },
  { name: 'Wasser', quantity: 1, price: 2, rate: 19 },
];

const WITH_EXCLUDED: ItemSpec[] = [
  {
    name: 'Cola',
    quantity: 2,
    price: 3,
    rate: 19,
    options: [
      { group: 'Größe', option: '0,5 l', priceModifier: 1 },
      { group: 'Zutaten', option: 'Eis', priceModifier: 0 },
      {
        group: 'Zutaten',
        option: 'Zitrone',
        priceModifier: 0,
        excluded: true,
      },
    ],
  },
  { name: 'Wasser', quantity: 1, price: 2, rate: 19 },
];

function orderItem(options: OrderItem['options']['selected']): OrderItem {
  return {
    id: 'item-1',
    productId: 'prod-cola',
    categoryId: 'cat-getraenke',
    categoryName: 'Getränke',
    productName: 'Cola',
    quantity: 2,
    unitPrice: 3,
    optionsPrice: 1,
    taxRate: 19,
    depositAmount: 0,
    depositTaxRate: null,
    status: OrderItemStatus.DELIVERED,
    options: { selected: options },
  } as unknown as OrderItem;
}

describe('excluded ingredients in TSE snapshot and DSFinV-K', () => {
  it('golden: export without excluded ingredients is byte-identical', () => {
    const zip = exportZip(NORMAL);
    expect(fileText(zip, 'subitems.csv')).toBe(
      [
        'Z_KASSE_ID;Z_ERSTELLUNG;Z_NR;BON_ID;POS_ZEILE;ZI_ART_NR;ZI_GTIN;ZI_NAME;ZI_WARENGR_ID;ZI_WARENGR;ZI_MENGE;ZI_FAKTOR;ZI_EINHEIT;ZI_UST_SCHLUESSEL;ZI_BASISPREIS_BRUTTO;ZI_BASISPREIS_NETTO;ZI_BASISPREIS_UST',
        '"OEOS-05E0C31E9B3A";"2026-11-04T06:20:00+01:00";1;"1";"1";"";"";"Größe: 0,5 l";"";"";2,000;1,000;"Stück";1;1,00;0,84;0,16',
        '"OEOS-05E0C31E9B3A";"2026-11-04T06:20:00+01:00";1;"1";"1";"";"";"Zutaten: Eis";"";"";2,000;1,000;"Stück";1;0,00;0,00;0,00',
        '',
      ].join('\r\n'),
    );
    expect(hashes(zip)).toEqual(GOLDEN_NORMAL);
  });

  it('excluded ingredient: "ohne Zitrone" without price in Bonpos_Zusatzinfo', () => {
    const zip = exportZip(WITH_EXCLUDED);
    expect(
      rowsOf(zip, 'subitems.csv').map((r) => [
        r.POS_ZEILE,
        r.ZI_NAME,
        r.ZI_MENGE,
        r.ZI_BASISPREIS_BRUTTO,
        r.ZI_BASISPREIS_NETTO,
        r.ZI_BASISPREIS_UST,
      ]),
    ).toEqual([
      ['1', 'Größe: 0,5 l', '2,000', '1,00', '0,84', '0,16'],
      ['1', 'Zutaten: Eis', '2,000', '0,00', '0,00', '0,00'],
      ['1', 'ohne Zitrone', '2,000', '0,00', '0,00', '0,00'],
    ]);
    // Alle anderen Dateien bleiben wie ohne die abgewaehlte Zutat.
    const normal = hashes(exportZip(NORMAL));
    const excluded = hashes(zip);
    delete normal['subitems.csv'];
    delete excluded['subitems.csv'];
    expect(excluded).toEqual(normal);
  });

  it('excluded flag with a stray surcharge is still exported without price', () => {
    const zip = exportZip([
      {
        name: 'Burger',
        quantity: 1,
        price: 8,
        rate: 7,
        options: [
          { group: 'Zutaten', option: 'Zwiebeln', priceModifier: 0.5 },
        ].map((o) => ({ ...o, excluded: true })),
      },
    ]);
    expect(
      rowsOf(zip, 'subitems.csv').map((r) => [
        r.ZI_NAME,
        r.ZI_BASISPREIS_BRUTTO,
      ]),
    ).toEqual([['ohne Zwiebeln', '0,00']]);
  });

  it('TSE snapshot: options unchanged without excluded, flag kept when excluded', () => {
    const normal = [
      { group: 'Größe', option: '0,5 l', priceModifier: 1 },
      { group: 'Zutaten', option: 'Eis', priceModifier: 0 },
    ];
    expect(JSON.stringify(snapshotItems([orderItem(normal)]))).toBe(
      '[{"id":"item-1","name":"Cola","quantity":2,"unitPrice":4,"taxRate":19,"deposit":0,"productId":"prod-cola","categoryId":"cat-getraenke","categoryName":"Getränke","options":[{"group":"Größe","option":"0,5 l","priceModifier":1},{"group":"Zutaten","option":"Eis","priceModifier":0}]}]',
    );
    // `excluded: false` (falls je gespeichert) erzeugt keine neue Eigenschaft.
    expect(
      JSON.stringify(
        snapshotItems([
          orderItem(normal.map((o) => ({ ...o, excluded: false }))),
        ]),
      ),
    ).toBe(JSON.stringify(snapshotItems([orderItem(normal)])));
    const [item] = snapshotItems([
      orderItem([
        ...normal,
        {
          group: 'Zutaten',
          option: 'Zitrone',
          priceModifier: 0,
          excluded: true,
        },
      ]),
    ]);
    expect(item.options).toEqual([
      { group: 'Größe', option: '0,5 l', priceModifier: 1 },
      { group: 'Zutaten', option: 'Eis', priceModifier: 0 },
      {
        group: 'Zutaten',
        option: 'Zitrone',
        priceModifier: 0,
        excluded: true,
      },
    ]);
  });

  it('TSE processData (Bestellung-V1) carries no options at all', () => {
    // Prozessdaten enthalten nur Menge, Artikelname und Stueckpreis; Optionen
    // (auch abgewaehlte Zutaten) sind nicht Teil der signierten Daten.
    expect(
      bestellungProcessData([{ quantity: 2, name: 'Cola', unitCents: 400 }]),
    ).toBe('2;"Cola";4.00');
  });
});

const GOLDEN_NORMAL: Record<string, string> = {
  'cashpointclosing.csv': '92b9bf2437ee3320',
  'location.csv': '786a7c6e67dc672f',
  'cashregister.csv': '987eccb14ec54dfe',
  'slaves.csv': '65427178bb6af3cb',
  'pa.csv': 'f7f849cf5af73d16',
  'tse.csv': 'cb6bc99f05f27ca4',
  'vat.csv': '15223d8c765e3aed',
  'businesscases.csv': 'eba37980aed5bf11',
  'payment.csv': 'ea71c4b6e5474091',
  'cash_per_currency.csv': '0788f77bf994525a',
  'transactions.csv': '834d8daa45c28074',
  'datapayment.csv': '74a6b459dc90a427',
  'lines.csv': 'a0f046b8e39fd6dc',
  'itemamounts.csv': '4e5506b7bf791f39',
  'subitems.csv': 'cd10b373f2a63cd3',
  'transactions_tse.csv': '93c609b8da5d3521',
  'transactions_vat.csv': '0bab7de555160733',
  'lines_vat.csv': '9a72255b53b29ef1',
  'allocation_groups.csv': 'f9e0dd2649d7b6ea',
  'references.csv': 'd5dd9040d298fde9',
};
