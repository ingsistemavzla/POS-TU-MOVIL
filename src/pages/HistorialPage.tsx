import React, { useState, useEffect, useMemo } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { useDebounce } from '@/hooks/useDebounce';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  History,
  Search,
  CalendarCheck,
  ListOrdered,
  Store,
  User,
  Clock,
  ArrowDown,
  ArrowUp,
  ArrowRightLeft,
  Minus,
  Activity,
  ChevronDown,
  ChevronUp,
  Receipt,
  Package,
  RefreshCw,
  Smartphone,
  Headphones,
  Wrench,
  Calendar as CalendarIcon,
} from 'lucide-react';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { format, parseISO } from 'date-fns';
import { es } from 'date-fns/locale';
import {
  applyHistorialOperationFilters,
  civilDateKeyFromCalendarDate,
  consolidateHistorialMovements,
  parseCivilDateKey,
  shiftCivilDateKey,
  totalsByHistorialCategory,
  venezuelaDateKeyFromIso,
  venezuelaDayBoundsUtc,
  venezuelaRangeBoundsUtc,
  type HistorialCategory,
  type HistorialMovementRecord,
  type HistorialOperation,
  type HistorialTotals,
  type HistorialTypeFilter,
} from '@/utils/historialMovimientos';

type MovementRow = HistorialMovementRecord;

interface StoreOption {
  id: string;
  name: string;
}

interface SnapshotRow {
  id: string;
  store_id: string;
  store_name: string;
  total_products: number;
  total_stock: number;
  total_value_usd: number;
  qty_phones: number;
  qty_accessories: number;
  qty_services: number;
  captured_at: string;
}

type MovementCategory = HistorialCategory;

const CATEGORY_COLORS: Record<MovementCategory, string> = {
  VENTAS: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/50',
  AUMENTOS: 'bg-blue-500/20 text-blue-300 border-blue-400/50',
  DISMINUCIONES: 'bg-red-500/20 text-red-300 border-red-400/50',
  TRANSFERENCIAS: 'bg-amber-500/20 text-amber-300 border-amber-400/50',
  RESTITUCIONES: 'bg-violet-500/20 text-violet-300 border-violet-400/50',
  OTROS: 'bg-slate-500/20 text-slate-300 border-slate-400/50',
};

const CATEGORY_LABELS: Record<MovementCategory, string> = {
  VENTAS: 'Venta',
  AUMENTOS: 'Aumento manual',
  DISMINUCIONES: 'Disminución manual',
  TRANSFERENCIAS: 'Transferencia',
  RESTITUCIONES: 'Restitución',
  OTROS: 'Pendiente',
};

const CATEGORY_TAB_VALUES = [
  'ALL',
  'VENTAS',
  'AUMENTOS',
  'DISMINUCIONES',
  'TRANSFERENCIAS',
  'RESTITUCIONES',
  'OTROS',
] as const;

/** Solo timestamps para armar el listado de días (payload liviano). */
const DATE_KEYS_SCAN_LIMIT = 3000;
type MovementTypeFilter = HistorialTypeFilter;

const MOVEMENT_SELECT = `
          id,
          company_id,
          product_id,
          type,
          qty,
          old_qty,
          new_qty,
          store_from_id,
          store_to_id,
          reason,
          user_id,
          sale_id,
          created_at,
          products!inner(name, sku),
          stores_from:stores!inventory_movements_store_from_id_fkey(id, name),
          stores_to:stores!inventory_movements_store_to_id_fkey(id, name),
          users(name)
`;

function mapMovementRow(m: any): MovementRow {
        const storeToName = m.stores_to?.name ?? null;
        const storeFromName = m.stores_from?.name ?? null;
        const storeName = storeToName || storeFromName || '—';
        return {
          id: m.id,
          company_id: m.company_id ?? null,
          product_id: m.product_id,
          product_name: m.products?.name ?? 'N/A',
          product_sku: m.products?.sku ?? 'N/A',
          type: m.type,
          qty: m.qty,
          old_qty: m.old_qty ?? null,
          new_qty: m.new_qty ?? null,
          store_name: storeName,
          store_from_id: m.store_from_id ?? null,
          store_to_id: m.store_to_id ?? null,
          store_from_name: storeFromName,
          store_to_name: storeToName,
          user_id: m.user_id ?? null,
          user_name: m.users?.name ?? 'N/A',
          reason: m.reason,
          sale_id: m.sale_id ?? null,
          created_at: m.created_at,
        };
}

const MAX_RANGE_DAYS = 31;
const RANGE_FETCH_LIMIT = 3000;

type DateFilterMode = 'day' | 'range';

function dateKeyFromDate(d: Date): string {
  return civilDateKeyFromCalendarDate(d);
}

function parseDateKey(key: string): Date {
  return parseCivilDateKey(key);
}

function normalizeRangeKeys(from: string, to: string): { from: string; to: string } {
  if (from <= to) return { from, to };
  return { from: to, to: from };
}

function dayCountInclusive(from: string, to: string): number {
  const { from: a, to: b } = normalizeRangeKeys(from, to);
  const start = new Date(`${a}T00:00:00.000Z`).getTime();
  const end = new Date(`${b}T00:00:00.000Z`).getTime();
  return Math.round((end - start) / 86400000) + 1;
}

function applyMovementFilters(
  list: HistorialOperation[],
  movementTypeFilter: MovementTypeFilter,
  storeFilter: string,
  debouncedSearch: string
): HistorialOperation[] {
  return applyHistorialOperationFilters(list, movementTypeFilter, storeFilter, debouncedSearch);
}

function shiftDateKey(key: string, deltaDays: number): string {
  return shiftCivilDateKey(key, deltaDays);
}

function totalsByCategory(list: HistorialOperation[], storeFilter: string): HistorialTotals {
  return totalsByHistorialCategory(list, storeFilter);
}

export const HistorialPage: React.FC = () => {
  const { userProfile } = useAuth();
  const { toast } = useToast();
  const [movements, setMovements] = useState<HistorialOperation[]>([]);
  const [datesList, setDatesList] = useState<string[]>([]);
  const [snapshots, setSnapshots] = useState<SnapshotRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [datesLoading, setDatesLoading] = useState(true);
  const [snapshotsLoading, setSnapshotsLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const debouncedSearch = useDebounce(searchTerm, 300);
  const [selectedDateKey, setSelectedDateKey] = useState<string | null>(null);
  const [dateFilterMode, setDateFilterMode] = useState<DateFilterMode>('day');
  const [rangeFromKey, setRangeFromKey] = useState<string | null>(null);
  const [rangeToKey, setRangeToKey] = useState<string | null>(null);
  const [rangeTruncated, setRangeTruncated] = useState(false);
  const [showDayCalendar, setShowDayCalendar] = useState(false);
  const [showRangeFromCalendar, setShowRangeFromCalendar] = useState(false);
  const [showRangeToCalendar, setShowRangeToCalendar] = useState(false);
  const [movementTypeFilter, setMovementTypeFilter] = useState<MovementTypeFilter>('ALL');
  const [stores, setStores] = useState<StoreOption[]>([]);
  const [storeFilter, setStoreFilter] = useState<string>('all');
  const [expandedMovementId, setExpandedMovementId] = useState<string | null>(null);
  const [snapshotCapturing, setSnapshotCapturing] = useState(false);
  const [expandedCierreDay, setExpandedCierreDay] = useState<string | null>(null);

  /** Fechas con movimientos: solo created_at (usa índice company+fecha). */
  const fetchDateKeys = async () => {
    if (!userProfile?.company_id) {
      setDatesList([]);
      setDatesLoading(false);
      return;
    }
    setDatesLoading(true);
    try {
      const { data, error } = await supabase
        .from('inventory_movements')
        .select('created_at')
        .eq('company_id', userProfile.company_id)
        .order('created_at', { ascending: false })
        .limit(DATE_KEYS_SCAN_LIMIT);

      if (error) throw error;

      const set = new Set<string>();
      (data ?? []).forEach((row: { created_at: string }) => {
        if (row.created_at) {
          const dayKey = venezuelaDateKeyFromIso(row.created_at);
          if (dayKey) set.add(dayKey);
        }
      });
      const list = Array.from(set).sort((a, b) => b.localeCompare(a));
      setDatesList(list);
      if (list.length > 0) {
        setSelectedDateKey((prev) => (prev && list.includes(prev) ? prev : list[0]));
        setRangeToKey((prev) => (prev && list.includes(prev) ? prev : list[0]));
        setRangeFromKey((prev) => {
          if (prev && list.includes(prev)) return prev;
          return list[Math.min(6, list.length - 1)];
        });
      } else {
        setSelectedDateKey(null);
      }
    } catch (err: any) {
      console.error('Error fetching historial dates:', err);
      toast({
        title: 'Error',
        description: err.message ?? 'No se pudieron cargar las fechas del historial',
        variant: 'destructive',
      });
      setDatesList([]);
    } finally {
      setDatesLoading(false);
    }
  };

  /** Movimientos de UN día (mucho menos peso que 1000 filas globales). */
  const fetchMovementsForDay = async (dateKey: string) => {
    if (!userProfile?.company_id || !dateKey) {
      setMovements([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const { startIso, endIso } = venezuelaDayBoundsUtc(dateKey);

      const { data, error } = await supabase
        .from('inventory_movements')
        .select(MOVEMENT_SELECT)
        .eq('company_id', userProfile.company_id)
        .gte('created_at', startIso)
        .lt('created_at', endIso)
        .order('created_at', { ascending: false });

      if (error) throw error;
      setMovements(consolidateHistorialMovements((data || []).map(mapMovementRow)));
    } catch (err: any) {
      console.error('Error fetching historial day:', err);
      toast({
        title: 'Error',
        description: err.message ?? 'No se pudieron cargar los movimientos',
        variant: 'destructive',
      });
      setMovements([]);
    } finally {
      setLoading(false);
    }
  };

  /** Movimientos en un rango de días (máx. {MAX_RANGE_DAYS} días, consulta filtrada en servidor). */
  const fetchMovementsForRange = async (fromKey: string, toKey: string) => {
    if (!userProfile?.company_id || !fromKey || !toKey) {
      setMovements([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setRangeTruncated(false);
    try {
      const { from, to } = normalizeRangeKeys(fromKey, toKey);
      const { startIso, endIso } = venezuelaRangeBoundsUtc(from, to);

      const { data, error } = await supabase
        .from('inventory_movements')
        .select(MOVEMENT_SELECT)
        .eq('company_id', userProfile.company_id)
        .gte('created_at', startIso)
        .lt('created_at', endIso)
        .order('created_at', { ascending: false })
        .limit(RANGE_FETCH_LIMIT);

      if (error) throw error;
      setMovements(consolidateHistorialMovements((data || []).map(mapMovementRow)));
      if ((data?.length ?? 0) >= RANGE_FETCH_LIMIT) {
        setRangeTruncated(true);
        toast({
          title: 'Muchos movimientos',
          description: `Se muestran los ${RANGE_FETCH_LIMIT} más recientes del rango. Acota fechas o usa modo un día.`,
        });
      }
    } catch (err: any) {
      console.error('Error fetching historial range:', err);
      toast({
        title: 'Error',
        description: err.message ?? 'No se pudieron cargar los movimientos del rango',
        variant: 'destructive',
      });
      setMovements([]);
    } finally {
      setLoading(false);
    }
  };

  const fetchSnapshots = async () => {
    if (!userProfile?.company_id) {
      setSnapshotsLoading(false);
      return;
    }
    setSnapshotsLoading(true);
    try {
      const { data, error } = await supabase
        .from('inventory_snapshots')
        .select(`
          id,
          store_id,
          total_products,
          total_stock,
          total_value_usd,
          qty_phones,
          qty_accessories,
          qty_services,
          captured_at,
          stores(name)
        `)
        .order('captured_at', { ascending: false })
        .limit(200);

      if (error) throw error;

      const rows: SnapshotRow[] = (data || []).map((s: any) => ({
        id: s.id,
        store_id: s.store_id,
        store_name: s.stores?.name ?? '—',
        total_products: s.total_products ?? 0,
        total_stock: s.total_stock ?? 0,
        total_value_usd: Number(s.total_value_usd ?? 0),
        qty_phones: s.qty_phones ?? 0,
        qty_accessories: s.qty_accessories ?? 0,
        qty_services: s.qty_services ?? 0,
        captured_at: s.captured_at,
      }));
      setSnapshots(rows);
    } catch (err: any) {
      console.error('Error fetching snapshots:', err);
      toast({
        title: 'Error',
        description: err.message ?? 'No se pudieron cargar los cierres',
        variant: 'destructive',
      });
      setSnapshots([]);
    } finally {
      setSnapshotsLoading(false);
    }
  };

  const handleCaptureSnapshot = async () => {
    if (!userProfile?.company_id) return;
    setSnapshotCapturing(true);
    try {
      const { data, error } = await supabase.rpc('request_inventory_snapshot', {
        p_captured_at: new Date().toISOString(),
      });
      if (error) throw error;
      toast({
        title: 'Snapshot capturado',
        description: `Se registraron ${data ?? 0} tiendas en el cierre de inventario.`,
        variant: 'success',
      });
      await fetchSnapshots();
    } catch (err: any) {
      console.error('Error al capturar snapshot:', err);
      toast({
        title: 'Error',
        description: err.message ?? 'No se pudo ejecutar el snapshot',
        variant: 'destructive',
      });
    } finally {
      setSnapshotCapturing(false);
    }
  };

  useEffect(() => {
    void fetchDateKeys();
  }, [userProfile?.company_id]);

  const selectedDateIndex = selectedDateKey ? datesList.indexOf(selectedDateKey) : -1;

  useEffect(() => {
    if (!userProfile?.company_id) return;

    if (dateFilterMode === 'day') {
      if (!selectedDateKey) {
        setMovements([]);
        setLoading(false);
        return;
      }
      setRangeTruncated(false);
      void fetchMovementsForDay(selectedDateKey);
      return;
    }

    if (!rangeFromKey || !rangeToKey) {
      setMovements([]);
      setLoading(false);
      return;
    }

    const { from, to } = normalizeRangeKeys(rangeFromKey, rangeToKey);
    if (dayCountInclusive(from, to) > MAX_RANGE_DAYS) {
      setMovements([]);
      setLoading(false);
      return;
    }
    void fetchMovementsForRange(from, to);
  }, [userProfile?.company_id, dateFilterMode, selectedDateKey, rangeFromKey, rangeToKey]);

  useEffect(() => {
    fetchSnapshots();
  }, [userProfile?.company_id]);

  useEffect(() => {
    const fetchStores = async () => {
      if (!userProfile?.company_id) return;
      const { data } = await supabase
        .from('stores')
        .select('id, name')
        .eq('company_id', userProfile.company_id)
        .eq('active', true)
        .order('name');
      setStores((data as StoreOption[]) ?? []);
    };
    fetchStores();
  }, [userProfile?.company_id]);

  const filteredMovements = useMemo(
    () => applyMovementFilters(movements, movementTypeFilter, storeFilter, debouncedSearch),
    [movements, movementTypeFilter, storeFilter, debouncedSearch]
  );

  const movementsGroupedByDay = useMemo(() => {
    const map = new Map<string, HistorialOperation[]>();
    for (const op of filteredMovements) {
      const day = venezuelaDateKeyFromIso(op.primary.created_at);
      if (!day) continue;
      if (!map.has(day)) map.set(day, []);
      map.get(day)!.push(op);
    }
    return Array.from(map.entries()).sort(([a], [b]) => b.localeCompare(a));
  }, [filteredMovements]);

  const storeScopedMovements = useMemo(
    () => applyHistorialOperationFilters(movements, 'ALL', storeFilter, ''),
    [movements, storeFilter]
  );

  const dailyTotalsByCategory = useMemo(
    () => totalsByCategory(storeScopedMovements, storeFilter),
    [storeScopedMovements, storeFilter]
  );

  const activeRange =
    rangeFromKey && rangeToKey ? normalizeRangeKeys(rangeFromKey, rangeToKey) : null;
  const activeRangeDayCount =
    activeRange ? dayCountInclusive(activeRange.from, activeRange.to) : 0;
  const rangeTooWide = activeRange !== null && activeRangeDayCount > MAX_RANGE_DAYS;

  const formatFecha = (iso: string) => {
    try {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return '—';
      return d.toLocaleString('es-VE', {
        timeZone: 'America/Caracas',
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
    } catch {
      return '—';
    }
  };

  const formatFechaConSegundos = (iso: string) => {
    try {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return '—';
      return d.toLocaleString('es-VE', {
        timeZone: 'America/Caracas',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      });
    } catch {
      return '—';
    }
  };

  const getMovementIcon = (op: HistorialOperation) => {
    if (op.category === 'VENTAS') return <Receipt className="w-4 h-4 text-emerald-400" />;
    if (op.category === 'AUMENTOS') return <ArrowDown className="w-4 h-4 text-blue-400" />;
    if (op.category === 'DISMINUCIONES') return <ArrowUp className="w-4 h-4 text-red-400" />;
    if (op.category === 'RESTITUCIONES') return <RefreshCw className="w-4 h-4 text-violet-400" />;
    if (op.category === 'OTROS') return <Activity className="w-4 h-4 text-slate-300" />;
    return <ArrowRightLeft className="w-4 h-4 text-amber-400" />;
  };

  const getMovementBadge = (op: HistorialOperation) => {
    return (
      <Badge variant="outline" className={CATEGORY_COLORS[op.category] ?? 'bg-gray-500/20 text-gray-300'}>
        {op.pendingClassification ? 'Pendiente' : CATEGORY_LABELS[op.category]}
      </Badge>
    );
  };

  const getStoreDisplay = (m: MovementRow) => {
    if (m.type === 'TRANSFER' && m.store_from_name && m.store_to_name) {
      return `Desde ${m.store_from_name} → Hacia ${m.store_to_name}`;
    }
    return m.store_name;
  };

  const renderRecordDetails = (m: MovementRow, title: string) => (
    <div className="space-y-2 text-sm">
      <p className="text-xs uppercase tracking-wide text-muted-foreground">{title}</p>
      <div className="flex items-center gap-2 flex-wrap">
        <Store className="w-3 h-3 shrink-0 text-muted-foreground" />
        <span className="text-white/90">{getStoreDisplay(m)}</span>
      </div>
      <div className="flex items-center gap-2 flex-wrap">
        <User className="w-3 h-3 shrink-0 text-muted-foreground" />
        <span className="text-white/90">{m.user_name}</span>
      </div>
      {m.reason && <p className="text-white/80">{m.reason}</p>}
      {m.old_qty != null && m.new_qty != null && (
        <p className="font-mono text-white/70">
          Conciliación: {m.old_qty} → {m.new_qty}
        </p>
      )}
      <p className="text-xs text-muted-foreground flex items-center gap-1">
        <Clock className="w-3 h-3" />
        {formatFechaConSegundos(m.created_at)}
      </p>
    </div>
  );

  const formatCambio = (qty: number) => {
    if (qty > 0) return `+${qty}`;
    return String(qty);
  };

  const formatConciliacion = (old_qty: number | null, new_qty: number | null) => {
    if (old_qty == null || new_qty == null) return '—';
    return `${old_qty} → ${new_qty}`;
  };

  const formatSnapshotFecha = (iso: string) => {
    try {
      return format(parseISO(iso), "dd/MM/yyyy HH:mm", { locale: es });
    } catch {
      return '—';
    }
  };

  const formatUsd = (n: number) =>
    new Intl.NumberFormat('es-VE', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);

  const formatDateOnly = (iso: string) => {
    try {
      return format(parseISO(iso), 'dd/MM/yyyy', { locale: es });
    } catch {
      return '—';
    }
  };

  const goToOlderDay = () => {
    if (!selectedDateKey) return;
    if (selectedDateIndex >= 0 && selectedDateIndex < datesList.length - 1) {
      setSelectedDateKey(datesList[selectedDateIndex + 1]);
      return;
    }
    setSelectedDateKey(shiftDateKey(selectedDateKey, -1));
  };

  const goToNewerDay = () => {
    if (!selectedDateKey) return;
    if (selectedDateIndex > 0) {
      setSelectedDateKey(datesList[selectedDateIndex - 1]);
      return;
    }
    setSelectedDateKey(shiftDateKey(selectedDateKey, 1));
  };

  const renderCategoryTotalsBadges = (totals: HistorialTotals) => (
    <div className="flex flex-wrap gap-2">
      <Badge variant="outline" className={CATEGORY_COLORS.VENTAS + ' font-mono px-3 py-1'}>
        Ventas: {totals.VENTAS}
      </Badge>
      <Badge variant="outline" className={CATEGORY_COLORS.AUMENTOS + ' font-mono px-3 py-1'}>
        Aumentos: +{totals.AUMENTOS}
      </Badge>
      <Badge variant="outline" className={CATEGORY_COLORS.DISMINUCIONES + ' font-mono px-3 py-1'}>
        Disminuciones: {totals.DISMINUCIONES}
      </Badge>
      <Badge variant="outline" className={CATEGORY_COLORS.TRANSFERENCIAS + ' font-mono px-3 py-1'}>
        Transferencias: {totals.transferVolume} uds · neto {totals.transferNet >= 0 ? '+' : ''}{totals.transferNet}
      </Badge>
      <Badge variant="outline" className={CATEGORY_COLORS.RESTITUCIONES + ' font-mono px-3 py-1'}>
        Restituciones: +{totals.RESTITUCIONES}
      </Badge>
      <Badge variant="outline" className={CATEGORY_COLORS.OTROS + ' font-mono px-3 py-1'}>
        Otros: {totals.OTROS >= 0 ? '+' : ''}{totals.OTROS}
      </Badge>
    </div>
  );

  const renderMovementRows = (items: HistorialOperation[]) =>
    items.map((op) => {
      const m = op.primary;
      const isExpanded = expandedMovementId === op.id;
      return (
        <React.Fragment key={op.id}>
          <TableRow className={isExpanded ? 'bg-white/10' : ''}>
            <TableCell className="text-sm font-mono text-white/80">
              {formatFecha(m.created_at)}
            </TableCell>
            <TableCell>
              <div className="flex items-center gap-2">
                {getMovementIcon(op)}
                <div>
                  <div className="font-medium text-white">{m.product_name}</div>
                  <div className="text-xs text-muted-foreground font-mono">{m.product_sku}</div>
                </div>
              </div>
            </TableCell>
            <TableCell className="text-center">{getMovementBadge(op)}</TableCell>
            <TableCell
              className={`text-right font-semibold ${
                m.qty >= 0 ? 'text-emerald-300' : 'text-red-300'
              }`}
            >
              {m.qty >= 0 ? '+' : ''}{m.qty}
            </TableCell>
            <TableCell className="text-center">
              <Button
                size="sm"
                variant="outline"
                onClick={() => setExpandedMovementId(isExpanded ? null : op.id)}
                className="text-xs border-white/30 hover:bg-white/10"
              >
                {isExpanded ? (
                  <>
                    <ChevronUp className="h-3 w-3 mr-1" />
                    Ocultar
                  </>
                ) : (
                  <>
                    <ChevronDown className="h-3 w-3 mr-1" />
                    Ver detalles
                  </>
                )}
              </Button>
            </TableCell>
          </TableRow>
          {isExpanded && (
            <TableRow>
              <TableCell colSpan={5} className="glass-muted-dark p-4 border-l-4 border-l-blue-400/50">
                <div className="flex items-center gap-2 mb-2">
                  <Package className="w-4 h-4 text-blue-400" />
                  <h4 className="font-semibold text-sm text-white">Detalles de la transacción</h4>
                </div>
                <div className="space-y-4">
                  {renderRecordDetails(m, 'Registro operativo')}
                  {op.auditRecords.map((audit) => (
                    <div key={audit.id} className="pt-3 border-t border-white/10">
                      {renderRecordDetails(audit, 'Auditoría automática consolidada')}
                    </div>
                  ))}
                </div>
              </TableCell>
            </TableRow>
          )}
        </React.Fragment>
      );
    });

  const renderMovementsTable = (items: HistorialOperation[], emptyMessage: string) => {
    if (items.length === 0) {
      return <p className="text-center text-muted-foreground py-12">{emptyMessage}</p>;
    }
    return (
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-[100px]">Hora</TableHead>
            <TableHead>Producto</TableHead>
            <TableHead className="text-center">Tipo</TableHead>
            <TableHead className="text-right">Cambio</TableHead>
            <TableHead className="text-center">Detalles</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>{renderMovementRows(items)}</TableBody>
      </Table>
    );
  };

  // Agrupar snapshots por fecha (día). Por cada día y tienda, solo el más reciente (evita duplicados y filas con 0 en categorías).
  const snapshotsByDate = useMemo(() => {
    const byDate = new Map<string, SnapshotRow[]>();
    snapshots.forEach((s) => {
      const day = s.captured_at.slice(0, 10);
      if (!byDate.has(day)) byDate.set(day, []);
      byDate.get(day)!.push(s);
    });
    // Por cada día: una sola fila por tienda = la de captured_at más reciente
    byDate.forEach((rows, day) => {
      const byStore = new Map<string, SnapshotRow>();
      rows.forEach((r) => {
        const existing = byStore.get(r.store_id);
        if (!existing || r.captured_at > existing.captured_at) byStore.set(r.store_id, r);
      });
      byDate.set(day, Array.from(byStore.values()).sort((a, b) => a.store_name.localeCompare(b.store_name)));
    });
    return Array.from(byDate.entries()).sort(([a], [b]) => b.localeCompare(a));
  }, [snapshots]);

  return (
    <div className="container mx-auto p-6 space-y-6 min-h-screen">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h1 className="text-3xl font-bold flex items-center gap-2">
            <History className="w-8 h-8" />
            Historial
          </h1>
          <p className="text-muted-foreground">
            Cierres diarios de inventario por categoría y movimientos de stock
          </p>
        </div>
      </div>

      <Tabs defaultValue="movimientos" className="w-full">
        <TabsList className="grid w-full max-w-md grid-cols-2 glass-panel-dense">
          <TabsTrigger value="movimientos" className="flex items-center gap-2">
            <ListOrdered className="w-4 h-4" />
            Movimientos
          </TabsTrigger>
          <TabsTrigger value="cierres" className="flex items-center gap-2">
            <CalendarCheck className="w-4 h-4" />
            Cierres diarios
          </TabsTrigger>
        </TabsList>

        <TabsContent value="movimientos" className="space-y-6 mt-6">
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input
                  placeholder="Buscar producto, SKU, razón..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="pl-9 glass-input"
                />
              </div>
              <Select value={storeFilter} onValueChange={setStoreFilter}>
                <SelectTrigger className="w-[220px] glass-panel-dense border-white/20">
                  <SelectValue placeholder="Todas las sucursales" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todas las sucursales</SelectItem>
                  {stores.map((s) => (
                    <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <Card className="glass-panel-dense border-white/10">
              <CardContent className="p-4 space-y-4">
                <div className="flex flex-wrap items-center gap-3">
                  <Label className="text-sm text-muted-foreground shrink-0">Consulta:</Label>
                  <Select
                    value={dateFilterMode}
                    onValueChange={(v) => setDateFilterMode(v as DateFilterMode)}
                  >
                    <SelectTrigger className="w-[180px] glass-panel-dense border-white/20">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="day">Un día</SelectItem>
                      <SelectItem value="range">Rango de días</SelectItem>
                    </SelectContent>
                  </Select>
                  {dateFilterMode === 'day' ? (
                    <>
                      <Select
                        value={selectedDateKey ?? undefined}
                        onValueChange={setSelectedDateKey}
                        disabled={datesLoading || datesList.length === 0}
                      >
                        <SelectTrigger className="w-[200px] glass-panel-dense border-white/20">
                          <SelectValue placeholder="Día con movimientos" />
                        </SelectTrigger>
                        <SelectContent>
                          {datesList.map((d) => (
                            <SelectItem key={d} value={d}>
                              {formatDateOnly(`${d}T12:00:00`)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Popover open={showDayCalendar} onOpenChange={setShowDayCalendar}>
                        <PopoverTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="glass-panel-dense"
                          >
                            <CalendarIcon className="w-4 h-4 mr-2" />
                            Calendario
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent className="w-auto p-0" align="start">
                          <Calendar
                            mode="single"
                            selected={selectedDateKey ? parseDateKey(selectedDateKey) : undefined}
                            onSelect={(date) => {
                              if (date) {
                                setSelectedDateKey(dateKeyFromDate(date));
                                setShowDayCalendar(false);
                              }
                            }}
                            initialFocus
                          />
                        </PopoverContent>
                      </Popover>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="glass-panel-dense"
                        disabled={!selectedDateKey}
                        onClick={goToOlderDay}
                  >
                    ← Día anterior
                  </Button>
                  <span className="text-sm font-medium text-white min-w-[120px] text-center">
                        {selectedDateKey ? formatDateOnly(`${selectedDateKey}T12:00:00`) : '—'}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="glass-panel-dense"
                        disabled={!selectedDateKey}
                        onClick={goToNewerDay}
                  >
                    Día siguiente →
                  </Button>
                      {selectedDateIndex >= 0 && (
                  <span className="text-xs text-muted-foreground">
                          {selectedDateIndex + 1} / {datesList.length} con actividad
                  </span>
                      )}
                    </>
                  ) : (
                    <>
                      <div className="flex items-center gap-2">
                        <Label htmlFor="hist-range-from" className="text-sm whitespace-nowrap">
                          Desde:
                        </Label>
                        <Popover open={showRangeFromCalendar} onOpenChange={setShowRangeFromCalendar}>
                          <PopoverTrigger asChild>
                            <div className="relative">
                              <Input
                                id="hist-range-from"
                                type="text"
                                value={rangeFromKey ?? ''}
                                readOnly
                                className="w-[140px] pr-8 glass-input cursor-pointer"
                                placeholder="yyyy-mm-dd"
                              />
                              <CalendarIcon className="absolute right-2 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
                </div>
                          </PopoverTrigger>
                          <PopoverContent className="w-auto p-0" align="start">
                            <Calendar
                              mode="single"
                              selected={rangeFromKey ? parseDateKey(rangeFromKey) : undefined}
                              onSelect={(date) => {
                                if (date) {
                                  setRangeFromKey(dateKeyFromDate(date));
                                  setShowRangeFromCalendar(false);
                                }
                              }}
                              initialFocus
                            />
                          </PopoverContent>
                        </Popover>
                      </div>
                      <div className="flex items-center gap-2">
                        <Label htmlFor="hist-range-to" className="text-sm whitespace-nowrap">
                          Hasta:
                        </Label>
                        <Popover open={showRangeToCalendar} onOpenChange={setShowRangeToCalendar}>
                          <PopoverTrigger asChild>
                            <div className="relative">
                              <Input
                                id="hist-range-to"
                                type="text"
                                value={rangeToKey ?? ''}
                                readOnly
                                className="w-[140px] pr-8 glass-input cursor-pointer"
                                placeholder="yyyy-mm-dd"
                              />
                              <CalendarIcon className="absolute right-2 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
                            </div>
                          </PopoverTrigger>
                          <PopoverContent className="w-auto p-0" align="start">
                            <Calendar
                              mode="single"
                              selected={rangeToKey ? parseDateKey(rangeToKey) : undefined}
                              onSelect={(date) => {
                                if (date) {
                                  setRangeToKey(dateKeyFromDate(date));
                                  setShowRangeToCalendar(false);
                                }
                              }}
                              initialFocus
                            />
                          </PopoverContent>
                        </Popover>
                      </div>
                      {activeRange && (
                        <Badge variant="outline" className="font-mono border-white/20">
                          {activeRangeDayCount} día{activeRangeDayCount !== 1 ? 's' : ''}
                        </Badge>
                      )}
                      {rangeTooWide && (
                        <span className="text-xs text-red-400">
                          Máximo {MAX_RANGE_DAYS} días por consulta
                        </span>
                      )}
                      {rangeTruncated && (
                        <span className="text-xs text-amber-400">
                          Resultados truncados ({RANGE_FETCH_LIMIT} filas)
                        </span>
                      )}
                    </>
              )}
            </div>
                <p className="text-xs text-muted-foreground">
                  {dateFilterMode === 'day'
                    ? 'Carga solo el día seleccionado en servidor (rápido). Puedes elegir cualquier fecha en calendario.'
                    : `Consulta hasta ${MAX_RANGE_DAYS} días en una sola petición; los movimientos se agrupan por día.`}
                </p>
              </CardContent>
            </Card>

            {/* Totales del día o del rango */}
            {(dateFilterMode === 'day' ? selectedDateKey : activeRange && !rangeTooWide) && (
              <Card className="glass-panel-dense border-white/10">
                <CardContent className="p-4">
                  <p className="text-sm font-semibold text-white/90 mb-3">
                    {dateFilterMode === 'day'
                      ? 'Totales del día'
                      : `Totales del rango (${activeRangeDayCount} día${activeRangeDayCount !== 1 ? 's' : ''})`}
                  </p>
                  {renderCategoryTotalsBadges(dailyTotalsByCategory)}
                </CardContent>
              </Card>
            )}

            {/* Sub-pestañas por categoría (Ventas primero, luego Aumentos, Disminuciones, Transferencias) */}
            <Tabs value={movementTypeFilter} onValueChange={(v) => setMovementTypeFilter(v as MovementTypeFilter)} className="w-full">
              <TabsList className="flex flex-wrap gap-2 h-auto p-1 bg-transparent border-0">
                <TabsTrigger
                  value="ALL"
                  className="text-xs font-medium text-white/90 data-[state=active]:bg-white/20 data-[state=active]:text-white border border-white/20"
                >
                  Todos
                </TabsTrigger>
                <TabsTrigger
                  value="VENTAS"
                  className="text-xs font-medium text-emerald-300 data-[state=active]:bg-emerald-500 data-[state=active]:text-white border border-emerald-400/50"
                >
                  Ventas
                </TabsTrigger>
                <TabsTrigger
                  value="AUMENTOS"
                  className="text-xs font-medium text-blue-300 data-[state=active]:bg-blue-500 data-[state=active]:text-white border border-blue-400/50"
                >
                  Aumentos
                </TabsTrigger>
                <TabsTrigger
                  value="DISMINUCIONES"
                  className="text-xs font-medium text-red-300 data-[state=active]:bg-red-500 data-[state=active]:text-white border border-red-400/50"
                >
                  Disminuciones
                </TabsTrigger>
                <TabsTrigger
                  value="TRANSFERENCIAS"
                  className="text-xs font-medium text-amber-300 data-[state=active]:bg-amber-500 data-[state=active]:text-white border border-amber-400/50"
                >
                  Transferencias
                </TabsTrigger>
                <TabsTrigger
                  value="RESTITUCIONES"
                  className="text-xs font-medium text-violet-300 data-[state=active]:bg-violet-500 data-[state=active]:text-white border border-violet-400/50"
                >
                  Restituciones
                </TabsTrigger>
                <TabsTrigger
                  value="OTROS"
                  className="text-xs font-medium text-slate-300 data-[state=active]:bg-slate-500 data-[state=active]:text-white border border-slate-400/50"
                >
                  Otros
                </TabsTrigger>
              </TabsList>
              {CATEGORY_TAB_VALUES.map((tabValue) => (
                <TabsContent key={tabValue} value={tabValue} className="mt-4">
                  <Card className="glass-panel-dense">
                    <CardContent className="p-0">
                      <div className="overflow-x-auto">
                        {loading || datesLoading ? (
                          <div className="flex items-center justify-center py-12">
                            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
                          </div>
                        ) : dateFilterMode === 'day' && !selectedDateKey ? (
                          <p className="text-center text-muted-foreground py-12">Selecciona una fecha.</p>
                        ) : dateFilterMode === 'range' && rangeTooWide ? (
                          <p className="text-center text-muted-foreground py-12">
                            El rango supera {MAX_RANGE_DAYS} días. Acota las fechas para consultar.
                          </p>
                        ) : dateFilterMode === 'range' && (!rangeFromKey || !rangeToKey) ? (
                          <p className="text-center text-muted-foreground py-12">
                            Selecciona fecha desde y hasta.
                          </p>
                        ) : dateFilterMode === 'day' ? (
                          renderMovementsTable(
                            filteredMovements,
                            `No hay movimientos para esta fecha${tabValue !== 'ALL' ? ` de categoría ${tabValue}` : ''}.`
                          )
                        ) : movementsGroupedByDay.length === 0 ? (
                          <p className="text-center text-muted-foreground py-12">
                            No hay movimientos en el rango{tabValue !== 'ALL' ? ` de categoría ${tabValue}` : ''}.
                          </p>
                        ) : (
                          <div className="divide-y divide-white/10">
                            {movementsGroupedByDay.map(([dayKey, dayItems]) => {
                              const dayRaw = storeScopedMovements.filter(
                                (op) => venezuelaDateKeyFromIso(op.primary.created_at) === dayKey
                              );
                              const dayTotals = totalsByCategory(dayRaw, storeFilter);
                                return (
                                <div key={dayKey} className="py-4 px-2 space-y-3">
                                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                                    <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                                      <CalendarIcon className="w-4 h-4 text-muted-foreground" />
                                      {formatDateOnly(`${dayKey}T12:00:00`)}
                                      <span className="text-xs font-normal text-muted-foreground">
                                        ({dayItems.length} mov.)
                                      </span>
                                    </h3>
                                    <div className="flex flex-wrap gap-1 scale-90 origin-left sm:origin-right">
                                      {renderCategoryTotalsBadges(dayTotals)}
                                          </div>
                                        </div>
                                  {renderMovementsTable(
                                    dayItems,
                                    `Sin movimientos${tabValue !== 'ALL' ? ` de ${tabValue}` : ''} este día.`
                                  )}
                                          </div>
                                );
                              })}
                          </div>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                </TabsContent>
              ))}
            </Tabs>
          </div>
        </TabsContent>

        <TabsContent value="cierres" className="space-y-6 mt-6">
          <Card className="glass-panel-dense">
            <CardContent className="p-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-4">
                <div>
                  <h2 className="text-lg font-semibold flex items-center gap-2 mb-1">
                    <CalendarCheck className="w-5 h-5" />
                    Resumen de Cierres
                  </h2>
                  <p className="text-sm text-muted-foreground">
                    Unidades por categoría por tienda (coincide con Estadísticas). Cron a 00:00 Venezuela (04:00 UTC).
                  </p>
                </div>
                {(userProfile?.role === 'admin' || userProfile?.role === 'master_admin') && (
                  <Button
                    onClick={handleCaptureSnapshot}
                    disabled={snapshotCapturing}
                    className="shrink-0"
                  >
                    <RefreshCw className={`w-4 h-4 mr-2 ${snapshotCapturing ? 'animate-spin' : ''}`} />
                    {snapshotCapturing ? 'Capturando...' : 'Capturar snapshot ahora'}
                  </Button>
                )}
              </div>
              {snapshotsLoading ? (
                <div className="flex items-center justify-center py-12">
                  <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
                </div>
              ) : snapshots.length === 0 ? (
                <p className="text-center text-muted-foreground py-12">
                  No hay cierres registrados. Usa el botón arriba o espera al cron a las 00:00.
                </p>
              ) : (
                <div className="space-y-3">
                  {snapshotsByDate.map(([day, rows]) => {
                    const totalPhones = rows.reduce((a, s) => a + s.qty_phones, 0);
                    const totalAcc = rows.reduce((a, s) => a + s.qty_accessories, 0);
                    const totalServ = rows.reduce((a, s) => a + s.qty_services, 0);
                    const totalUnits = totalPhones + totalAcc + totalServ;
                    const totalValue = rows.reduce((a, s) => a + s.total_value_usd, 0);
                    const isExpanded = expandedCierreDay === day;
                    return (
                      <div key={day} className="border border-white/10 rounded-lg overflow-hidden">
                        {/* Resumen compacto por día */}
                        <div
                          className="flex flex-wrap items-center justify-between gap-4 p-4 cursor-pointer hover:bg-white/5 transition-colors"
                          onClick={() => setExpandedCierreDay(isExpanded ? null : day)}
                        >
                          {/* Izquierda: Fecha */}
                          <div className="shrink-0">
                            <span className="text-sm text-muted-foreground">Fecha: </span>
                            <span className="font-semibold text-white/95">{formatDateOnly(rows[0]?.captured_at ?? day)}</span>
                          </div>

                          {/* Centro: Badges de categorías */}
                          <div className="flex flex-wrap gap-2 justify-center flex-1 min-w-0">
                            <Badge variant="outline" className="bg-blue-500/10 border-blue-400/50 text-blue-400 font-mono px-3 py-1.5">
                              <Smartphone className="w-3.5 h-3.5 mr-1.5 shrink-0" /> Teléfonos: <strong className="font-bold ml-0.5">{totalPhones}</strong>
                            </Badge>
                            <Badge variant="outline" className="bg-green-500/10 border-green-400/50 text-green-400 font-mono px-3 py-1.5">
                              <Headphones className="w-3.5 h-3.5 mr-1.5 shrink-0" /> Accesorios: <strong className="font-bold ml-0.5">{totalAcc}</strong>
                            </Badge>
                            <Badge variant="outline" className="bg-amber-500/10 border-amber-400/50 text-amber-400 font-mono px-3 py-1.5">
                              <Wrench className="w-3.5 h-3.5 mr-1.5 shrink-0" /> Servicio técnico: <strong className="font-bold ml-0.5">{totalServ}</strong>
                            </Badge>
                          </div>

                          {/* Derecha: Total, USD y botón */}
                          <div className="flex items-center gap-4 shrink-0">
                            <div className="flex items-center gap-4 text-right">
                              <span className="text-sm font-mono text-white/90">
                                Total: <strong className="font-bold text-white">{totalUnits}</strong>
                              </span>
                              <span className="text-sm font-semibold text-emerald-300 font-mono">{formatUsd(totalValue)}</span>
                            </div>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={(e) => { e.stopPropagation(); setExpandedCierreDay(isExpanded ? null : day); }}
                            >
                              {isExpanded ? <ChevronUp className="h-4 w-4 mr-1" /> : <ChevronDown className="h-4 w-4 mr-1" />}
                              {isExpanded ? 'Ocultar' : 'Ver detalles'}
                            </Button>
                          </div>
                        </div>
                        {/* Detalle por sucursal (expandible) */}
                        {isExpanded && (
                          <div className="border-t border-white/10 p-4 bg-white/5">
                            <p className="text-xs text-muted-foreground mb-3">Totalización por sucursal y categoría</p>
                            <div className="overflow-x-auto rounded-md border border-white/10">
                              <table className="w-full glass-table">
                                <thead>
                                  <tr>
                                    <th className="text-left py-3 px-4">Tienda</th>
                                    <th className="text-right py-3 px-4 text-blue-400">
                                      <span className="inline-flex items-center gap-1"><Smartphone className="w-3.5 h-3.5" /> Teléfonos</span>
                                    </th>
                                    <th className="text-right py-3 px-4 text-green-400">
                                      <span className="inline-flex items-center gap-1"><Headphones className="w-3.5 h-3.5" /> Accesorios</span>
                                    </th>
                                    <th className="text-right py-3 px-4 text-amber-400">
                                      <span className="inline-flex items-center gap-1"><Wrench className="w-3.5 h-3.5" /> Servicio técnico</span>
                                    </th>
                                    <th className="text-right py-3 px-4">Total</th>
                                    <th className="text-right py-3 px-4">Valor USD</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {rows.map((s) => {
                                    const rowTotal = s.qty_phones + s.qty_accessories + s.qty_services;
                                    return (
                                      <tr key={s.id}>
                                        <td className="py-3 px-4 font-medium text-white/95">{s.store_name}</td>
                                        <td className="py-3 px-4 text-right font-mono text-blue-400">{s.qty_phones}</td>
                                        <td className="py-3 px-4 text-right font-mono text-green-400">{s.qty_accessories}</td>
                                        <td className="py-3 px-4 text-right font-mono text-amber-400">{s.qty_services}</td>
                                        <td className="py-3 px-4 text-right text-white font-mono font-semibold">{rowTotal}</td>
                                        <td className="py-3 px-4 text-right text-white font-mono">{formatUsd(s.total_value_usd)}</td>
                                      </tr>
                                    );
                                  })}
                                  <tr className="bg-white/10 font-semibold">
                                    <td className="py-3 px-4 text-white">TOTAL</td>
                                    <td className="py-3 px-4 text-right font-mono text-blue-400">{totalPhones}</td>
                                    <td className="py-3 px-4 text-right font-mono text-green-400">{totalAcc}</td>
                                    <td className="py-3 px-4 text-right font-mono text-amber-400">{totalServ}</td>
                                    <td className="py-3 px-4 text-right font-mono text-white">{totalUnits}</td>
                                    <td className="py-3 px-4 text-right font-mono text-white">{formatUsd(totalValue)}</td>
                                  </tr>
                                </tbody>
                              </table>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
};
