import { Global, Logger, Module } from '@nestjs/common';

import { ZammadClient } from './zammad.client';
import { ZAMMAD_CONFIG, zammadConfigFromEnv } from './zammad.config';

/**
 * Connection to the Zammad ticket system. Without `ZAMMAD_URL` and
 * `ZAMMAD_TOKEN` the client is disabled and support works as before
 * (chat in OpenEOS, mails to the support address).
 */
@Global()
@Module({
  providers: [
    {
      provide: ZAMMAD_CONFIG,
      useFactory: () => {
        const config = zammadConfigFromEnv();
        if (config.enabled) {
          new Logger('ZammadModule').log(
            `Support requests go to Zammad (group "${config.group}")`,
          );
        } else if (process.env.ZAMMAD_URL || process.env.ZAMMAD_TOKEN) {
          new Logger('ZammadModule').warn(
            'ZAMMAD_URL and ZAMMAD_TOKEN must both be set — Zammad stays off',
          );
        }
        return config;
      },
    },
    ZammadClient,
  ],
  exports: [ZAMMAD_CONFIG, ZammadClient],
})
export class ZammadModule {}
