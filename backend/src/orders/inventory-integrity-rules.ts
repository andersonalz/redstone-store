export const INVENTORY_INTEGRITY_ISSUE_TYPES = [
  'invalid_stock',
  'reserved_counter_mismatch',
  'missing_reservation_line',
  'orphan_reservation_line',
  'order_item_quantity_mismatch',
  'header_line_status_mismatch',
  'order_reservation_status_mismatch',
  'missing_reserve_movement',
  'duplicate_reserve_movement',
  'missing_terminal_movement',
  'duplicate_terminal_movement',
  'commit_release_conflict',
  'movement_delta_mismatch',
  'orphan_movement',
  'duplicate_reservation_header',
  'orphan_reservation_header',
  'paid_order_with_released_reservation',
  'canceled_order_with_committed_reservation',
  'ambiguous_reservation_state',
] as const;

export type InventoryIntegrityIssueType =
  (typeof INVENTORY_INTEGRITY_ISSUE_TYPES)[number];

export type IntegrityRiskLevel = 'low' | 'medium' | 'high' | 'critical';

export interface InventoryIntegrityRule {
  type: InventoryIntegrityIssueType;
  repairable: boolean;
  repairAction: 'repair_reserved_counter' | 'repair_reservation_header' | null;
  riskLevel: IntegrityRiskLevel;
  /** PostgreSQL count query used by migration preflight and verification. */
  preflightSql: string;
}

const noRepair = (
  type: InventoryIntegrityIssueType,
  preflightSql: string,
  riskLevel: IntegrityRiskLevel = 'critical',
): InventoryIntegrityRule => ({
  type,
  repairable: false,
  repairAction: null,
  riskLevel,
  preflightSql,
});

export const INVENTORY_INTEGRITY_RULES: readonly InventoryIntegrityRule[] = [
  noRepair('invalid_stock', `SELECT COUNT(*)::integer AS count FROM products WHERE stock < 0 OR reserved_stock < 0 OR reserved_stock > stock`),
  {
    type: 'reserved_counter_mismatch', repairable: true,
    repairAction: 'repair_reserved_counter', riskLevel: 'medium',
    preflightSql: `SELECT COUNT(*)::integer AS count FROM products p LEFT JOIN (SELECT product_id, SUM(quantity)::integer q FROM inventory_reservation_lines WHERE status = 'reserved' GROUP BY product_id) l ON l.product_id = p.id WHERE p.reserved_stock <> COALESCE(l.q, 0)`,
  },
  noRepair('missing_reservation_line', `SELECT COUNT(*)::integer AS count FROM order_items i LEFT JOIN inventory_reservation_lines l ON l.order_id=i.order_id AND l.product_id=i.product_id WHERE l.id IS NULL`),
  noRepair('orphan_reservation_line', `SELECT COUNT(*)::integer AS count FROM inventory_reservation_lines l LEFT JOIN inventory_reservations r ON r.id=l.reservation_id LEFT JOIN orders o ON o.id=l.order_id LEFT JOIN products p ON p.id=l.product_id LEFT JOIN order_items i ON i.order_id=l.order_id AND i.product_id=l.product_id WHERE r.id IS NULL OR o.id IS NULL OR p.id IS NULL OR i.id IS NULL OR r.order_id IS DISTINCT FROM l.order_id`),
  noRepair('order_item_quantity_mismatch', `SELECT COUNT(*)::integer AS count FROM (SELECT order_id, product_id, SUM(quantity)::integer q FROM order_items GROUP BY order_id, product_id) i JOIN inventory_reservation_lines l ON l.order_id=i.order_id AND l.product_id=i.product_id WHERE i.q <> l.quantity`),
  {
    type: 'header_line_status_mismatch', repairable: true,
    repairAction: 'repair_reservation_header', riskLevel: 'high',
    preflightSql: `SELECT COUNT(*)::integer AS count FROM (SELECT r.id FROM inventory_reservations r LEFT JOIN inventory_reservation_lines l ON l.reservation_id=r.id GROUP BY r.id,r.status HAVING COUNT(l.id)=0 OR COUNT(*) FILTER (WHERE l.status<>r.status)>0) x`,
  },
  noRepair('order_reservation_status_mismatch', `SELECT COUNT(*)::integer AS count FROM orders o JOIN inventory_reservations r ON r.order_id=o.id WHERE (o.status='pending_payment' AND r.status<>'reserved') OR (o.status IN ('paid','processing','shipped','delivered','refund_pending','refunded') AND r.status<>'committed') OR (o.status IN ('canceled','expired') AND r.status<>'released')`),
  noRepair('missing_reserve_movement', `SELECT COUNT(*)::integer AS count FROM inventory_reservation_lines l LEFT JOIN inventory_movements m ON m.reservation_line_id=l.id AND m.type='reserve' WHERE m.id IS NULL`),
  noRepair('duplicate_reserve_movement', `SELECT COUNT(*)::integer AS count FROM (SELECT reservation_line_id FROM inventory_movements WHERE reservation_line_id IS NOT NULL AND type='reserve' GROUP BY reservation_line_id HAVING COUNT(*)>1) x`),
  noRepair('missing_terminal_movement', `SELECT COUNT(*)::integer AS count FROM inventory_reservation_lines l LEFT JOIN inventory_movements m ON m.reservation_line_id=l.id AND m.type=CASE WHEN l.status='committed' THEN 'commit'::inventory_movement_type WHEN l.status='released' THEN 'release'::inventory_movement_type ELSE NULL END WHERE l.status IN ('committed','released') AND m.id IS NULL`),
  noRepair('duplicate_terminal_movement', `SELECT COUNT(*)::integer AS count FROM (SELECT reservation_line_id FROM inventory_movements WHERE reservation_line_id IS NOT NULL AND type IN ('commit','release') GROUP BY reservation_line_id HAVING COUNT(*)>1) x`),
  noRepair('commit_release_conflict', `SELECT COUNT(*)::integer AS count FROM (SELECT reservation_line_id FROM inventory_movements WHERE reservation_line_id IS NOT NULL AND type IN ('commit','release') GROUP BY reservation_line_id HAVING COUNT(DISTINCT type)>1) x`),
  noRepair('movement_delta_mismatch', `SELECT COUNT(*)::integer AS count FROM inventory_movements WHERE quantity<=0 OR (type='reserve' AND (stock_delta<>0 OR reserved_delta<>quantity)) OR (type='release' AND (stock_delta<>0 OR reserved_delta<>-quantity)) OR (type='commit' AND (stock_delta<>-quantity OR reserved_delta<>-quantity)) OR (type='return' AND (stock_delta<>quantity OR reserved_delta<>0))`),
  noRepair('orphan_movement', `SELECT COUNT(*)::integer AS count FROM inventory_movements m LEFT JOIN inventory_reservation_lines l ON l.id=m.reservation_line_id WHERE m.type IN ('reserve','commit','release') AND (l.id IS NULL OR l.order_id IS DISTINCT FROM m.order_id OR l.product_id IS DISTINCT FROM m.product_id)`),
  noRepair('duplicate_reservation_header', `SELECT COUNT(*)::integer AS count FROM (SELECT order_id FROM inventory_reservations GROUP BY order_id HAVING COUNT(*)>1) x`),
  noRepair('orphan_reservation_header', `SELECT COUNT(*)::integer AS count FROM inventory_reservations r LEFT JOIN orders o ON o.id=r.order_id WHERE o.id IS NULL`),
  noRepair('paid_order_with_released_reservation', `SELECT COUNT(*)::integer AS count FROM orders o JOIN inventory_reservations r ON r.order_id=o.id WHERE o.status IN ('paid','processing','shipped','delivered') AND r.status='released'`),
  noRepair('canceled_order_with_committed_reservation', `SELECT COUNT(*)::integer AS count FROM orders o JOIN inventory_reservations r ON r.order_id=o.id WHERE o.status IN ('canceled','expired') AND r.status='committed'`),
  noRepair('ambiguous_reservation_state', `SELECT COUNT(*)::integer AS count FROM (SELECT reservation_id FROM inventory_reservation_lines GROUP BY reservation_id HAVING COUNT(DISTINCT status)>1) x`),
] as const;

export const INVENTORY_INTEGRITY_RULE_BY_TYPE = new Map(
  INVENTORY_INTEGRITY_RULES.map((rule) => [rule.type, rule]),
);

export const INVENTORY_MANUAL_REVIEW_TYPES = new Set<InventoryIntegrityIssueType>(
  INVENTORY_INTEGRITY_RULES.filter((rule) => !rule.repairable).map(
    (rule) => rule.type,
  ),
);
