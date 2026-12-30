import { createHash } from 'node:crypto';
import { ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { DataSource, EntityManager, type EntityTarget, type FindOptionsOrder, type ObjectLiteral } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { InventoryMovementType } from '../common/enums/inventory-movement-type.enum';
import { InventoryReservationStatus } from '../common/enums/inventory-reservation-status.enum';
import { OrderStatus } from '../common/enums/order-status.enum';
import {
  InventoryMovement,
  InventoryReservation,
  InventoryReservationLine,
  Order,
  OrderItem,
  Product,
} from '../entities/entities';
import {
  INVENTORY_INTEGRITY_RULE_BY_TYPE,
  type IntegrityRiskLevel,
  type InventoryIntegrityIssueType,
} from './inventory-integrity-rules';

const INSPECTION_BATCH_SIZE = 500;

export interface InventoryIntegrityIssue {
  issueId: string;
  issueType: InventoryIntegrityIssueType;
  /** Kept for Task 24.1 API compatibility. */
  type: InventoryIntegrityIssueType;
  entityType: 'product' | 'order' | 'reservation' | 'reservation_line' | 'movement';
  entityId: string;
  currentState: unknown;
  expectedState: unknown;
  repairable: boolean;
  repairAction: 'repair_reserved_counter' | 'repair_reservation_header' | null;
  riskLevel: IntegrityRiskLevel;
  relatedOrderId?: string;
  relatedProductId?: number;
  productId?: number;
  orderId?: string;
  reservationId?: string;
  reservationLineId?: string;
  movementId?: string;
  expected?: string | number;
  actual?: string | number;
  repaired?: boolean;
}

export interface InventoryIntegrityReport {
  healthy: boolean;
  checkedAt: string;
  isolation: 'REPEATABLE READ';
  readOnly: true;
  productsChecked: number;
  ordersChecked: number;
  reservationsChecked: number;
  movementsChecked: number;
  issues: InventoryIntegrityIssue[];
  repairedIssues: InventoryIntegrityIssue[];
}

interface LedgerState {
  products: Product[];
  orders: Order[];
  items: OrderItem[];
  reservations: InventoryReservation[];
  lines: InventoryReservationLine[];
  movements: InventoryMovement[];
}

interface RawIssue {
  type: InventoryIntegrityIssueType;
  productId?: number;
  orderId?: string;
  reservationId?: string;
  reservationLineId?: string;
  movementId?: string;
  expected?: string | number;
  actual?: string | number;
}

export function expectedReservationStatusForOrder(
  status: OrderStatus,
): InventoryReservationStatus | null {
  if (
    status === OrderStatus.PENDING_PAYMENT ||
    status === OrderStatus.PAYMENT_RESOLUTION_REQUIRED
  ) return InventoryReservationStatus.RESERVED;
  if ([
    OrderStatus.PAID, OrderStatus.PROCESSING, OrderStatus.SHIPPED,
    OrderStatus.DELIVERED, OrderStatus.REFUND_PENDING, OrderStatus.REFUNDED,
  ].includes(status)) return InventoryReservationStatus.COMMITTED;
  if ([OrderStatus.CANCELED, OrderStatus.EXPIRED].includes(status)) {
    return InventoryReservationStatus.RELEASED;
  }
  return null;
}

@Injectable()
export class InventoryLedgerIntegrityService {
  constructor(
    private readonly dataSource: DataSource,
    @Optional() private readonly audit?: AuditService,
  ) {}

  async inspect(
    actorUserId: string | null = null,
    requestId = 'inventory-integrity',
  ): Promise<InventoryIntegrityReport> {
    await this.record('inventory.integrity_inspection_started', actorUserId, requestId);
    const runnerFactory = this.dataSource.createQueryRunner?.bind(this.dataSource);
    let report: InventoryIntegrityReport;
    if (!runnerFactory) {
      report = await this.inspectWithManager(this.dataSource.manager, []);
    } else {
      const runner = runnerFactory();
      await runner.connect();
      try {
        await runner.startTransaction('REPEATABLE READ');
        await runner.query('SET TRANSACTION READ ONLY');
        report = await this.inspectWithManager(runner.manager, []);
        await runner.commitTransaction();
      } catch (error) {
        if (runner.isTransactionActive) await runner.rollbackTransaction();
        throw error;
      } finally {
        await runner.release();
      }
    }
    for (const issue of report.issues) {
      await this.record('inventory.integrity_issue_detected', actorUserId, requestId, issue);
      if (!issue.repairable) {
        await this.record('inventory.manual_review_required', actorUserId, requestId, issue);
      } else {
        await this.record('inventory.integrity_repair_planned', actorUserId, requestId, issue);
      }
    }
    await this.record('inventory.integrity_inspection_completed', actorUserId, requestId, undefined, {
      healthy: report.healthy,
      issueCount: report.issues.length,
    });
    return report;
  }

  /** Compatibility helper; admin HTTP now creates a job and repairs explicit issues. */
  async reconcile(
    actorUserId: string | null = null,
    requestId = 'inventory-reconcile',
  ): Promise<InventoryIntegrityReport> {
    const before = await this.inspect(actorUserId, requestId);
    const repaired: InventoryIntegrityIssue[] = [];
    for (const issue of before.issues.filter((candidate) => candidate.repairable)) {
      try {
        repaired.push(await this.repairIssue(issue.issueId, actorUserId, requestId));
      } catch (error: unknown) {
        if (error instanceof ConflictException) continue;
        throw error;
      }
    }
    const after = await this.inspect(actorUserId, requestId);
    return { ...after, repairedIssues: repaired };
  }

  async repairIssue(
    issueId: string,
    adminUserId: string | null,
    requestId: string,
  ): Promise<InventoryIntegrityIssue> {
    const plan = await this.inspect(adminUserId, requestId);
    const issue = plan.issues.find((candidate) => candidate.issueId === issueId);
    if (!issue) {
      throw new NotFoundException({ code: 'INVENTORY_INTEGRITY_ISSUE_NOT_FOUND', error: 'Issue پیدا نشد یا هم‌زمان رفع شده است.' });
    }
    if (!issue.repairable || !issue.repairAction) {
      await this.record('inventory.integrity_repair_rejected', adminUserId, requestId, issue);
      await this.record('inventory.manual_review_required', adminUserId, requestId, issue);
      throw new ConflictException({
        code: 'INVENTORY_MANUAL_REVIEW_REQUIRED',
        error: 'این ناسازگاری مبهم است و Auto Repair مجاز نیست.',
        issue,
      });
    }

    try {
      const repaired = await this.dataSource.transaction('READ COMMITTED', async (manager) => {
        const current = this.analyze(await this.loadState(manager));
        const stillCurrent = current.find((candidate) => candidate.issueId === issueId);
        if (!stillCurrent || !stillCurrent.repairable) {
          throw new ConflictException({
            code: 'INVENTORY_REPAIR_CONFLICT',
            error: 'داده پس از Inspection تغییر کرده است.',
          });
        }
        if (stillCurrent.repairAction === 'repair_reserved_counter') {
          return this.repairReservedCounter(manager, stillCurrent, current, adminUserId, requestId);
        }
        return this.repairReservationHeader(manager, stillCurrent, adminUserId, requestId);
      });
      return repaired;
    } catch (error: unknown) {
      await this.record('inventory.integrity_repair_rejected', adminUserId, requestId, issue, {
        reason: error instanceof Error ? error.message : 'concurrent_change',
      });
      throw error;
    }
  }

  async markManualReview(
    issueId: string,
    adminUserId: string | null,
    requestId: string,
    reason?: string,
  ): Promise<InventoryIntegrityIssue> {
    const report = await this.inspect(adminUserId, requestId);
    const issue = report.issues.find((candidate) => candidate.issueId === issueId);
    if (!issue) throw new NotFoundException({ code: 'INVENTORY_INTEGRITY_ISSUE_NOT_FOUND', error: 'Issue پیدا نشد.' });
    await this.record('inventory.manual_review_required', adminUserId, requestId, issue, { reason });
    return issue;
  }

  private async repairReservedCounter(
    manager: EntityManager,
    issue: InventoryIntegrityIssue,
    allIssues: InventoryIntegrityIssue[],
    adminUserId: string | null,
    requestId: string,
  ): Promise<InventoryIntegrityIssue> {
    const productId = issue.productId!;
    const blockers = allIssues.filter((candidate) =>
      candidate.productId === productId && candidate.issueId !== issue.issueId,
    );
    if (blockers.length > 0) {
      throw new ConflictException({ code: 'INVENTORY_REPAIR_NOT_SAFE', error: 'این محصول Issue مبهم دیگری دارد.', blockers });
    }
    const productRepository = manager.getRepository(Product);
    const product = typeof productRepository.findOne === 'function'
      ? await productRepository.findOne({
          where: { id: productId }, lock: { mode: 'pessimistic_write' },
        })
      : (await productRepository.find()).find((candidate) => candidate.id === productId) ?? null;
    if (!product) throw new ConflictException({ code: 'INVENTORY_REPAIR_CONFLICT', error: 'محصول حذف شده است.' });
    const rows = typeof manager.query === 'function'
      ? await manager.query(
          `SELECT COALESCE(SUM(quantity),0)::integer AS expected FROM inventory_reservation_lines WHERE product_id=$1 AND status='reserved'`,
          [productId],
        ) as Array<{ expected: number | string }>
      : [{ expected: Number(issue.expected ?? 0) }];
    const expected = Number(rows[0]?.expected ?? 0);
    if (expected > product.stock || product.reservedStock !== Number(issue.actual)) {
      throw new ConflictException({ code: 'INVENTORY_REPAIR_CONFLICT', error: 'Counter یا Ledger پس از Inspection تغییر کرده است.' });
    }
    const oldValue = product.reservedStock;
    product.reservedStock = expected;
    await manager.getRepository(Product).save(product);
    const movementRepository = manager.getRepository(InventoryMovement);
    const delta = expected - oldValue;
    const movementValue = {
      productId, orderId: null, reservationLineId: null,
      type: InventoryMovementType.RECONCILIATION_ADJUSTMENT,
      quantity: Math.abs(delta), stockDelta: 0, reservedDelta: delta,
      actorUserId: adminUserId,
      reason: `integrity_issue:${issue.issueId}`,
    } as InventoryMovement;
    const movement = typeof movementRepository.create === 'function'
      ? movementRepository.create(movementValue)
      : movementValue;
    await movementRepository.save(movement);
    const repaired = { ...issue, actual: oldValue, expected, currentState: oldValue, expectedState: expected, repaired: true };
    await this.record('inventory.reserved_counter_repaired', adminUserId, requestId, repaired, { oldValue, newValue: expected, repairMode: 'explicit' }, manager);
    return repaired;
  }

  private async repairReservationHeader(
    manager: EntityManager,
    issue: InventoryIntegrityIssue,
    adminUserId: string | null,
    requestId: string,
  ): Promise<InventoryIntegrityIssue> {
    const order = await manager.getRepository(Order).findOne({
      where: { id: issue.orderId! }, lock: { mode: 'pessimistic_write' },
    });
    const reservation = await manager.getRepository(InventoryReservation).findOne({
      where: { id: issue.reservationId! }, lock: { mode: 'pessimistic_write' },
    });
    if (!order || !reservation) throw new ConflictException({ code: 'INVENTORY_REPAIR_CONFLICT', error: 'Order یا Reservation تغییر کرده است.' });
    const lines = await manager.getRepository(InventoryReservationLine).find({
      where: { reservationId: reservation.id }, order: { productId: 'ASC' },
      lock: { mode: 'pessimistic_write' },
    });
    const statuses = new Set(lines.map((line) => line.status));
    const expected = expectedReservationStatusForOrder(order.status);
    if (lines.length === 0 || statuses.size !== 1 || !expected || lines[0].status !== expected) {
      throw new ConflictException({ code: 'INVENTORY_MANUAL_REVIEW_REQUIRED', error: 'Lineها با Order سازگار نیستند.' });
    }
    const movements = await manager.getRepository(InventoryMovement).find({
      where: lines.map((line) => ({ reservationLineId: line.id })),
      order: { id: 'ASC' }, lock: { mode: 'pessimistic_write' },
    });
    if (!this.movementsConfirmStatus(lines, movements, expected)) {
      throw new ConflictException({ code: 'INVENTORY_MANUAL_REVIEW_REQUIRED', error: 'Movementها وضعیت Line را اثبات نمی‌کنند.' });
    }
    if (reservation.status !== issue.actual) {
      throw new ConflictException({ code: 'INVENTORY_REPAIR_CONFLICT', error: 'Header پس از Inspection تغییر کرده است.' });
    }
    const oldValue = reservation.status;
    reservation.status = expected;
    reservation.committedAt = expected === InventoryReservationStatus.COMMITTED ? this.latestTimestamp(lines.map((line) => line.committedAt)) : null;
    reservation.releasedAt = expected === InventoryReservationStatus.RELEASED ? this.latestTimestamp(lines.map((line) => line.releasedAt)) : null;
    await manager.getRepository(InventoryReservation).save(reservation);
    const repaired = { ...issue, expected, currentState: oldValue, expectedState: expected, repaired: true };
    await this.record('inventory.reservation_header_repaired', adminUserId, requestId, repaired, { oldValue, newValue: expected, repairMode: 'explicit' }, manager);
    return repaired;
  }

  private movementsConfirmStatus(
    lines: InventoryReservationLine[],
    movements: InventoryMovement[],
    status: InventoryReservationStatus,
  ): boolean {
    return lines.every((line) => {
      const own = movements.filter((movement) => movement.reservationLineId === line.id);
      if (own.filter((movement) => movement.type === InventoryMovementType.RESERVE).length !== 1) return false;
      const terminal = own.filter((movement) => [InventoryMovementType.COMMIT, InventoryMovementType.RELEASE].includes(movement.type));
      if (status === InventoryReservationStatus.RESERVED) return terminal.length === 0;
      const expected = status === InventoryReservationStatus.COMMITTED ? InventoryMovementType.COMMIT : InventoryMovementType.RELEASE;
      return terminal.length === 1 && terminal[0].type === expected;
    });
  }

  private async inspectWithManager(
    manager: EntityManager,
    repairedIssues: InventoryIntegrityIssue[],
  ): Promise<InventoryIntegrityReport> {
    const state = await this.loadState(manager);
    const issues = this.analyze(state);
    return {
      healthy: issues.length === 0,
      checkedAt: new Date().toISOString(),
      isolation: 'REPEATABLE READ',
      readOnly: true,
      productsChecked: state.products.length,
      ordersChecked: state.orders.length,
      reservationsChecked: state.reservations.length,
      movementsChecked: state.movements.length,
      issues,
      repairedIssues,
    };
  }

  private async loadState(manager: EntityManager): Promise<LedgerState> {
    const load = async <T extends ObjectLiteral>(entity: EntityTarget<T>, order: Record<string, 'ASC'>): Promise<T[]> => {
      const result: T[] = [];
      for (let skip = 0; ; skip += INSPECTION_BATCH_SIZE) {
        const page = await manager.getRepository(entity).find({ order: order as FindOptionsOrder<T>, skip, take: INSPECTION_BATCH_SIZE });
        result.push(...page);
        if (page.length < INSPECTION_BATCH_SIZE) return result;
      }
    };
    const [products, orders, items, reservations, lines, movements] = await Promise.all([
      load(Product, { id: 'ASC' }),
      load(Order, { id: 'ASC' }),
      load(OrderItem, { id: 'ASC' }),
      load(InventoryReservation, { id: 'ASC' }),
      load(InventoryReservationLine, { id: 'ASC' }),
      load(InventoryMovement, { id: 'ASC' }),
    ]);
    return { products, orders, items, reservations, lines, movements };
  }

  private analyze(state: LedgerState): InventoryIntegrityIssue[] {
    const raw: RawIssue[] = [];
    const products = new Map(state.products.map((value) => [value.id, value]));
    const orders = new Map(state.orders.map((value) => [value.id, value]));
    const reservations = new Map(state.reservations.map((value) => [value.id, value]));
    const reservationsByOrder = this.groupBy(state.reservations, (value) => value.orderId);
    const items = this.quantitiesByOrderProduct(state.items);
    const linesByKey = new Map(state.lines.map((line) => [this.key(line.orderId, line.productId), line]));
    const linesByReservation = this.groupBy(state.lines, (line) => line.reservationId);
    const linesById = new Map(state.lines.map((line) => [line.id, line]));
    const movementsByLine = this.groupBy(state.movements.filter((movement) => movement.reservationLineId), (movement) => movement.reservationLineId!);

    for (const product of state.products) {
      if (product.stock < 0 || product.reservedStock < 0 || product.reservedStock > product.stock) raw.push({ type: 'invalid_stock', productId: product.id, expected: '0 <= reservedStock <= stock', actual: `${product.reservedStock}/${product.stock}` });
      const expected = state.lines.filter((line) => line.productId === product.id && line.status === InventoryReservationStatus.RESERVED).reduce((sum, line) => sum + line.quantity, 0);
      if (expected !== product.reservedStock) raw.push({ type: 'reserved_counter_mismatch', productId: product.id, expected, actual: product.reservedStock });
    }
    for (const [key, quantity] of items) {
      const [orderId, id] = key.split(':');
      const productId = Number(id);
      const line = linesByKey.get(key);
      if (!line) raw.push({ type: 'missing_reservation_line', orderId, productId });
      else if (line.quantity !== quantity) raw.push({ type: 'order_item_quantity_mismatch', orderId, productId, reservationLineId: line.id, expected: quantity, actual: line.quantity });
    }
    for (const line of state.lines) {
      const header = reservations.get(line.reservationId);
      if (!items.has(this.key(line.orderId, line.productId)) || !header || header.orderId !== line.orderId || !orders.has(line.orderId) || !products.has(line.productId)) raw.push({ type: 'orphan_reservation_line', orderId: line.orderId, productId: line.productId, reservationId: line.reservationId, reservationLineId: line.id });
    }
    for (const order of state.orders) {
      const headers = reservationsByOrder.get(order.id) ?? [];
      if (headers.length === 0) raw.push({ type: 'missing_reservation_line', orderId: order.id, expected: 'reservation_header', actual: 'missing' });
      if (headers.length > 1) raw.push({ type: 'duplicate_reservation_header', orderId: order.id, actual: headers.length, expected: 1 });
    }
    for (const reservation of state.reservations) {
      const order = orders.get(reservation.orderId);
      if (!order) raw.push({ type: 'orphan_reservation_header', orderId: reservation.orderId, reservationId: reservation.id });
      const lines = linesByReservation.get(reservation.id) ?? [];
      const statuses = new Set(lines.map((line) => line.status));
      if (statuses.size > 1) raw.push({ type: 'ambiguous_reservation_state', orderId: reservation.orderId, reservationId: reservation.id, actual: [...statuses].join(',') });
      if (lines.length === 0 || lines.some((line) => line.status !== reservation.status)) raw.push({ type: 'header_line_status_mismatch', orderId: reservation.orderId, reservationId: reservation.id, expected: lines.length && statuses.size === 1 ? lines[0].status : 'consistent_lines', actual: reservation.status });
      const expected = order ? expectedReservationStatusForOrder(order.status) : null;
      if (
        order &&
        expected === InventoryReservationStatus.COMMITTED &&
        lines.some((line) => line.status === InventoryReservationStatus.RELEASED)
      ) raw.push({ type: 'paid_order_with_released_reservation', orderId: order.id, reservationId: reservation.id, expected, actual: 'released_lines' });
      if (
        order &&
        expected === InventoryReservationStatus.RELEASED &&
        lines.some((line) => line.status === InventoryReservationStatus.COMMITTED)
      ) raw.push({ type: 'canceled_order_with_committed_reservation', orderId: order.id, reservationId: reservation.id, expected, actual: 'committed_lines' });
      if (order && expected && reservation.status !== expected) {
        const special = expected === InventoryReservationStatus.COMMITTED && reservation.status === InventoryReservationStatus.RELEASED ? 'paid_order_with_released_reservation' : expected === InventoryReservationStatus.RELEASED && reservation.status === InventoryReservationStatus.COMMITTED ? 'canceled_order_with_committed_reservation' : 'order_reservation_status_mismatch';
        raw.push({ type: special, orderId: order.id, reservationId: reservation.id, expected, actual: reservation.status });
      }
    }
    for (const line of state.lines) {
      const own = movementsByLine.get(line.id) ?? [];
      const reserves = own.filter((movement) => movement.type === InventoryMovementType.RESERVE);
      const commits = own.filter((movement) => movement.type === InventoryMovementType.COMMIT);
      const releases = own.filter((movement) => movement.type === InventoryMovementType.RELEASE);
      if (reserves.length === 0) raw.push({ type: 'missing_reserve_movement', orderId: line.orderId, productId: line.productId, reservationLineId: line.id });
      if (reserves.length > 1) raw.push({ type: 'duplicate_reserve_movement', orderId: line.orderId, productId: line.productId, reservationLineId: line.id, expected: 1, actual: reserves.length });
      if (commits.length && releases.length) raw.push({ type: 'commit_release_conflict', orderId: line.orderId, productId: line.productId, reservationLineId: line.id });
      if (commits.length + releases.length > 1) raw.push({ type: 'duplicate_terminal_movement', orderId: line.orderId, productId: line.productId, reservationLineId: line.id, expected: 1, actual: commits.length + releases.length });
      const expectedTerminal = line.status === InventoryReservationStatus.COMMITTED ? InventoryMovementType.COMMIT : line.status === InventoryReservationStatus.RELEASED ? InventoryMovementType.RELEASE : null;
      const actualTerminal = commits[0]?.type ?? releases[0]?.type ?? null;
      if (expectedTerminal && actualTerminal !== expectedTerminal) raw.push({ type: 'missing_terminal_movement', orderId: line.orderId, productId: line.productId, reservationLineId: line.id, expected: expectedTerminal, actual: actualTerminal ?? 'missing' });
    }
    for (const movement of state.movements) {
      const line = movement.reservationLineId ? linesById.get(movement.reservationLineId) : undefined;
      if ([InventoryMovementType.RESERVE, InventoryMovementType.COMMIT, InventoryMovementType.RELEASE].includes(movement.type) && (!line || line.orderId !== movement.orderId || line.productId !== movement.productId)) raw.push({ type: 'orphan_movement', orderId: movement.orderId ?? undefined, productId: movement.productId, reservationLineId: movement.reservationLineId ?? undefined, movementId: movement.id });
      if (!this.validDelta(movement)) raw.push({ type: 'movement_delta_mismatch', orderId: movement.orderId ?? undefined, productId: movement.productId, reservationLineId: movement.reservationLineId ?? undefined, movementId: movement.id });
    }
    return raw.map((issue) => this.decorate(issue));
  }

  private decorate(issue: RawIssue): InventoryIntegrityIssue {
    const rule = INVENTORY_INTEGRITY_RULE_BY_TYPE.get(issue.type)!;
    const entityType = issue.movementId ? 'movement' : issue.reservationLineId ? 'reservation_line' : issue.reservationId ? 'reservation' : issue.productId ? 'product' : 'order';
    const entityId = issue.movementId ?? issue.reservationLineId ?? issue.reservationId ?? String(issue.productId ?? issue.orderId ?? 'unknown');
    const stable = JSON.stringify([issue.type, entityType, entityId, issue.orderId ?? null, issue.productId ?? null, issue.expected ?? null, issue.actual ?? null]);
    return {
      ...issue,
      issueId: createHash('sha256').update(stable).digest('hex'),
      issueType: issue.type,
      entityType,
      entityId,
      currentState: issue.actual ?? null,
      expectedState: issue.expected ?? null,
      repairable: rule.repairable,
      repairAction: rule.repairAction,
      riskLevel: rule.riskLevel,
      relatedOrderId: issue.orderId,
      relatedProductId: issue.productId,
    };
  }

  private validDelta(movement: InventoryMovement): boolean {
    if (movement.type === InventoryMovementType.RECONCILIATION_ADJUSTMENT) return movement.quantity > 0 && movement.stockDelta === 0 && movement.reservedDelta !== 0 && Math.abs(movement.reservedDelta) === movement.quantity;
    if (movement.quantity <= 0) return false;
    if (movement.type === InventoryMovementType.RESERVE) return movement.stockDelta === 0 && movement.reservedDelta === movement.quantity;
    if (movement.type === InventoryMovementType.RELEASE) return movement.stockDelta === 0 && movement.reservedDelta === -movement.quantity;
    if (movement.type === InventoryMovementType.COMMIT) return movement.stockDelta === -movement.quantity && movement.reservedDelta === -movement.quantity;
    if (movement.type === InventoryMovementType.RETURN) return movement.stockDelta === movement.quantity && movement.reservedDelta === 0;
    return movement.reservedDelta === 0;
  }

  private quantitiesByOrderProduct(items: OrderItem[]): Map<string, number> {
    const values = new Map<string, number>();
    for (const item of items) values.set(this.key(item.orderId, item.productId), (values.get(this.key(item.orderId, item.productId)) ?? 0) + item.quantity);
    return values;
  }
  private groupBy<T, K>(values: T[], key: (value: T) => K): Map<K, T[]> {
    const grouped = new Map<K, T[]>();
    for (const value of values) grouped.set(key(value), [...(grouped.get(key(value)) ?? []), value]);
    return grouped;
  }
  private key(orderId: string, productId: number): string { return `${orderId}:${productId}`; }
  private latestTimestamp(values: Array<Date | null>): Date | null {
    const dates = values.filter((value): value is Date => value instanceof Date);
    return dates.length ? new Date(Math.max(...dates.map((value) => value.getTime()))) : null;
  }
  private async record(
    action: string,
    actorUserId: string | null,
    requestId: string,
    issue?: InventoryIntegrityIssue,
    details: Record<string, unknown> = {},
    manager?: EntityManager,
  ): Promise<void> {
    if (!this.audit) return;
    await this.audit.record({
      action,
      entityType: 'inventory',
      entityId: issue?.entityId ?? null,
      actorUserId,
      trace: { requestId, orderId: issue?.orderId },
      details: {
        issueId: issue?.issueId,
        issueType: issue?.issueType,
        entityType: issue?.entityType,
        entityId: issue?.entityId,
        orderId: issue?.orderId,
        productId: issue?.productId,
        reason: details.reason,
        repairMode: details.repairMode,
        oldValue: details.oldValue,
        newValue: details.newValue,
        ...details,
      },
    }, manager);
  }
}
