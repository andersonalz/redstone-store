import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import type { DataSource, EntityManager, Repository } from 'typeorm';
import { AuditService } from '../../src/audit/audit.service';
import { InventoryMovementType } from '../../src/common/enums/inventory-movement-type.enum';
import { InventoryReservationStatus } from '../../src/common/enums/inventory-reservation-status.enum';
import { OrderStatus } from '../../src/common/enums/order-status.enum';
import {
  InventoryMovement, InventoryReservation, InventoryReservationLine,
  Order, OrderItem, Product,
} from '../../src/entities/entities';
import { InventoryLedgerIntegrityService } from '../../src/orders/inventory-ledger-integrity.service';

type State = Map<unknown, unknown[]>;

function base(status = OrderStatus.PENDING_PAYMENT): State {
  const lineStatus = status === OrderStatus.PAID
    ? InventoryReservationStatus.COMMITTED
    : InventoryReservationStatus.RESERVED;
  const order = { id: 'order-1', status, createdAt: new Date() } as Order;
  const product = { id: 1, stock: 5, reservedStock: lineStatus === InventoryReservationStatus.RESERVED ? 1 : 0 } as Product;
  const item = { id: 1, orderId: order.id, productId: 1, quantity: 1 } as OrderItem;
  const reservation = { id: 'reservation-1', orderId: order.id, status: lineStatus, createdAt: new Date() } as InventoryReservation;
  const line = { id: 'line-1', reservationId: reservation.id, orderId: order.id, productId: 1, quantity: 1, status: lineStatus, committedAt: lineStatus === InventoryReservationStatus.COMMITTED ? new Date() : null, releasedAt: null } as InventoryReservationLine;
  const movements = [{ id: '1', reservationLineId: line.id, orderId: order.id, productId: 1, type: InventoryMovementType.RESERVE, quantity: 1, stockDelta: 0, reservedDelta: 1 }] as InventoryMovement[];
  if (lineStatus === InventoryReservationStatus.COMMITTED) movements.push({ id: '2', reservationLineId: line.id, orderId: order.id, productId: 1, type: InventoryMovementType.COMMIT, quantity: 1, stockDelta: -1, reservedDelta: -1 } as InventoryMovement);
  return new Map<unknown, unknown[]>([
    [Product, [product]], [Order, [order]], [OrderItem, [item]],
    [InventoryReservation, [reservation]], [InventoryReservationLine, [line]],
    [InventoryMovement, movements],
  ]);
}

function serviceFor(state: State, actions: string[] = []): InventoryLedgerIntegrityService {
  const manager = {
    getRepository: (entity: unknown) => {
      const repository = {
        find: async () => state.get(entity) ?? [],
        findOne: async ({ where }: { where: Record<string, unknown> }) =>
          (state.get(entity) ?? []).find((value) =>
            Object.entries(where).every(([key, expected]) => (value as Record<string, unknown>)[key] === expected),
          ) ?? null,
        save: async <T>(value: T) => {
          if (entity === InventoryMovement && !(state.get(entity) ?? []).includes(value)) state.get(entity)!.push(value);
          return value;
        },
        create: <T>(value: T) => value,
      };
      return repository as unknown as Repository<never>;
    },
    query: async (_sql: string, parameters: unknown[]) => {
      const productId = Number(parameters[0]);
      const expected = (state.get(InventoryReservationLine) as InventoryReservationLine[])
        .filter((line) => line.productId === productId && line.status === InventoryReservationStatus.RESERVED)
        .reduce((sum, line) => sum + line.quantity, 0);
      return [{ expected }];
    },
  } as unknown as EntityManager;
  const dataSource = {
    manager,
    transaction: async <T>(_isolation: string, work: (value: EntityManager) => Promise<T>) => work(manager),
  } as unknown as DataSource;
  const audit = { record: async ({ action }: { action: string }) => { actions.push(action); } } as unknown as AuditService;
  return new InventoryLedgerIntegrityService(dataSource, audit);
}

test('safe counter mismatch is repaired and reconciliation adjustment is audited', async () => {
  const state = base();
  (state.get(Product)![0] as Product).reservedStock = 0;
  const actions: string[] = [];
  const report = await serviceFor(state, actions).reconcile('admin-1', 'request-1');
  assert.equal(report.healthy, true);
  assert.equal((state.get(Product)![0] as Product).reservedStock, 1);
  assert.ok((state.get(InventoryMovement) as InventoryMovement[]).some((movement) => movement.type === InventoryMovementType.RECONCILIATION_ADJUSTMENT));
  assert.ok(actions.includes('inventory.reserved_counter_repaired'));
});

test('orphan line blocks product counter repair', async () => {
  const state = base();
  const product = state.get(Product)![0] as Product;
  product.reservedStock = 0;
  (state.get(InventoryReservationLine) as InventoryReservationLine[]).push({
    id: 'orphan', reservationId: 'missing', orderId: 'missing', productId: 1,
    quantity: 1, status: InventoryReservationStatus.RESERVED,
  } as InventoryReservationLine);
  const report = await serviceFor(state).reconcile();
  assert.equal(product.reservedStock, 0);
  assert.equal(report.healthy, false);
  assert.ok(report.issues.some((issue) => issue.type === 'orphan_reservation_line'));
});

test('paid order with released lines is never auto-repaired', async () => {
  const state = base(OrderStatus.PAID);
  const reservation = state.get(InventoryReservation)![0] as InventoryReservation;
  const line = state.get(InventoryReservationLine)![0] as InventoryReservationLine;
  line.status = InventoryReservationStatus.RELEASED;
  (state.get(InventoryMovement) as InventoryMovement[])[1] = {
    id: '2', reservationLineId: line.id, orderId: line.orderId, productId: 1,
    type: InventoryMovementType.RELEASE, quantity: 1, stockDelta: 0, reservedDelta: -1,
  } as InventoryMovement;
  const report = await serviceFor(state).reconcile();
  assert.equal(reservation.status, InventoryReservationStatus.COMMITTED);
  assert.equal(report.healthy, false);
  assert.ok(report.issues.some((issue) => issue.type === 'paid_order_with_released_reservation' && !issue.repairable));
});

test('safe header mismatch is repaired only when order, lines and movements agree', async () => {
  const state = base(OrderStatus.PAID);
  const reservation = state.get(InventoryReservation)![0] as InventoryReservation;
  reservation.status = InventoryReservationStatus.RESERVED;
  const actions: string[] = [];
  const report = await serviceFor(state, actions).reconcile('admin-1', 'request-2');
  assert.equal(reservation.status, InventoryReservationStatus.COMMITTED);
  assert.equal(report.healthy, true);
  assert.ok(actions.includes('inventory.reservation_header_repaired'));
});

test('inspection uses one repeatable-read, read-only snapshot without write locks', async () => {
  const state = base();
  const calls: string[] = [];
  const manager = serviceFor(state) as unknown as { dataSource: DataSource };
  const fallbackManager = manager.dataSource?.manager;
  const runner = {
    manager: fallbackManager,
    isTransactionActive: false,
    connect: async () => { calls.push('connect'); },
    startTransaction: async (isolation: string) => { calls.push(isolation); runner.isTransactionActive = true; },
    query: async (sql: string) => { calls.push(sql); },
    commitTransaction: async () => { calls.push('commit'); runner.isTransactionActive = false; },
    rollbackTransaction: async () => undefined,
    release: async () => { calls.push('release'); },
  };
  const source = serviceFor(state) as unknown as { dataSource: DataSource };
  const dataSource = source.dataSource;
  dataSource.createQueryRunner = () => runner as never;
  const report = await (source as unknown as InventoryLedgerIntegrityService).inspect();
  assert.equal(report.healthy, true);
  assert.deepEqual(calls.slice(0, 3), ['connect', 'REPEATABLE READ', 'SET TRANSACTION READ ONLY']);
  assert.ok(!calls.some((value) => /FOR UPDATE|pessimistic/i.test(value)));
});
