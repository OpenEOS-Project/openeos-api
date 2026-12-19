import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';

import { Public } from '../../common/decorators';
import { CHANGELOG, versionFuer } from './changelog.data';
import type { ChangelogEintragMitVersion } from './changelog.types';

/**
 * Die Änderungsliste, öffentlich.
 *
 * Öffentlich, weil die Marketing-Website sie ebenso braucht wie die
 * angemeldete Oberfläche — und weil nichts darin geheim ist. Eine zweite
 * gepflegte Liste im Frontend wäre binnen weniger Wochen von dieser
 * abgewichen.
 */
@ApiTags('Changelog')
@Controller('public/changelog')
export class ChangelogController {
  @Public()
  @Get()
  @ApiOperation({
    summary: 'What changed, newest first',
    description:
      'Entries are plain-language and bilingual. `since` returns only what is ' +
      'newer than that date — the signed-in app uses it to show a user what ' +
      'arrived since their last visit. Every entry carries `version` and ' +
      '`versionType`: up to 2.0 (2026-12-18) these are the old release ' +
      'numbers (`"2.0"`, `"legacy"`); since then OpenEOS ships as a rolling ' +
      'release and the label is the date of the entry (`"2026.12.19"`, ' +
      '`"date"`, matching git tag `v2026.12.19` and image tag `:2026.12.19`). ' +
      '`latestVersion`/`latestVersionType` describe the newest entry the same ' +
      'way, for the website badge.',
  })
  @ApiQuery({ name: 'since', required: false, description: 'JJJJ-MM-TT' })
  list(@Query('since') since?: string) {
    /* Reiner Zeichenkettenvergleich: bei JJJJ-MM-TT entspricht die
       alphabetische Ordnung der zeitlichen, und ein ungueltiges Datum
       filtert damit nichts weg statt alles. */
    const gefiltert = since
      ? CHANGELOG.filter((e) => e.datum > since)
      : CHANGELOG;

    const eintraege: ChangelogEintragMitVersion[] = gefiltert.map((e) => ({
      ...e,
      ...versionFuer(e.datum),
    }));

    const neuestesDatum = CHANGELOG[0]?.datum ?? null;
    const neuesteVersion = neuestesDatum
      ? versionFuer(neuestesDatum)
      : { version: null, versionType: null };

    return {
      data: {
        entries: eintraege,
        /** Neuester Stand insgesamt — der Client merkt sich diesen Wert. */
        latest: neuestesDatum,
        /** Dieselbe Veroeffentlichung als Kennung, fuer das Badge der
            Website: '2.0' (legacy) oder '2026.12.19' (date). */
        latestVersion: neuesteVersion.version,
        latestVersionType: neuesteVersion.versionType,
      },
    };
  }
}
