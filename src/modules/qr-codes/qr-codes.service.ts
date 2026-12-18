import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import { toDataURL as qrToDataUrl, toString as qrToString } from 'qrcode';
import {
  DiningTable,
  QrCode,
  User,
  UserOrganization,
} from '../../database/entities';
import { QrCodeType } from '../../database/entities/qr-code.entity';
import { OrganizationRole } from '../../database/entities/user-organization.entity';
import { ErrorCodes, ErrorReasons } from '../../common/constants/error-codes';
import {
  assertReferencesInOrganization,
  withoutForeignEvent,
} from '../../common/utils/organization-references';
import {
  PaginationDto,
  PaginatedResult,
  createPaginatedResult,
} from '../../common/dto/pagination.dto';
import { CreateQrCodeDto, UpdateQrCodeDto, BulkCreateQrCodesDto } from './dto';
import { findTableIdByLabel } from '../tables/table-lookup';
import { generateQrToken, qrScanUrl } from './qr-table-code';

/** QR-Code mit der Adresse, die er kodiert (fuer Vorschau und Druckbogen). */
export type QrCodeView = QrCode & { scanUrl: string };

function withScanUrl(qrCode: QrCode): QrCodeView {
  return Object.assign(qrCode, { scanUrl: qrScanUrl(qrCode.code) });
}

@Injectable()
export class QrCodesService {
  private readonly logger = new Logger(QrCodesService.name);

  constructor(
    @InjectRepository(QrCode)
    private readonly qrCodeRepository: Repository<QrCode>,
    @InjectRepository(UserOrganization)
    private readonly userOrganizationRepository: Repository<UserOrganization>,
  ) {}

  async create(
    organizationId: string,
    createDto: CreateQrCodeDto,
    user: User,
  ): Promise<QrCode> {
    await this.checkPermission(organizationId, user.id, 'events');
    await this.assertEvent(organizationId, createDto.eventId);

    let tableId: string | null = null;
    let tableNumber = createDto.tableNumber?.trim() || null;
    if (createDto.type === QrCodeType.TABLE) {
      if (createDto.tableId) {
        const [table] = await this.loadTables(organizationId, [
          createDto.tableId,
        ]);
        tableId = table.id;
        tableNumber = table.label;
      } else if (tableNumber) {
        tableId = await findTableIdByLabel(
          this.qrCodeRepository.manager,
          organizationId,
          tableNumber,
        );
      } else {
        throw new BadRequestException({
          code: ErrorCodes.VALIDATION_ERROR,
          reason: ErrorReasons.TABLE_REQUIRED,
          message: 'Für einen Tisch-QR-Code brauchst du einen Tisch',
        });
      }
    }

    const qrCode = this.qrCodeRepository.create({
      organizationId,
      eventId: createDto.eventId || null,
      code: generateQrToken(),
      type: createDto.type,
      tableId,
      tableNumber,
      name: createDto.name || (tableNumber ? `Tisch ${tableNumber}` : null),
      isActive: true,
      scanCount: 0,
    });

    await this.qrCodeRepository.save(qrCode);
    this.logger.log(`QR code created: ${qrCode.code} (${qrCode.id})`);

    return withScanUrl(qrCode);
  }

  /** Aktive Tische der Organisation; ein fremder/geloeschter Tisch → 404. */
  private async loadTables(
    organizationId: string,
    tableIds: string[],
  ): Promise<DiningTable[]> {
    const unique = [...new Set(tableIds)];
    const tables = unique.length
      ? await this.qrCodeRepository.manager.getRepository(DiningTable).find({
          where: { id: In(unique), organizationId },
          order: { sortOrder: 'ASC', label: 'ASC' },
        })
      : [];
    if (tables.length !== unique.length || tables.some((t) => !t.isActive)) {
      throw new NotFoundException({
        code: ErrorCodes.NOT_FOUND,
        reason: ErrorReasons.TABLE_NOT_FOUND,
        message: 'Mindestens einen dieser Tische gibt es nicht (mehr)',
      });
    }
    return tables;
  }

  async bulkCreate(
    organizationId: string,
    bulkDto: BulkCreateQrCodesDto,
    user: User,
  ): Promise<QrCode[]> {
    await this.checkPermission(organizationId, user.id, 'events');
    await this.assertEvent(organizationId, bulkDto.eventId);

    if (bulkDto.tableIds) {
      return this.bulkCreateForTables(organizationId, bulkDto);
    }

    const qrCodes: QrCode[] = [];
    const startNum = bulkDto.startNumber || 1;
    const count = bulkDto.count ?? 0;

    for (let i = 0; i < count; i++) {
      const num = startNum + i;
      const code = generateQrToken();
      const tableNumber = bulkDto.prefix
        ? `${bulkDto.prefix}${String(num).padStart(2, '0')}`
        : String(num);

      const qrCode = this.qrCodeRepository.create({
        organizationId,
        eventId: bulkDto.eventId || null,
        code,
        type: bulkDto.type,
        tableNumber: bulkDto.type === QrCodeType.TABLE ? tableNumber : null,
        name: bulkDto.prefix ? `${bulkDto.prefix} ${num}` : `QR ${num}`,
        isActive: true,
        scanCount: 0,
      });

      qrCodes.push(qrCode);
    }

    await this.qrCodeRepository.save(qrCodes);
    this.logger.log(`Bulk created ${qrCodes.length} QR codes`);

    return qrCodes.map(withScanUrl);
  }

  /**
   * Je Tisch ein Tisch-QR-Code. Hat ein Tisch schon einen aktiven Code fuer
   * dieselbe Veranstaltung (bzw. fuer „jede Veranstaltung“), bleibt es bei
   * dem — ein zweiter Bogen soll keine gedruckten Karten ungueltig machen.
   */
  private async bulkCreateForTables(
    organizationId: string,
    bulkDto: BulkCreateQrCodesDto,
  ): Promise<QrCodeView[]> {
    const tables = await this.loadTables(organizationId, bulkDto.tableIds!);
    if (tables.length === 0) return [];
    const eventId = bulkDto.eventId || null;
    const existing = await this.qrCodeRepository.find({
      where: {
        organizationId,
        type: QrCodeType.TABLE,
        isActive: true,
        tableId: In(tables.map((t) => t.id)),
        eventId: eventId ?? IsNull(),
      },
      select: ['id', 'tableId'],
    });
    const covered = new Set(existing.map((q) => q.tableId));
    const qrCodes = tables
      .filter((table) => !covered.has(table.id))
      .map((table) =>
        this.qrCodeRepository.create({
          organizationId,
          eventId,
          code: generateQrToken(),
          type: QrCodeType.TABLE,
          tableId: table.id,
          tableNumber: table.label,
          name: `Tisch ${table.label}`,
          isActive: true,
          scanCount: 0,
        }),
      );
    if (qrCodes.length) await this.qrCodeRepository.save(qrCodes);
    this.logger.log(
      `Bulk created ${qrCodes.length} table QR codes (${covered.size} tables already had one)`,
    );
    return qrCodes.map(withScanUrl);
  }

  /** Die Veranstaltung eines QR-Codes gehoert zur selben Organisation. */
  private async assertEvent(
    organizationId: string,
    eventId: string | null | undefined,
  ): Promise<void> {
    await assertReferencesInOrganization(
      this.qrCodeRepository.manager,
      { organizationId },
      [{ kind: 'event', ids: eventId, field: 'eventId' }],
    );
  }

  async findAll(
    organizationId: string,
    user: User,
    pagination: PaginationDto,
  ): Promise<PaginatedResult<QrCodeView>> {
    await this.checkMembership(organizationId, user.id);

    const { page = 1, limit = 50 } = pagination;
    const skip = (page - 1) * limit;

    const [items, total] = await this.qrCodeRepository.findAndCount({
      where: { organizationId },
      relations: ['event'],
      skip,
      take: limit,
      order: { createdAt: 'DESC' },
    });

    return createPaginatedResult(
      items.map((item) => withScanUrl(withoutForeignEvent(item))),
      total,
      page,
      limit,
    );
  }

  async findOne(
    organizationId: string,
    qrCodeId: string,
    user: User,
  ): Promise<QrCode> {
    await this.checkMembership(organizationId, user.id);

    const qrCode = await this.qrCodeRepository.findOne({
      where: { id: qrCodeId, organizationId },
      relations: ['event'],
    });

    if (!qrCode) {
      throw new NotFoundException({
        code: ErrorCodes.NOT_FOUND,
        reason: ErrorReasons.QR_CODE_NOT_FOUND,
        message: 'QR-Code nicht gefunden',
      });
    }

    return withScanUrl(withoutForeignEvent(qrCode));
  }

  async findByCode(code: string): Promise<QrCode | null> {
    const qrCode = await this.qrCodeRepository.findOne({
      where: { code, isActive: true },
      relations: ['organization', 'event'],
    });

    if (qrCode) {
      // Increment scan count
      qrCode.scanCount += 1;
      qrCode.lastScannedAt = new Date();
      await this.qrCodeRepository.save(qrCode);
    }

    return qrCode ? withoutForeignEvent(qrCode) : null;
  }

  async update(
    organizationId: string,
    qrCodeId: string,
    updateDto: UpdateQrCodeDto,
    user: User,
  ): Promise<QrCode> {
    await this.checkPermission(organizationId, user.id, 'events');

    const qrCode = await this.findOne(organizationId, qrCodeId, user);
    Object.assign(qrCode, updateDto);
    await this.qrCodeRepository.save(qrCode);

    this.logger.log(`QR code updated: ${qrCode.code} (${qrCode.id})`);

    return withScanUrl(qrCode);
  }

  async remove(
    organizationId: string,
    qrCodeId: string,
    user: User,
  ): Promise<void> {
    await this.checkPermission(organizationId, user.id, 'events');

    const qrCode = await this.findOne(organizationId, qrCodeId, user);
    await this.qrCodeRepository.remove(qrCode);

    this.logger.log(`QR code deleted: ${qrCode.code} (${qrCode.id})`);
  }

  async getImage(
    organizationId: string,
    qrCodeId: string,
    user: User,
    format: 'png' | 'svg' = 'svg',
  ): Promise<{ data: string; contentType: string }> {
    await this.checkMembership(organizationId, user.id);

    const qrCode = await this.findOne(organizationId, qrCodeId, user);

    const qrUrl = qrScanUrl(qrCode.code);
    // Hohe Fehlerkorrektur: Tischkarten werden bekleckert und geknickt.
    const options = { errorCorrectionLevel: 'Q' as const, margin: 2 };

    if (format === 'png') {
      const dataUrl = await qrToDataUrl(qrUrl, { ...options, width: 600 });
      return { data: dataUrl, contentType: 'image/png' };
    }
    const svg = await qrToString(qrUrl, { ...options, type: 'svg' });
    return { data: svg, contentType: 'image/svg+xml' };
  }

  private async checkMembership(
    organizationId: string,
    userId: string,
  ): Promise<void> {
    const membership = await this.userOrganizationRepository.findOne({
      where: { organizationId, userId },
    });

    if (!membership) {
      throw new ForbiddenException({
        code: ErrorCodes.FORBIDDEN,
        reason: ErrorReasons.ORGANIZATION_ACCESS_DENIED,
        message: 'Kein Zugriff auf diese Organisation',
      });
    }
  }

  private async checkPermission(
    organizationId: string,
    userId: string,
    permission: 'products' | 'events' | 'devices' | 'members' | 'shiftPlans',
  ): Promise<void> {
    const membership = await this.userOrganizationRepository.findOne({
      where: { organizationId, userId },
    });

    if (!membership) {
      throw new ForbiddenException({
        code: ErrorCodes.FORBIDDEN,
        reason: ErrorReasons.ORGANIZATION_ACCESS_DENIED,
        message: 'Kein Zugriff auf diese Organisation',
      });
    }

    if (
      membership.role !== OrganizationRole.ADMIN &&
      !membership.permissions?.[permission]
    ) {
      throw new ForbiddenException({
        code: ErrorCodes.FORBIDDEN,
        reason: ErrorReasons.INSUFFICIENT_PERMISSIONS,
        message: 'Keine ausreichenden Berechtigungen',
      });
    }
  }
}
