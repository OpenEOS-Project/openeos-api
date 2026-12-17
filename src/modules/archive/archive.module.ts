import { Global, Module } from '@nestjs/common';

import { ArchiveConfig } from './archive.config.service';
import { ArchiveService } from './archive.service';

/**
 * Long-term archive in S3-compatible object storage (docs/archive.md).
 * Global so the TSE export, DSFinV-K and Kassenmeldung services can read
 * archived files without importing each other. Off without `ARCHIVE_S3_*`.
 */
@Global()
@Module({
  providers: [ArchiveConfig, ArchiveService],
  exports: [ArchiveService],
})
export class ArchiveModule {}
