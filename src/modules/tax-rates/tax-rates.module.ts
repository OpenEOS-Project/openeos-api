import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { Organization } from '../../database/entities/organization.entity';
import { TaxRate } from '../../database/entities/tax-rate.entity';
import { TaxRatesController } from './tax-rates.controller';
import { TaxRatesService } from './tax-rates.service';

/** Haengt nur an der Datenbank, damit jedes Modul ihn importieren kann. */
@Module({
  imports: [TypeOrmModule.forFeature([TaxRate, Organization])],
  controllers: [TaxRatesController],
  providers: [TaxRatesService],
  exports: [TaxRatesService],
})
export class TaxRatesModule {}
