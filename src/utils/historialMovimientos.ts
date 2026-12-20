import { VENEZUELA_TIMEZONE } from './venezuelaTime';

/**
 * Criterio temporal conservador: el operativo y el eco deben compartir el mismo instante.
 * En el esquema, inventory_movements.created_at usa DEFAULT now() y los RPC escriben NOW();
 * ambos son la marca de la transacción. Una proximidad de segundos no basta.
 */

export type HistorialCategory =
  | 'VENTAS'
  | 'AUMENTOS'
  | 'DISMINUCIONES'
  | 'TRANSFERENCIAS'
  | 'RESTITUCIONES'
  | 'OTROS';

export type HistorialMovementType = 'IN' | 'OUT' | 'ADJUST' | 'TRANSFER';

export type HistorialRawKind =
  | 'VENTA'
  | 'AUMENTO_MANUAL'
  | 'DISMINUCION_MANUAL'
  | 'TRANSFERENCIA'
  | 'RESTITUCION'
  | 'AUDITORIA_AUTOMATICA'
  | 'OTRO';

export interface HistorialMovementRecord {
  id: string;
  company_id: string | null;
  product_id: string;
  product_name: string;
  product_sku: string;
  type: HistorialMovementType;
  qty: number;
  old_qty: number | null;
  new_qty: number | null;
  store_name: string;
  store_from_id: string | null;
  store_to_id: string | null;
  store_from_name: string | null;
  store_to_name: string | null;
  user_id: string | null;
  user_name: string;
  reason: string | null;
  sale_id: string | null;
  created_at: string;
}

export interface HistorialOperation {
  id: string;
  category: HistorialCategory;
  pendingClassification: boolean;
  primary: HistorialMovementRecord;
  auditRecords: HistorialMovementRecord[];
}

export type HistorialTypeFilter = 'ALL' | HistorialCategory;

export interface HistorialTotals {
  VENTAS: number;
  AUMENTOS: number;
  DISMINUCIONES: number;
  RESTITUCIONES: number;
  OTROS: number;
  transferVolume: number;
  transferNet: number;
}

const venezuelaDateKeyFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: VENEZUELA_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function venezuelaDateKeyFromIso(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return venezuelaDateKeyFormatter.format(d);
}

export function venezuelaDateKeyFromDate(d: Date): string {
  if (Number.isNaN(d.getTime())) return '';
  return venezuelaDateKeyFormatter.format(d);
}

/** Fecha civil del calendario (año/mes/día elegidos), independiente de la zona. */
export function civilDateKeyFromCalendarDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parseCivilDateKey(key: string): Date {
  return new Date(`${key}T12:00:00.000-04:00`);
}

export function shiftCivilDateKey(key: string, deltaDays: number): string {
  const [year, month, day] = key.split('-').map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return shifted.toISOString().slice(0, 10);
}

export function venezuelaDayBoundsUtc(dateKey: string): { startIso: string; endIso: string } {
  const startIso = new Date(`${dateKey}T00:00:00.000-04:00`).toISOString();
  const endIso = new Date(`${shiftCivilDateKey(dateKey, 1)}T00:00:00.000-04:00`).toISOString();
  return { startIso, endIso };
}

export function venezuelaRangeBoundsUtc(fromKey: string, toKey: string): { startIso: string; endIso: string } {
  const from = fromKey <= toKey ? fromKey : toKey;
  const to = fromKey <= toKey ? toKey : fromKey;
  return {
    startIso: venezuelaDayBoundsUtc(from).startIso,
    endIso: venezuelaDayBoundsUtc(to).endIso,
  };
}

export function normalizeSearchText(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function reasonIncludes(reason: string | null, needle: string): boolean {
  return normalizeSearchText(reason).includes(normalizeSearchText(needle));
}

export function isAutomaticAuditReason(reason: string | null): boolean {
  return reasonIncludes(reason, 'ajuste automatico de auditoria');
}

export function isManualAdjustReason(reason: string | null): boolean {
  return (
    reasonIncludes(reason, 'ajuste manual') ||
    reasonIncludes(reason, 'aumento manual de stock') ||
    reasonIncludes(reason, 'disminucion manual de stock')
  );
}

export function isRestitutionReason(reason: string | null): boolean {
  return reasonIncludes(reason, 'restitucion') || reasonIncludes(reason, 'cancelacion de venta');
}

export function isSaleReason(reason: string | null): boolean {
  return reasonIncludes(reason, 'venta');
}

export function classifyHistorialMovement(row: HistorialMovementRecord): HistorialRawKind {
  if (row.type === 'OUT' && (row.sale_id || isSaleReason(row.reason) || !row.reason)) {
    return 'VENTA';
  }
  if (row.type === 'OUT') return 'VENTA';
  if (row.type === 'IN' && isRestitutionReason(row.reason)) return 'RESTITUCION';
  if (row.type === 'TRANSFER') return 'TRANSFERENCIA';
  if (row.type === 'ADJUST' && isAutomaticAuditReason(row.reason)) return 'AUDITORIA_AUTOMATICA';
  if (row.type === 'ADJUST' && isManualAdjustReason(row.reason) && row.qty > 0) return 'AUMENTO_MANUAL';
  if (row.type === 'ADJUST' && isManualAdjustReason(row.reason) && row.qty < 0) return 'DISMINUCION_MANUAL';
  return 'OTRO';
}

export function categoryFromKind(kind: HistorialRawKind, pending = false): HistorialCategory {
  if (pending || kind === 'AUDITORIA_AUTOMATICA' || kind === 'OTRO') return 'OTROS';
  if (kind === 'VENTA') return 'VENTAS';
  if (kind === 'AUMENTO_MANUAL') return 'AUMENTOS';
  if (kind === 'DISMINUCION_MANUAL') return 'DISMINUCIONES';
  if (kind === 'TRANSFERENCIA') return 'TRANSFERENCIAS';
  if (kind === 'RESTITUCION') return 'RESTITUCIONES';
  return 'OTROS';
}

export function resolveMovementStoreId(row: HistorialMovementRecord): string | null {
  if (row.type === 'TRANSFER') {
    return row.qty < 0 ? row.store_from_id : row.store_to_id;
  }
  if (row.type === 'OUT' || row.type === 'IN') {
    return row.store_from_id ?? row.store_to_id;
  }
  return row.store_to_id ?? row.store_from_id;
}

function createdAtMs(iso: string): number {
  const ms = new Date(iso).getTime();
  return Number.isNaN(ms) ? Number.NaN : ms;
}

export function sameHistorialInstant(a: string, b: string): boolean {
  const aMs = createdAtMs(a);
  const bMs = createdAtMs(b);
  return !Number.isNaN(aMs) && !Number.isNaN(bMs) && aMs === bMs;
}

function auditDeltaMatches(audit: HistorialMovementRecord): boolean {
  if (audit.old_qty == null || audit.new_qty == null) return false;
  return audit.new_qty - audit.old_qty === audit.qty;
}

function compatibleOperationalKind(kind: HistorialRawKind): boolean {
  return (
    kind === 'VENTA' ||
    kind === 'AUMENTO_MANUAL' ||
    kind === 'DISMINUCION_MANUAL' ||
    kind === 'TRANSFERENCIA' ||
    kind === 'RESTITUCION'
  );
}

function directionsMatch(op: HistorialMovementRecord, audit: HistorialMovementRecord): boolean {
  if (op.qty === 0 || audit.qty === 0) return false;
  return Math.sign(op.qty) === Math.sign(audit.qty) && Math.abs(op.qty) === Math.abs(audit.qty);
}

function balancesCompatible(op: HistorialMovementRecord, audit: HistorialMovementRecord): boolean {
  if (!auditDeltaMatches(audit)) return false;
  if (op.old_qty != null && op.new_qty != null) {
    return op.old_qty === audit.old_qty && op.new_qty === audit.new_qty;
  }
  return true;
}

export function isUnequivocalAuditMatch(
  op: HistorialMovementRecord,
  audit: HistorialMovementRecord
): boolean {
  const opKind = classifyHistorialMovement(op);
  const auditKind = classifyHistorialMovement(audit);
  if (!compatibleOperationalKind(opKind) || auditKind !== 'AUDITORIA_AUTOMATICA') return false;
  if (!op.product_id || op.product_id !== audit.product_id) return false;
  if (!op.company_id || !audit.company_id || op.company_id !== audit.company_id) return false;

  const opStore = resolveMovementStoreId(op);
  const auditStore = resolveMovementStoreId(audit);
  if (!opStore || !auditStore || opStore !== auditStore) return false;
  if (!directionsMatch(op, audit)) return false;
  if (!balancesCompatible(op, audit)) return false;

  return sameHistorialInstant(op.created_at, audit.created_at);
}

function sortByCreatedAtDesc(a: HistorialOperation, b: HistorialOperation): number {
  return b.primary.created_at.localeCompare(a.primary.created_at);
}

export function consolidateHistorialMovements(
  rows: HistorialMovementRecord[]
): HistorialOperation[] {
  const operational = rows.filter((row) => classifyHistorialMovement(row) !== 'AUDITORIA_AUTOMATICA');
  const audits = rows.filter((row) => classifyHistorialMovement(row) === 'AUDITORIA_AUTOMATICA');

  const auditCandidates = new Map<string, string[]>();
  const opCandidates = new Map<string, string[]>();

  for (const audit of audits) {
    auditCandidates.set(audit.id, []);
  }
  for (const op of operational) {
    opCandidates.set(op.id, []);
  }

  for (const op of operational) {
    for (const audit of audits) {
      if (!isUnequivocalAuditMatch(op, audit)) continue;
      opCandidates.get(op.id)!.push(audit.id);
      auditCandidates.get(audit.id)!.push(op.id);
    }
  }

  const pairedAuditByOp = new Map<string, HistorialMovementRecord>();
  const pairedAuditIds = new Set<string>();

  for (const op of operational) {
    const candidates = opCandidates.get(op.id) ?? [];
    if (candidates.length !== 1) continue;
    const auditId = candidates[0];
    const reverse = auditCandidates.get(auditId) ?? [];
    if (reverse.length !== 1 || reverse[0] !== op.id) continue;
    const audit = audits.find((row) => row.id === auditId);
    if (!audit) continue;
    pairedAuditByOp.set(op.id, audit);
    pairedAuditIds.add(auditId);
  }

  const operations: HistorialOperation[] = operational.map((op) => {
    const kind = classifyHistorialMovement(op);
    const audit = pairedAuditByOp.get(op.id);
    return {
      id: op.id,
      category: categoryFromKind(kind),
      pendingClassification: kind === 'OTRO',
      primary: op,
      auditRecords: audit ? [audit] : [],
    };
  });

  for (const audit of audits) {
    if (pairedAuditIds.has(audit.id)) continue;
    operations.push({
      id: audit.id,
      category: 'OTROS',
      pendingClassification: true,
      primary: audit,
      auditRecords: [],
    });
  }

  return operations.sort(sortByCreatedAtDesc);
}

export function applyHistorialOperationFilters(
  list: HistorialOperation[],
  movementTypeFilter: HistorialTypeFilter,
  storeFilter: string,
  searchTerm: string
): HistorialOperation[] {
  let out = list;
  if (movementTypeFilter !== 'ALL') {
    out = out.filter((op) => op.category === movementTypeFilter);
  }
  if (storeFilter !== 'all') {
    out = out.filter((op) => {
      const m = op.primary;
      return m.store_from_id === storeFilter || m.store_to_id === storeFilter;
    });
  }
  if (searchTerm.trim()) {
    const term = searchTerm.toLowerCase();
    out = out.filter((op) => {
      const records = [op.primary, ...op.auditRecords];
      return records.some(
        (m) =>
          m.product_name.toLowerCase().includes(term) ||
          m.product_sku.toLowerCase().includes(term) ||
          (m.reason ?? '').toLowerCase().includes(term)
      );
    });
  }
  return out;
}

function transferPairKey(row: HistorialMovementRecord): string {
  return [
    row.product_id,
    row.store_from_id ?? '',
    row.store_to_id ?? '',
    String(Math.abs(row.qty)),
    String(createdAtMs(row.created_at)),
  ].join('|');
}

export function summarizeHistorialTransfers(
  list: HistorialOperation[],
  storeFilter: string
): { volume: number; net: number } {
  const transfers = list.filter((op) => op.category === 'TRANSFERENCIAS');
  const outgoing = transfers.filter((op) => op.primary.qty < 0);
  const incoming = transfers.filter((op) => op.primary.qty > 0);
  const usedIncoming = new Set<string>();
  let volume = 0;

  for (const out of outgoing) {
    volume += Math.abs(out.primary.qty);
    const match = incoming.find(
      (inn) =>
        !usedIncoming.has(inn.id) && transferPairKey(inn.primary) === transferPairKey(out.primary)
    );
    if (match) usedIncoming.add(match.id);
  }
  for (const inn of incoming) {
    if (!usedIncoming.has(inn.id)) volume += Math.abs(inn.primary.qty);
  }

  let net = 0;
  if (storeFilter === 'all') {
    net = transfers.reduce((sum, op) => sum + op.primary.qty, 0);
  } else {
    for (const op of transfers) {
      const row = op.primary;
      if (row.qty < 0 && row.store_from_id === storeFilter) net += row.qty;
      if (row.qty > 0 && row.store_to_id === storeFilter) net += row.qty;
    }
  }

  return { volume, net };
}

export function totalsByHistorialCategory(
  list: HistorialOperation[],
  storeFilter = 'all'
): HistorialTotals {
  const totals: HistorialTotals = {
    VENTAS: 0,
    AUMENTOS: 0,
    DISMINUCIONES: 0,
    RESTITUCIONES: 0,
    OTROS: 0,
    transferVolume: 0,
    transferNet: 0,
  };

  for (const op of list) {
    if (op.category === 'VENTAS') totals.VENTAS += op.primary.qty;
    else if (op.category === 'AUMENTOS') totals.AUMENTOS += op.primary.qty;
    else if (op.category === 'DISMINUCIONES') totals.DISMINUCIONES += op.primary.qty;
    else if (op.category === 'RESTITUCIONES') totals.RESTITUCIONES += op.primary.qty;
    else if (op.category === 'OTROS') totals.OTROS += op.primary.qty;
  }

  const transfers = summarizeHistorialTransfers(list, storeFilter);
  totals.transferVolume = transfers.volume;
  totals.transferNet = transfers.net;
  return totals;
}

export function netQtyOfOperations(list: HistorialOperation[]): number {
  return list.reduce((sum, op) => sum + op.primary.qty, 0);
}
