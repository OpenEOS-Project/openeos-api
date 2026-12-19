import { Body, Controller, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/public.decorator';
import { ContactService } from './contact.service';
import { CreateContactRequestDto } from './dto';
import { SaasOnly } from '../../common/decorators/saas-only.decorator';

@ApiTags('Contact')
@SaasOnly()
@Controller('public/contact')
@Public()
export class ContactController {
  constructor(private readonly contactService: ContactService) {}

  @Post()
  @Throttle({ default: { limit: 5, ttl: 3600000 } })
  @ApiOperation({
    summary:
      'Demo-/Kontaktanfrage von der Marketing-Website (nicht authentifiziert)',
    description:
      'Antwortet immer gleich. Der Absender bekommt eine knappe Eingangsbestätigung ohne Inhalte aus dem Formular (nur die Art der Anfrage), begrenzt je Adresse und IP.',
  })
  async submit(@Body() dto: CreateContactRequestDto, @Req() req: Request) {
    const data = await this.contactService.submit(dto, { ip: req.ip });
    return { data };
  }
}
