import {
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { DataSource, EntityManager, In } from 'typeorm';
import { InventoryMovementType } from '../common/enums/inventory-movement-type.enum';
import { InventoryReservationStatus } from '../common/enums/inventory-reservation-status.enum';
import {
  InventoryMovement,
  InventoryReservation,
  InventoryReservationLine,
  Order,
  Product,
} from '../entities/entities';
import { canonicalizeItems } from './checkout-canonical';
import { CheckoutItemDto } from './dto/checkout.dto';

export interface PricedCheckoutLine {
  product: Product;
  quantity: number;
  lineTotalToman: number;
}

export interface InventoryReconciliationItem {
  productId: number;
  storedReservedStock: number;
  ledgerReservedStock: number;
  repaired: boolean;
}

@Injectable()
export class InventoryReservationService {
  constructor(@Optional() private readonly dataSource?: DataSource) {}

  aggregateItems(items: ReadonlyArray<CheckoutItemDto>): Map<number, number> {
    return new Map(
      canonicalizeItems(items).map((item) => [item.productId, item.quantity]),
    );
  }

  async loadPricedLines(
    manager: EntityManager,
    items: ReadonlyArray<CheckoutItemDto>,
    lockProducts: boolean,
  ): Promise<PricedCheckoutLine[]> {
    const quantities = this.aggregateItems(items);
    const productIds = [...quantities.keys()].sort((a, b) => a - b);
    let query = manager
      .getRepository(Product)
      .createQueryBuilder('product')
      .where('product.id IN (:...productIds)', { productIds })
      .andWhere('product.published = true')
      .andWhere("product.colors = '[]'::jsonb")
      .orderBy('product.id', 'ASC');

    if (lockProducts) {
      query = query.setLock('pessimistic_write');
    }

    const products = await query.getMany();
    if (products.length !== productIds.length) {
      const found = new Set(products.map((product) => product.id));
      const missingId = productIds.find((id) => !found.has(id));
      throw new NotFoundException({
        code: 'PRODUCT_NOT_AVAILABLE',
        error: 'یکی از محصولات منتشر نشده یا در دسترس نیست.',
        productId: missingId,
      });
    }

    return products.map((product) => {
      const quantity = quantities.get(product.id)!;
      const availableStock = product.stock - product.reservedStock;
      if (availableStock < quantity) {
        throw new ConflictException({
          code: 'INSUFFICIENT_STOCK',
          error: `موجودی «${product.title}» کافی نیست.`,
          productId: product.id,
          requestedQuantity: quantity,
          availableStock,
        });
      }
      return {
        product,
        quantity,
        lineTotalToman: product.priceToman * quantity,
      };
    });
  }

  async reserve(
    manager: EntityManager,
    order: Order,
    lines: ReadonlyArray<PricedCheckoutLine>,
    reservedAt: Date,
    expiresAt: Date,
  ): Promise<InventoryReservation> {
    const reservationRepository = manager.getRepository(InventoryReservation);
    const reservation = await reservationRepository.save(
      reservationRepository.create({
        orderId: order.id,
        status: InventoryReservationStatus.RESERVED,
        reservedAt,
        expiresAt,
        committedAt: null,
        releasedAt: null,
      }),
    );
    const lineRepository = manager.getRepository(InventoryReservationLine);
    const reservationLines = await lineRepository.save(
      lines.map((line) =>
        lineRepository.create({
          reservationId: reservation.id,
          orderId: order.id,
          productId: line.product.id,
          quantity: line.quantity,
          status: InventoryReservationStatus.RESERVED,
          reservedAt,
          expiresAt,
          committedAt: null,
          releasedAt: null,
        }),
      ),
    );

    for (const line of lines) {
      line.product.reservedStock += line.quantity;
    }
    await manager.getRepository(Product).save(lines.map((line) => line.product));
    await this.saveMovements(
      manager,
      reservationLines.map((line) => ({
        line,
        type: InventoryMovementType.RESERVE,
        stockDelta: 0,
        reservedDelta: line.quantity,
      })),
    );
    return reservation;
  }

  async commit(
    manager: EntityManager,
    order: Order,
    committedAt = new Date(),
  ): Promise<boolean> {
    if (order.inventoryReservationStatus !== InventoryReservationStatus.RESERVED) {
      return false;
    }
    const reservation = await this.lockReservation(manager, order.id);
    if (reservation.status !== InventoryReservationStatus.RESERVED) {
      return false;
    }
    const lines = await this.lockReservationLines(manager, reservation.id);
    const products = await this.lockProductsForLines(manager, lines);

    for (const product of products) {
      const line = lines.find((candidate) => candidate.productId === product.id)!;
      if (product.reservedStock < line.quantity || product.stock < line.quantity) {
        throw new ConflictException({
          code: 'INVALID_INVENTORY_RESERVATION',
          error: `رزرو موجودی «${product.title}» ناسازگار است.`,
        });
      }
      product.reservedStock -= line.quantity;
      product.stock -= line.quantity;
    }
    for (const line of lines) {
      this.assertReservedLine(line);
      line.status = InventoryReservationStatus.COMMITTED;
      line.committedAt = committedAt;
    }
    reservation.status = InventoryReservationStatus.COMMITTED;
    reservation.committedAt = committedAt;

    await manager.getRepository(Product).save(products);
    await manager.getRepository(InventoryReservationLine).save(lines);
    await manager.getRepository(InventoryReservation).save(reservation);
    await this.saveMovements(
      manager,
      lines.map((line) => ({
        line,
        type: InventoryMovementType.COMMIT,
        stockDelta: -line.quantity,
        reservedDelta: -line.quantity,
      })),
    );
    order.inventoryReservationStatus = InventoryReservationStatus.COMMITTED;
    order.reservationCommittedAt = committedAt;
    await manager.getRepository(Order).save(order);
    return true;
  }

  async release(
    manager: EntityManager,
    order: Order,
    releasedAt = new Date(),
  ): Promise<boolean> {
    if (order.inventoryReservationStatus !== InventoryReservationStatus.RESERVED) {
      return false;
    }
    const reservation = await this.lockReservation(manager, order.id);
    if (reservation.status !== InventoryReservationStatus.RESERVED) {
      return false;
    }
    const lines = await this.lockReservationLines(manager, reservation.id);
    const products = await this.lockProductsForLines(manager, lines);

    for (const product of products) {
      const line = lines.find((candidate) => candidate.productId === product.id)!;
      if (product.reservedStock < line.quantity) {
        throw new ConflictException({
          code: 'INVALID_INVENTORY_RESERVATION',
          error: `رزرو موجودی «${product.title}» ناسازگار است.`,
        });
      }
      product.reservedStock -= line.quantity;
    }
    for (const line of lines) {
      this.assertReservedLine(line);
      line.status = InventoryReservationStatus.RELEASED;
      line.releasedAt = releasedAt;
    }
    reservation.status = InventoryReservationStatus.RELEASED;
    reservation.releasedAt = releasedAt;

    await manager.getRepository(Product).save(products);
    await manager.getRepository(InventoryReservationLine).save(lines);
    await manager.getRepository(InventoryReservation).save(reservation);
    await this.saveMovements(
      manager,
      lines.map((line) => ({
        line,
        type: InventoryMovementType.RELEASE,
        stockDelta: 0,
        reservedDelta: -line.quantity,
      })),
    );
    order.inventoryReservationStatus = InventoryReservationStatus.RELEASED;
    order.reservationReleasedAt = releasedAt;
    await manager.getRepository(Order).save(order);
    return true;
  }

  /** Inspection-only compatibility path. Repairs are exclusively performed by
   * InventoryLedgerIntegrityService after issue classification and audit. */
  async reconcileReservedStock(): Promise<InventoryReconciliationItem[]> {
    if (!this.dataSource) {
      throw new Error('DataSource is required for inventory reconciliation.');
    }
    return this.dataSource.transaction('REPEATABLE READ', async (manager) => {
      await manager.query('SET TRANSACTION READ ONLY');
      const products = await manager.getRepository(Product).find({
        order: { id: 'ASC' },
      });
      const rows = (await manager.query(`
        SELECT product_id, SUM(quantity)::integer AS quantity
        FROM inventory_reservation_lines
        WHERE status = 'reserved'
        GROUP BY product_id
      `)) as Array<{ product_id: number; quantity: number }>;
      const derived = new Map(
        rows.map((row) => [Number(row.product_id), Number(row.quantity)]),
      );
      const mismatches: InventoryReconciliationItem[] = [];
      for (const product of products) {
        const ledgerReservedStock = derived.get(product.id) ?? 0;
        if (ledgerReservedStock === product.reservedStock) continue;
        if (ledgerReservedStock > product.stock) {
          throw new ConflictException({
            code: 'INVENTORY_RECONCILIATION_EXCEEDS_STOCK',
            error: 'Ledger رزرو از موجودی فیزیکی بیشتر است.',
            productId: product.id,
          });
        }
        mismatches.push({
          productId: product.id,
          storedReservedStock: product.reservedStock,
          ledgerReservedStock,
          repaired: false,
        });
      }
      return mismatches;
    });
  }

  private async lockReservation(
    manager: EntityManager,
    orderId: string,
  ): Promise<InventoryReservation> {
    const reservation = await manager.getRepository(InventoryReservation).findOne({
      where: { orderId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!reservation) {
      throw new ConflictException({
        code: 'INVENTORY_RESERVATION_NOT_FOUND',
        error: 'Ledger رزرو این سفارش پیدا نشد.',
      });
    }
    return reservation;
  }

  private async lockReservationLines(
    manager: EntityManager,
    reservationId: string,
  ): Promise<InventoryReservationLine[]> {
    const lines = await manager.getRepository(InventoryReservationLine).find({
      where: { reservationId },
      order: { productId: 'ASC' },
      lock: { mode: 'pessimistic_write' },
    });
    if (lines.length === 0) {
      throw new ConflictException({
        code: 'INVENTORY_RESERVATION_EMPTY',
        error: 'خطوط Ledger رزرو این سفارش پیدا نشد.',
      });
    }
    return lines;
  }

  private async lockProductsForLines(
    manager: EntityManager,
    lines: ReadonlyArray<InventoryReservationLine>,
  ): Promise<Product[]> {
    const productIds = lines.map((line) => line.productId).sort((a, b) => a - b);
    const products = await manager.getRepository(Product).find({
      where: { id: In(productIds) },
      order: { id: 'ASC' },
      lock: { mode: 'pessimistic_write' },
    });
    if (products.length !== productIds.length) {
      throw new ConflictException({
        code: 'INVENTORY_PRODUCT_MISSING',
        error: 'یکی از محصولات Ledger موجودی پیدا نشد.',
      });
    }
    return products;
  }

  private assertReservedLine(line: InventoryReservationLine): void {
    if (line.status !== InventoryReservationStatus.RESERVED) {
      throw new ConflictException({
        code: 'INVALID_INVENTORY_RESERVATION_LINE',
        error: 'وضعیت خط رزرو با سفارش ناسازگار است.',
      });
    }
  }

  private async saveMovements(
    manager: EntityManager,
    entries: Array<{
      line: InventoryReservationLine;
      type: InventoryMovementType;
      stockDelta: number;
      reservedDelta: number;
    }>,
  ): Promise<void> {
    const repository = manager.getRepository(InventoryMovement);
    await repository.save(
      entries.map(({ line, type, stockDelta, reservedDelta }) =>
        repository.create({
          productId: line.productId,
          orderId: line.orderId,
          reservationLineId: line.id,
          type,
          quantity: line.quantity,
          stockDelta,
          reservedDelta,
          actorUserId: null,
          reason: null,
        }),
      ),
    );
  }
}
