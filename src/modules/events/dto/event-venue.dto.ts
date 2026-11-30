import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

/**
 * Abweichender Festort einer Veranstaltung (Betriebsstaette fuer die
 * Mitteilung nach § 146a Abs. 4 AO). `null` = an der Anschrift der
 * Organisation.
 */
export class EventVenueDto {
  @ApiProperty({ example: 'Festplatz am See' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name: string;

  @ApiProperty({ example: 'Seeweg 3' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  street: string;

  @ApiProperty({ example: '12345' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(10)
  zip: string;

  @ApiProperty({ example: 'Musterstadt' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  city: string;
}
