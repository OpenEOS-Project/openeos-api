import {
  isValidWIdNr,
  isWellFormedGermanTaxNumber,
  normalizeWIdNr,
  parseGermanTaxNumber,
  stateOfFederalTaxNumber,
} from './german-tax-number';

describe('German tax number (Steuernummer)', () => {
  it.each([
    // Land, Laenderformat, erwartetes ELSTER-Format
    ['BW', '93/815/08152', '2893081508152'],
    ['BY', '181/815/08155', '9181081508155'],
    ['BE', '21/815/08150', '1121081508150'],
    ['BB', '048/815/08155', '3048081508155'],
    ['HB', '75 815 08152', '2475081508152'],
    ['HH', '02/815/08156', '2202081508156'],
    ['HE', '013 815 08153', '2613081508153'],
    ['MV', '079/815/08151', '4079081508151'],
    ['NI', '24/815/08151', '2324081508151'],
    ['NW', '133/8150/8159', '5133081508159'],
    ['RP', '22/815/08154', '2722081508154'],
    ['SL', '010/815/08182', '1010081508182'],
    ['SL', '10/815/08182', '1010081508182'],
    ['SN', '201/123/12340', '3201012312340'],
    ['ST', '101/815/08154', '3101081508154'],
    ['SH', '29 815 08158', '2129081508158'],
    ['TH', '151/815/08156', '4151081508156'],
  ])('%s: %s → %s', (state, regional, federal) => {
    const parsed = parseGermanTaxNumber(regional, state);
    expect(parsed).toMatchObject({
      valid: true,
      format: 'regional',
      state,
      federal,
      taxOffice: federal.slice(0, 4),
      problem: null,
    });
    // Rueckweg: das 13-stellige Format ergibt dasselbe Land (SL zweimal).
    expect(stateOfFederalTaxNumber(federal)).toBe(state);
    expect(parseGermanTaxNumber(federal)).toMatchObject({
      valid: true,
      format: 'federal',
      state,
      federal,
    });
  });

  it('derives the state from the 13-digit format, ignoring a different given state', () => {
    expect(parseGermanTaxNumber('9181081508155', 'NW')).toMatchObject({
      valid: true,
      state: 'BY',
    });
    expect(parseGermanTaxNumber('5133 0815 08159').state).toBe('NW');
  });

  it('rejects 13-digit numbers without the 0 after the tax office or with an unknown prefix', () => {
    expect(parseGermanTaxNumber('4151181508156')).toMatchObject({
      valid: false,
      problem: 'format',
    });
    expect(parseGermanTaxNumber('1234081508156').valid).toBe(false);
    expect(parseGermanTaxNumber('6123081508156').valid).toBe(false);
  });

  it('needs the state for the regional format (ambiguous)', () => {
    expect(parseGermanTaxNumber('12/345/67890')).toMatchObject({
      valid: false,
      format: 'regional',
      problem: 'state_required',
      federal: null,
    });
  });

  it('reports a regional number that does not fit the given state', () => {
    // 10 Stellen in Bayern (11 noetig); Sachsen beginnt mit 2.
    expect(parseGermanTaxNumber('12/345/67890', 'BY').problem).toBe(
      'state_mismatch',
    );
    expect(parseGermanTaxNumber('101/123/12340', 'SN').problem).toBe(
      'state_mismatch',
    );
    expect(parseGermanTaxNumber('101/123/12340', 'ST').valid).toBe(true);
  });

  it('rejects wrong lengths and characters', () => {
    for (const bad of [
      '',
      '123456789',
      '123456789012',
      '12345678901234',
      'DE123456789',
      '12/345/6789a',
    ]) {
      expect(parseGermanTaxNumber(bad, 'BY')).toMatchObject({
        valid: false,
        problem: 'format',
      });
      expect(isWellFormedGermanTaxNumber(bad)).toBe(false);
    }
  });

  it('well-formed check without state: 10/11-digit regional or known 13-digit', () => {
    expect(isWellFormedGermanTaxNumber('12/345/67890')).toBe(true);
    expect(isWellFormedGermanTaxNumber('181/815/08155')).toBe(true);
    expect(isWellFormedGermanTaxNumber('2893081508152')).toBe(true);
    // 11 Stellen mit beliebiger erster Ziffer passen immer zu BY/NW (FFF).
    expect(isWellFormedGermanTaxNumber('301/815/08155')).toBe(true);
  });
});

describe('W-IdNr. (§ 139c AO)', () => {
  it('accepts DE + 9 digits + "-" + 5 digits', () => {
    expect(isValidWIdNr('DE123456789-00001')).toBe(true);
    expect(isValidWIdNr(' de123456789-00001 ')).toBe(true);
    expect(normalizeWIdNr(' de 123456789-00001')).toBe('DE123456789-00001');
  });

  it('rejects other formats', () => {
    for (const bad of [
      'DE123456789',
      'DE12345678-00001',
      'DE123456789-0001',
      'AT123456789-00001',
      'DE123456789_00001',
    ]) {
      expect(isValidWIdNr(bad)).toBe(false);
    }
  });
});
