import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
 
import { 
  Search, 
  ShoppingCart, 
  User, 
  CreditCard, 
  Banknote, 
  DollarSign, 
  Edit,
  Scan,
  Minus,
  Plus,
  Trash2,
  Check,
  X,
  Smartphone,
  Smartphone as Mobile,
  Zap,
  Coins,
  Store,
  Loader2,
  ChevronLeft,
  ChevronRight,
  AlertCircle
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { useAuth } from "@/contexts/AuthContext";
import { useStore } from "@/contexts/StoreContext";
import CustomerSelector from "@/components/pos/CustomerSelector";
import { SaleCompletionModal } from "@/components/pos/SaleCompletionModal";
import { IMEIModal } from "@/components/pos/IMEIModal";
import { Label } from "@/components/ui/label";
import { buildInvoiceHtml, printInvoiceHtml, type InvoiceSaleData } from "@/utils/printInvoice";
import {
  RECEIPT_COPY_SAVE_FAILED,
  canPersistOriginalPendingReceiptCopy,
  extractProcessSaleId,
  extractProcessSaleInvoiceNumber,
  resolvePendingSaleCashierId,
  saveSaleReceiptCopy,
} from "@/utils/saleReceiptCopy";
import { createSupabaseReceiptCopyStore } from "@/utils/saleReceiptCopyClient";
import { useSystemSettings } from "@/hooks/useSystemSettings";
import { useToast } from "@/hooks/use-toast";
import { useDebounce } from "@/hooks/useDebounce";
import { PosProductListSkeleton } from "@/components/inventory/InventoryLoadingSkeletons";
import { useBcv } from "@/contexts/BcvContext";
import { getCartPhoneImeiValidation, isValidImeiValue } from "@/utils/phoneImeiValidation";
import { invalidateInventoryDerivedCaches } from "@/utils/invalidateInventoryDerivedCaches";
import {
  type FinancingInitialMode,
  activateExclusiveFinancingProvider,
  buildProcessSaleFinancingFields,
  calculateAmountFromPercentage,
  derivePercentageFromAmount,
  isFinancingInitialReady,
  isStep4FinancingContinueAllowed,
  normalizePercentage,
  parseUsdInitialInput,
  snapToNearestFive,
  switchFinancingInitialMode,
} from "@/utils/financingInitialInput";
import {
  PENDING_SALE_NOTICE,
  UNCONFIRMED_LOCAL_SALE_NOTICE,
  clearPendingCartLock,
  decidePendingCartRestore,
  isNetworkError,
  listVisiblePendingSales,
  loadOfflineSales,
  persistPendingCartLock,
  readPendingCartLock,
  shouldReleaseLockedCartAfterSync,
  storeOfflineSale,
  syncPendingSalesQueue,
  type PendingSaleRecord,
  type VisiblePendingSale,
} from "@/utils/posPendingSales";
// import { CashRegisterWidget } from "@/components/cash-register/CashRegisterWidget";

interface CartItem {
  id: string;
  name: string;
  price: number;
  originalPrice: number;
  quantity: number;
  sku: string;
  barcode?: string;
  category?: string; // Agregar categoría
  imei?: string; // Agregar IMEI
  imeis?: string[]; // Agregar array de IMEIs para múltiples teléfonos
}

interface Product {
  id: string;
  name: string;
  sale_price_usd?: number;
  sku: string;
  barcode?: string;
  category?: string;
}

import { PRODUCT_CATEGORIES } from '@/constants/categories';

interface Customer {
  id: string;
  name: string;
  email?: string;
  phone?: string;
  address?: string;
  id_number?: string;
}

interface PaymentMethod {
  id: string;
  name: string;
  icon: any;
  customIcon: string | null;
  customSize: string | null;
  customText?: string;
}

const getDayBoundaries = (date = new Date()) => {
  const start = new Date(date);
  start.setHours(0, 0, 0, 0);
  const end = new Date(date);
  end.setHours(23, 59, 59, 999);
  return { start, end };
};

export default function POS() {
  const { userProfile } = useAuth();
  const { selectedStore, selectedStoreId, availableStores, setSelectedStore, setSelectedStoreId, loading: storeLoading } = useStore();
  const { getTaxRate, getReceiptFooter } = useSystemSettings();
  const [cart, setCart] = useState<CartItem[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [productStock, setProductStock] = useState<Record<string, number>>({});
  const [searchTerm, setSearchTerm] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const searchRequestIdRef = useRef(0);
  const lastFetchedSearchRef = useRef('');
  const debouncedSearchTerm = useDebounce(searchTerm, 180);
  const [isSearching, setIsSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [scanMode, setScanMode] = useState(false); // búsqueda por texto por defecto
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState<string>("");
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [isKreceEnabled, setIsKreceEnabled] = useState(false);
  const [kreceInitialAmount, setKreceInitialAmount] = useState<number>(0);
  const [kreceInitialPaymentMethod, setKreceInitialPaymentMethod] = useState<string>("cash_usd");
  // ✅ Estado local para input de porcentaje Krece (permite valores vacíos temporalmente)
  const [krecePercentageInput, setKrecePercentageInput] = useState<string>("");
  const [kreceUsdInput, setKreceUsdInput] = useState<string>("");
  const [kreceInitialMode, setKreceInitialMode] = useState<FinancingInitialMode>("percentage");
  const kreceInputRef = useRef<HTMLInputElement>(null);
  
  // Cashea financing state
  const [isCasheaEnabled, setIsCasheaEnabled] = useState(false);
  const [casheaInitialAmount, setCasheaInitialAmount] = useState<number>(0);
  const [casheaInitialPaymentMethod, setCasheaInitialPaymentMethod] = useState<string>("cash_usd");
  // ✅ Estado local para input de porcentaje Cashea (permite valores vacíos temporalmente)
  const [casheaPercentageInput, setCasheaPercentageInput] = useState<string>("");
  const [casheaUsdInput, setCasheaUsdInput] = useState<string>("");
  const [casheaInitialMode, setCasheaInitialMode] = useState<FinancingInitialMode>("percentage");
  const casheaInputRef = useRef<HTMLInputElement>(null);
  
  // ✅ Forzar color del placeholder con CSS global
  useEffect(() => {
    // Crear o actualizar estilos para los placeholders
    let styleElement = document.getElementById('percentage-input-placeholder-styles');
    if (!styleElement) {
      styleElement = document.createElement('style');
      styleElement.id = 'percentage-input-placeholder-styles';
      document.head.appendChild(styleElement);
    }
    styleElement.textContent = `
      #krece-percentage-input::placeholder,
      #cashea-percentage-input::placeholder,
      #krece-usd-input::placeholder,
      #cashea-usd-input::placeholder {
        color: #374151 !important;
        opacity: 1 !important;
      }
      .dark #krece-percentage-input::placeholder,
      .dark #cashea-percentage-input::placeholder,
      .dark #krece-usd-input::placeholder,
      .dark #cashea-usd-input::placeholder {
        color: #d1d5db !important;
        opacity: 1 !important;
      }
    `;
  }, []);
  
  // Mixed payments state
  const [isMixedPayment, setIsMixedPayment] = useState(false);
  const [mixedPayments, setMixedPayments] = useState<Array<{
    method: string;
    amount: number;
  }>>([]);
  
  const companyId = userProfile?.company_id ?? null;
  // For cashiers and managers, always use their assigned store (no selection allowed)
  // GERENTE tiene mismas restricciones de tienda que CAJERO
  const isRestrictedToStore = userProfile?.role === 'cashier' || userProfile?.role === 'manager';
  // 🔥 FIX: Usar selectedStoreId del contexto en lugar de selectedStore?.id
  // Para admins, selectedStoreId puede ser 'all' o un UUID válido
  // Para cashiers/managers, siempre usar assigned_store_id
  const resolvedStoreId = isRestrictedToStore
    ? (userProfile as any)?.assigned_store_id ?? null
    : (selectedStoreId && selectedStoreId !== 'all' ? selectedStoreId : null);
  
  // 🔥 VALIDACIÓN: Verificar que hay una tienda válida seleccionada
  const hasValidStore = resolvedStoreId !== null && resolvedStoreId !== 'all';
  // Estado para ventas offline pendientes de sincronización
  const pendingOfflineSalesRef = useRef<PendingSaleRecord[]>([]);
  const syncingOfflineSalesRef = useRef(false);
  const pendingCartLockedRef = useRef(false);
  const unconfirmedSessionLockRef = useRef(false);
  const [pendingCartLocked, setPendingCartLocked] = useState(false);
  const [lockedPendingSaleId, setLockedPendingSaleId] = useState<string | null>(null);
  const [visiblePendingSales, setVisiblePendingSales] = useState<VisiblePendingSale[]>([]);
  const [pendingSaleNotice, setPendingSaleNotice] = useState<string | null>(null);
  const [pendingSyncFailed, setPendingSyncFailed] = useState(false);
  const prevStoreIdRef = useRef<string | null>(null); // Para detectar cambios de tienda (solo Admin)

  // 🔥 RESTAURACIÓN: Inicializar selectedStoreId automáticamente para cashiers/managers
  useEffect(() => {
    if (isRestrictedToStore && (userProfile as any)?.assigned_store_id && !selectedStoreId) {
      // Buscar la tienda asignada en availableStores y establecerla
      const assignedStore = availableStores.find(s => s.id === (userProfile as any)?.assigned_store_id);
      if (assignedStore) {
        setSelectedStore(assignedStore);
        setSelectedStoreId(assignedStore.id);
        setHasSelectedStoreInSession(true);
      }
    }
  }, [isRestrictedToStore, userProfile, availableStores, selectedStoreId, setSelectedStore, setSelectedStoreId]);

  const refreshVisiblePendingSales = useCallback(() => {
    const queue = loadOfflineSales();
    pendingOfflineSalesRef.current = queue;
    const visible = listVisiblePendingSales(queue, {
      companyId: userProfile?.company_id ?? null,
      storeId: resolvedStoreId,
      cashierId: userProfile?.id ?? null,
    });
    setVisiblePendingSales(visible);
    if (unconfirmedSessionLockRef.current) {
      setPendingSaleNotice(UNCONFIRMED_LOCAL_SALE_NOTICE);
    } else if (visible.length > 0) {
      setPendingSaleNotice(PENDING_SALE_NOTICE);
    } else if (!pendingCartLockedRef.current) {
      setPendingSaleNotice(null);
      setPendingSyncFailed(false);
    }
    return queue;
  }, [resolvedStoreId, userProfile?.company_id, userProfile?.id]);

  const unlockPendingCartUi = useCallback(() => {
    pendingCartLockedRef.current = false;
    unconfirmedSessionLockRef.current = false;
    setPendingCartLocked(false);
    setLockedPendingSaleId(null);
  }, []);

  const restorePendingCartLock = useCallback((queue: PendingSaleRecord[]) => {
    const decision = decidePendingCartRestore(
      queue,
      readPendingCartLock(),
      {
        companyId: userProfile?.company_id ?? null,
        storeId: resolvedStoreId,
        cashierId: userProfile?.id ?? null,
      },
      {
        cartLocked: pendingCartLockedRef.current,
        unconfirmedSessionLock: unconfirmedSessionLockRef.current,
      }
    );

    if (decision.action === 'keep_session_lock' || decision.action === 'ignore') {
      return;
    }

    if (decision.action === 'clear_locked_cart') {
      clearPendingCartLock();
      unlockPendingCartUi();
      setCart([]);
      return;
    }

    const pendingSale = decision.sale;
    pendingCartLockedRef.current = true;
    setPendingCartLocked(true);
    setLockedPendingSaleId(String(pendingSale.pendingSaleId ?? '').trim() || null);
    setPendingSaleNotice(PENDING_SALE_NOTICE);

    if (Array.isArray(pendingSale.cartSnapshot) && pendingSale.cartSnapshot.length > 0) {
      setCart(pendingSale.cartSnapshot as CartItem[]);
    }
    if (pendingSale.customer && typeof pendingSale.customer === 'object') {
      setSelectedCustomer(pendingSale.customer as Customer);
    }
    setHasSelectedStoreInSession(true);
    setCurrentStep(3);
  }, [resolvedStoreId, unlockPendingCartUi, userProfile?.company_id, userProfile?.id]);

  useEffect(() => {
    const queue = refreshVisiblePendingSales();
    restorePendingCartLock(queue);
  }, [refreshVisiblePendingSales, restorePendingCartLock]);


  // Unit price is edited directly on each line via input
  const [priceInputs, setPriceInputs] = useState<Record<string, string>>({});
  const [quantityInputs, setQuantityInputs] = useState<Record<string, string>>({});
  const [quantityErrors, setQuantityErrors] = useState<Record<string, string>>({});
  const [bcvRate, setBcvRate] = useState(41.73); // ✅ Tasa desde API (inicial)
  const [finalBcvRate, setFinalBcvRate] = useState(41.73); // ✅ Tasa final a usar (puede ser editada)
  const [isEditingBcvRate, setIsEditingBcvRate] = useState(false);
  const [bcvRateInput, setBcvRateInput] = useState("41.73");
  const [productView, setProductView] = useState<'cards' | 'list'>('cards');
  const [showSaleModal, setShowSaleModal] = useState(false);
  const [completedSaleData, setCompletedSaleData] = useState<any>(null);
  const [receiptCopyHtml, setReceiptCopyHtml] = useState<string | null>(null);
  const [receiptCopySaveFailed, setReceiptCopySaveFailed] = useState(false);
  const receiptCopyStoreRef = useRef(createSupabaseReceiptCopyStore());
  const [failedReceiptCopies, setFailedReceiptCopies] = useState<Array<{
    saleId: string;
    html: string;
    companyId: string;
    storeId: string;
  }>>([]);
  const [isProcessingSale, setIsProcessingSale] = useState(false);
  const [showPreValidationModal, setShowPreValidationModal] = useState(false);
  const [isSaleConfirmedAndCompleted, setIsSaleConfirmedAndCompleted] = useState(false);
  // Sistema de Wizard - Pasos obligatorios (PANELES INLINE - SIN MODALES)
  // 1 = Tienda, 2 = Cliente, 3 = Productos/Carrito, 4 = Pago, 5 = Resumen Final
  const [currentStep, setCurrentStep] = useState(1);
  const [hasSelectedStoreInSession, setHasSelectedStoreInSession] = useState(false);
  
  // Estado para el formulario de cliente inline
  const [idSearchTerm, setIdSearchTerm] = useState('');
  const [isSearchingCustomer, setIsSearchingCustomer] = useState(false);
  const [customerNotFound, setCustomerNotFound] = useState(false);
  const [showRegistrationForm, setShowRegistrationForm] = useState(false);
  const [newCustomer, setNewCustomer] = useState({
    name: '',
    id_number: '',
    phone: '',
    email: '',
    address: ''
  });
  
  // IMEI Modal states
  const [showIMEIModal, setShowIMEIModal] = useState(false);
  const [pendingProduct, setPendingProduct] = useState<Product | null>(null);
  
  // Toast para notificaciones
  const { toast } = useToast();
  const { rate: globalBcvRate, canManageBcv, setManualRate } = useBcv();

  // Efecto para validar el flujo del Wizard (SIN MODALES - PANELES INLINE)
  useEffect(() => {
    if (storeLoading) return;
    if (isSaleConfirmedAndCompleted) return;
    
    // Validaciones automáticas de paso
    // 🔥 RESTAURACIÓN: Validar que hay una tienda válida (UUID) antes de permitir avanzar
    if (currentStep > 1 && (!hasValidStore || !hasSelectedStoreInSession)) {
      setCurrentStep(1);
    } else if (currentStep > 2 && !selectedCustomer) {
      setCurrentStep(2);
    }
  }, [currentStep, hasSelectedStoreInSession, selectedStore, selectedCustomer, storeLoading, isSaleConfirmedAndCompleted]);

  // ✅ LÓGICA LEGACY ELIMINADA: Ya no usamos localStorage para números de factura
  // El backend genera los números de forma atómica usando una SEQUENCE de PostgreSQL

  useEffect(() => {
    if (!Number.isFinite(globalBcvRate) || globalBcvRate <= 0) return;
    setBcvRate(globalBcvRate);
    if (cart.length === 0 && !isProcessingSale) {
      setFinalBcvRate(globalBcvRate);
      setBcvRateInput(globalBcvRate.toFixed(2));
    }
  }, [globalBcvRate, cart.length, isProcessingSale]);

  // Solo al cambiar de tienda: recargar stock de resultados visibles (no en cada búsqueda)
  useEffect(() => {
    if (products.length > 0 && selectedStore) {
      void loadProductStock(products);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedStore?.id]);

  // Limpiar carrito y productos al cambiar de tienda (solo para Admin)
  // Esto previene mezclar inventarios de diferentes tiendas
  useEffect(() => {
    // Solo aplicar si es Admin y hay una tienda seleccionada
    if (userProfile?.role === 'admin' && selectedStore) {
      // Si cambió la tienda (no es la primera vez)
      if (prevStoreIdRef.current !== null && prevStoreIdRef.current !== selectedStore.id) {
        // Limpiar carrito para evitar mezclar inventarios
        setCart([]);
        // Limpiar productos de búsqueda anterior
        setProducts([]);
        setProductStock({});
        // Limpiar búsqueda
        setSearchTerm("");
        setHasSearched(false);
      }
      // Actualizar la referencia
      prevStoreIdRef.current = selectedStore.id;
    }
  }, [selectedStore?.id, userProfile?.role]);

  // Mantener el foco en el input cuando el modo escaneo está activo
  useEffect(() => {
    if (scanMode) {
      searchInputRef.current?.focus();
    }
  }, [scanMode]);

  // Removed keyboard shortcuts to simplify UX per request

  const resolvePosStoreId = (): string | null => {
    const isRestrictedUser = userProfile?.role === 'cashier' || userProfile?.role === 'manager';
    if (isRestrictedUser) {
      return (userProfile as any)?.assigned_store_id ?? selectedStore?.id ?? null;
    }
    return selectedStore?.id ?? null;
  };

  /** Extrae mapa de stock desde embed inventories (1 viaje HTTP). */
  const stockMapFromEmbedded = (
    rows: Array<{ id: string; inventories?: Array<{ qty?: number; store_id?: string }> | { qty?: number; store_id?: string } | null }>,
    storeId: string | null
  ): Record<string, number> => {
    const stockMap: Record<string, number> = {};
    for (const row of rows) {
      const inv = row.inventories;
      if (!inv) {
        stockMap[row.id] = 0;
        continue;
      }
      if (Array.isArray(inv)) {
        const match = storeId
          ? inv.find((i) => i.store_id === storeId)
          : inv[0];
        stockMap[row.id] = Math.max(0, match?.qty ?? 0);
      } else {
        stockMap[row.id] = Math.max(0, inv.qty ?? 0);
      }
    }
    return stockMap;
  };

  const searchProducts = async (term: string) => {
    if (!userProfile?.company_id) return;
    const q = term.trim();
    if (!q) return;

    const qKey = q.toLowerCase();
    const requestId = ++searchRequestIdRef.current;
    lastFetchedSearchRef.current = qKey;
    setIsSearching(true);
    setHasSearched(true);

    const storeId = resolvePosStoreId();

    try {
      // 1 viaje: productos + inventario embebido (left) de todas las tiendas visibles por RLS;
      // luego se toma el qty de la tienda activa en cliente.
      const { data, error } = await (supabase as any)
        .from('products')
        .select('id,name,sku,barcode,category,sale_price_usd, inventories!left(qty, store_id)')
        .eq('active', true)
        .eq('company_id', userProfile.company_id)
        .or(`name.ilike.%${q}%,sku.ilike.%${q}%,barcode.ilike.%${q}%`)
        .limit(50);

      if (requestId !== searchRequestIdRef.current) return;

      if (error) {
        console.warn('POS search embed falló, usando 2 consultas:', error.message || error);
        const { data: fallbackData, error: fallbackError } = await supabase
          .from('products')
          .select('id,name,sku,barcode,category,sale_price_usd')
          .filter('active', 'eq', true)
          .filter('company_id', 'eq', userProfile.company_id)
          .or(`name.ilike.%${q}%,sku.ilike.%${q}%,barcode.ilike.%${q}%`)
          .limit(50);

        if (requestId !== searchRequestIdRef.current) return;
        if (fallbackError) {
          console.error('Error searching products:', fallbackError);
          return;
        }
        const productsData = (fallbackData as unknown as Product[]) || [];
        setProducts(productsData);
        if (productsData.length > 0) {
          await loadProductStock(productsData, requestId);
        } else {
          setProductStock({});
        }
        return;
      }

      const rows = (data || []) as Array<{
        id: string;
        name: string;
        sku: string;
        barcode: string | null;
        category: string | null;
        sale_price_usd: number;
        inventories?: unknown;
      }>;

      const productsData: Product[] = rows.map(({ inventories: _inv, ...rest }) => rest as Product);
      const stockMap = stockMapFromEmbedded(rows as any, storeId);

      setProducts(productsData);
      setProductStock(stockMap);
    } catch (err) {
      if (requestId !== searchRequestIdRef.current) return;
      console.error('Search products error:', err);
    } finally {
      if (requestId === searchRequestIdRef.current) {
        setIsSearching(false);
      }
    }
  };

  useEffect(() => {
    // Al cambiar de tienda, invalidar caché de búsqueda para recargar stock
    lastFetchedSearchRef.current = '';
  }, [selectedStore?.id]);

  useEffect(() => {
    if (scanMode) return;
    const q = debouncedSearchTerm.trim();
    if (!q) {
      searchRequestIdRef.current += 1;
      lastFetchedSearchRef.current = '';
      setProducts([]);
      setHasSearched(false);
      setIsSearching(false);
      return;
    }
    // Si Enter ya resolvió este término, no repetir (debounce)
    if (q.toLowerCase() === lastFetchedSearchRef.current) return;
    searchProducts(q);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSearchTerm, scanMode, selectedStore?.id, userProfile?.company_id]);

  const loadProductStock = async (productsList: Product[], requestId?: number) => {
    if (!userProfile?.company_id || productsList.length === 0) return;

    try {
      const storeId = resolvePosStoreId();

      if (!storeId) {
        toast({
          title: "Error",
          description: "No se ha seleccionado una tienda",
          variant: "destructive"
        });
        return;
      }

      const productIds = productsList.map(p => p.id);
      const { data, error } = await (supabase as any)
        .from('inventories')
        .select('product_id, qty')
        .in('product_id', productIds)
        .eq('store_id', storeId);

      if (requestId != null && requestId !== searchRequestIdRef.current) return;

      if (error) {
        console.error('Error loading product stock:', error);
        return;
      }

      const stockMap: Record<string, number> = {};
      (data as any[] || []).forEach(item => {
        stockMap[item.product_id] = item.qty || 0;
      });

      if (requestId != null && requestId !== searchRequestIdRef.current) return;
      setProductStock(stockMap);
    } catch (error) {
      console.error('Error loading product stock:', error);
    }
  };

  const commitManualBcvRate = async (nextRate: number) => {
    if (!Number.isFinite(nextRate) || nextRate <= 0) return;
    setBcvRate(nextRate);
    setFinalBcvRate(nextRate);
    setBcvRateInput(nextRate.toFixed(2));
    if (canManageBcv) {
      await setManualRate(nextRate);
    }
  };
  
  const getProductStock = async (productId: string): Promise<number> => {
    if (!userProfile?.company_id) return 0;
    
    // For cashiers, always use assigned store; for others, use selected store
    const storeId = userProfile?.role === 'cashier' 
      ? (userProfile as any)?.assigned_store_id ?? selectedStore?.id
      : selectedStore?.id;
    
    if (!storeId) return 0;
    
    try {
      
      // Get inventory for this product in this store
      // 🛡️ RLS: No necesitamos filtrar por company_id - RLS lo hace automáticamente
      const { data, error } = await (supabase as any)
        .from('inventories')
        .select('qty')
        .eq('product_id', productId)
        .eq('store_id', storeId) // ✅ KEEP: UI filter for selected store
        // ✅ REMOVED: .eq('company_id', userProfile.company_id) - RLS handles this automatically
        .single();
      
      if (error || !data) return 0;
      
      return (data as any).qty || 0;
    } catch (error) {
      console.error('Error getting product stock:', error);
      return 0;
    }
  };

  const addToCart = async (product: Product) => {
    if (pendingCartLockedRef.current) {
      toast({
        title: PENDING_SALE_NOTICE,
        description: "Inicia otra venta si necesitas cobrar un carrito distinto. La venta pendiente sigue en cola.",
        variant: "destructive",
      });
      return;
    }
    // Get available stock - PRIORITY: Use cached productStock first
    let availableStock = productStock[product.id] ?? 0;
    
    if (availableStock === 0 || productStock[product.id] === undefined) {
      availableStock = await getProductStock(product.id);
      // Update cache for future use
      if (availableStock > 0) {
        setProductStock(prev => ({ ...prev, [product.id]: availableStock }));
      }
    }
    
    if (availableStock <= 0) {
      toast({
        variant: "warning",
        title: "Sin stock disponible",
        description: `No hay stock disponible para: ${product.name}`,
      });
      return;
    }
    
    // Lógica para todos los productos (incluyendo teléfonos)
    // Los IMEIs se capturan INLINE en el carrito, no en un modal separado
    const existingItem = cart.find(item => item.id === product.id);
    
    if (existingItem) {
      const newQuantity = existingItem.quantity + 1;
      
      // Si intenta agregar más cantidad de la disponible, mostrar error y NO actualizar
      if (newQuantity > availableStock) {
        toast({
          title: "Stock insuficiente",
          description: `Solo hay ${availableStock} ${availableStock === 1 ? 'unidad disponible' : 'unidades disponibles'} de: ${product.name}`,
          variant: "warning",
        });
        return; // NO actualiza la cantidad
      }
      
      // Si es válido, actualizar la cantidad
      // Para teléfonos, también expandir el array de IMEIs
      // IMPORTANTE: Usar forma funcional de setCart para evitar problemas de estado stale
      setCart(prevCart => prevCart.map(item => {
        if (item.id === product.id) {
          const updatedItem = { ...item, quantity: newQuantity };
          console.log(`🛒 addToCart: Actualizando ${item.name} - cantidad anterior: ${item.quantity}, nueva: ${newQuantity}`);
          // Si es teléfono, asegurar que el array de IMEIs tenga el tamaño correcto
          if (item.category === 'phones') {
            const currentImeis = item.imeis || [];
            const newImeis = [...currentImeis];
            while (newImeis.length < newQuantity) {
              newImeis.push('');
            }
            updatedItem.imeis = newImeis;
          }
          return updatedItem;
        }
        return item;
      }));
    } else {
      const price = product.sale_price_usd ?? 0;
      const newItem: CartItem = {
        id: product.id,
        name: product.name,
        price: price,
        originalPrice: price,
        quantity: 1,
        sku: product.sku,
        barcode: product.barcode,
        category: product.category,
        // Inicializar array de IMEIs vacío para teléfonos (se llenarán inline)
        imeis: product.category === 'phones' ? [''] : undefined
      };
      console.log(`🛒 addToCart: Agregando nuevo producto ${product.name} - cantidad: 1`);
      // IMPORTANTE: Usar forma funcional de setCart para evitar problemas de estado stale
      setCart(prevCart => [...prevCart, newItem]);
      setPriceInputs(prev => ({ ...prev, [product.id]: price.toFixed(2) }));
    }
  };

  // Funciones para manejar el modal IMEI
  const handleIMEIConfirm = async (imei: string) => {
    if (pendingProduct) {
      // Get available stock - PRIORITY: Use cached productStock first
      let availableStock = productStock[pendingProduct.id] ?? 0;
      
      if (availableStock === 0 || productStock[pendingProduct.id] === undefined) {
        availableStock = await getProductStock(pendingProduct.id);
        // Update cache for future use
        if (availableStock > 0) {
          setProductStock(prev => ({ ...prev, [pendingProduct.id]: availableStock }));
        }
      }
      
      const existingItem = cart.find(item => item.id === pendingProduct.id);
      
      if (existingItem) {
        // Si ya existe el producto, verificar stock antes de agregar otro IMEI
        const newQuantity = existingItem.quantity + 1;
        
        // CRITICAL: Use Math.min to RESTRICT - quantity NEVER exceeds availableStock
        const limitedQuantity = Math.min(newQuantity, availableStock);
        
        if (limitedQuantity < newQuantity) {
          toast({
            title: "Stock insuficiente",
            description: `Solo hay ${availableStock} ${availableStock === 1 ? 'unidad disponible' : 'unidades disponibles'} de: ${pendingProduct.name}`,
            variant: "warning",
          });
          // Cerrar modal y limpiar estado
          setShowIMEIModal(false);
          setPendingProduct(null);
          return;
        }
        
        // Si ya existe el producto, agregar el IMEI al array con cantidad limitada
        const updatedItem = {
          ...existingItem,
          quantity: limitedQuantity,
          imeis: existingItem.imeis ? [...existingItem.imeis, imei] : [existingItem.imei || '', imei].filter(Boolean)
        };
        
        // CRITICAL: Update cart with RESTRICTED value (guaranteed: limitedQuantity <= availableStock)
        setCart(cart.map(item => 
          item.id === pendingProduct.id ? updatedItem : item
        ));
      } else {
        // Si es el primer teléfono, verificar que haya stock disponible
        if (availableStock <= 0) {
          toast({
            variant: "warning",
            title: "Sin stock disponible",
            description: `No hay stock disponible para: ${pendingProduct.name}`,
          });
          setShowIMEIModal(false);
          setPendingProduct(null);
          return;
        }
        
        // Si es el primer teléfono, crear nuevo item
        const price = pendingProduct.sale_price_usd ?? 0;
        const newItem: CartItem = {
          id: pendingProduct.id,
          name: pendingProduct.name,
          price: price,
          originalPrice: price,
          quantity: 1,
          sku: pendingProduct.sku,
          barcode: pendingProduct.barcode,
          category: pendingProduct.category,
          imei: imei,
          imeis: [imei]
        };
        setCart([...cart, newItem]);
        setPriceInputs(prev => ({ ...prev, [pendingProduct.id]: price.toFixed(2) }));
      }
    }
    
    // Cerrar modal y limpiar estado
    setShowIMEIModal(false);
    setPendingProduct(null);
  };

  const handleIMEIClose = () => {
    setShowIMEIModal(false);
    setPendingProduct(null);
  };

  const handleBarcodeScanned = async (barcode: string) => {
    try {
      const product = products.find(p => p.barcode === barcode || p.sku === barcode);
      if (product) {
        await addToCart(product);
        return;
      }

      const storeId = resolvePosStoreId();
      const { data, error } = await (supabase as any)
        .from('products')
        .select('id,name,sku,barcode,category,sale_price_usd, inventories!left(qty, store_id)')
        .or(`barcode.eq.${barcode},sku.eq.${barcode}`)
        .eq('active', true)
        .eq('company_id', userProfile?.company_id as string)
        .maybeSingle();

      if (error) {
        console.error('Error searching product by barcode:', error);
        alert(`Error buscando producto: ${error.message}`);
        return;
      }

      if (data) {
        const { inventories, ...rest } = data;
        const productRow = rest as Product;
        const stockMap = stockMapFromEmbedded(
          [{ id: productRow.id, inventories }],
          storeId
        );
        setProductStock((prev) => ({ ...prev, ...stockMap }));
        setProducts((prev) => {
          if (prev.some((p) => p.id === productRow.id)) return prev;
          return [productRow, ...prev];
        });
        await addToCart(productRow);
      } else {
        alert(`Producto con código ${barcode} no encontrado`);
      }
    } catch (err) {
      console.error('Barcode scan error:', err);
      alert(`Error escaneando código: ${err}`);
    }
  };

  const handleUnitPriceChange = (itemId: string, value: string) => {
    if (pendingCartLockedRef.current) return;
    // Allow any typing; normalize characters but do not commit yet
    const cleaned = value.replace(/,/g, '.').replace(/[^0-9.]/g, '');
    setPriceInputs(prev => ({ ...prev, [itemId]: cleaned }));
  };

  const commitUnitPrice = (item: CartItem) => {
    if (pendingCartLockedRef.current) return;
    const raw = priceInputs[item.id] ?? item.price.toFixed(2);
    const cleaned = raw.replace(/,/g, '.').replace(/[^0-9.]/g, '');
    const parsed = parseFloat(cleaned);
    const finalPrice = isNaN(parsed) || parsed < 0 ? item.originalPrice : Math.max(parsed, item.originalPrice);
    setCart(cart.map(ci => ci.id === item.id ? { ...ci, price: finalPrice } : ci));
    setPriceInputs(prev => ({ ...prev, [item.id]: finalPrice.toFixed(2) }));
  };

  const removeFromCart = (id: string) => {
    if (pendingCartLockedRef.current) return;
    setCart(cart.filter(item => item.id !== id));
    setPriceInputs(prev => {
      const { [id]: _, ...rest } = prev;
      return rest;
    });
    setQuantityInputs(prev => {
      const { [id]: _, ...rest } = prev;
      return rest;
    });
    setQuantityErrors(prev => {
      const { [id]: _, ...rest } = prev;
      return rest;
    });
  };

  const updateQuantity = async (id: string, change: number) => {
    if (pendingCartLockedRef.current) return;
    const item = cart.find(item => item.id === id);
    if (!item) return;
    
    const newQuantity = item.quantity + change;
    
    if (newQuantity <= 0) {
      setCart(cart.filter(item => item.quantity > 0));
      setQuantityInputs(prev => {
        const { [id]: _, ...rest } = prev;
        return rest;
      });
      setQuantityErrors(prev => {
        const { [id]: _, ...rest } = prev;
        return rest;
      });
      return;
    }
    
    // NO abrir modal de IMEI - Los inputs de IMEI son INLINE en el carrito
    // La validación de IMEIs se hace antes de procesar la venta
    
    // Get available stock - PRIORITY: Use cached productStock first (faster, more reliable)
    let availableStock = productStock[id] ?? 0;
    
    // If not in cache, fetch it
    if (availableStock === 0 || productStock[id] === undefined) {
      availableStock = await getProductStock(id);
      // Update cache for future use
      if (availableStock > 0) {
        setProductStock(prev => ({ ...prev, [id]: availableStock }));
      }
    }
    
    // Si intenta incrementar más allá del stock disponible, mostrar error y NO actualizar
    if (change > 0 && newQuantity > availableStock) {
      toast({
        title: "Stock insuficiente",
        description: `Solo hay ${availableStock} ${availableStock === 1 ? 'unidad disponible' : 'unidades disponibles'} de: ${item.name}`,
        variant: "warning",
      });
      return; // NO actualiza la cantidad
    }
    
    // Si es válido, actualizar la cantidad
    // Para teléfonos, también ajustar el array de IMEIs
    // IMPORTANTE: Usar forma funcional de setCart para evitar problemas de estado stale
    setCart(prevCart => prevCart.map(cartItem => {
      if (cartItem.id === id) {
        const updatedItem = { ...cartItem, quantity: newQuantity };
        console.log(`🛒 updateQuantity: Actualizando ${cartItem.name} - cantidad anterior: ${cartItem.quantity}, nueva: ${newQuantity}`);
        // Si es teléfono, ajustar el array de IMEIs según la nueva cantidad
        if (cartItem.category === 'phones') {
          const currentImeis = cartItem.imeis || [];
          const newImeis = [...currentImeis];
          // Expandir si se incrementa
          while (newImeis.length < newQuantity) {
            newImeis.push('');
          }
          // Recortar si se decrementa
          if (newImeis.length > newQuantity) {
            newImeis.length = newQuantity;
          }
          updatedItem.imeis = newImeis;
        }
        return updatedItem;
      }
      return cartItem;
    }));
    
    // Clear any error for this item
    setQuantityErrors(prev => {
      const { [id]: _, ...rest } = prev;
      return rest;
    });
  };

  // Función para actualizar IMEI de un producto en el carrito (inline)
  const updateIMEI = (productId: string, imeiIndex: number, imeiValue: string) => {
    if (pendingCartLockedRef.current) return;
    setCart(prev => prev.map(item => {
      if (item.id === productId) {
        const currentImeis = item.imeis || [];
        const newImeis = [...currentImeis];
        // Asegurar que el array tenga el tamaño correcto
        while (newImeis.length <= imeiIndex) {
          newImeis.push('');
        }
        newImeis[imeiIndex] = imeiValue.trim();
        return { ...item, imeis: newImeis };
      }
      return item;
    }));
  };

  // Handle direct quantity input change with instant validation
  const handleQuantityChange = async (id: string, value: string) => {
    const item = cart.find(item => item.id === id);
    if (!item) return;

    // If empty, allow typing and clear any errors
    if (value === '') {
      setQuantityInputs(prev => ({ ...prev, [id]: value }));
      setQuantityErrors(prev => {
        const { [id]: _, ...rest } = prev;
        return rest;
      });
      return;
    }

    // Parse the input value
    const parsedValue = parseInt(value, 10);
    
    // If invalid (NaN or negative), clear error and allow typing
    if (isNaN(parsedValue) || parsedValue < 0) {
      setQuantityInputs(prev => ({ ...prev, [id]: value }));
      setQuantityErrors(prev => {
        const { [id]: _, ...rest } = prev;
        return rest;
      });
      return;
    }

    // Get available stock - PRIORITY: Use cached productStock first (faster, more reliable)
    // Fallback to async getProductStock if not in cache
    let availableStock = productStock[id] ?? 0;
    
    // If not in cache, fetch it
    if (availableStock === 0 || productStock[id] === undefined) {
      availableStock = await getProductStock(id);
      // Update cache for future use
      if (availableStock > 0) {
        setProductStock(prev => ({ ...prev, [id]: availableStock }));
      }
    }
    
    // Si intenta escribir un número mayor al stock, mostrar error y revertir al valor actual
    if (parsedValue > availableStock) {
      toast({
        title: "Stock insuficiente",
        description: `Solo hay ${availableStock} ${availableStock === 1 ? 'unidad disponible' : 'unidades disponibles'} de: ${item.name}`,
        variant: "warning",
      });
      // Revertir al valor actual del carrito
      setQuantityInputs(prev => {
        const { [id]: _, ...rest } = prev;
        return rest;
      });
      setQuantityErrors(prev => ({
        ...prev,
        [id]: `Stock máximo: ${availableStock} unidades`
      }));
      return; // NO actualiza el input
    }

    // Si es válido, actualizar el input
    setQuantityInputs(prev => ({ ...prev, [id]: value }));
    
    // Clear error if valid
    setQuantityErrors(prev => {
      const { [id]: _, ...rest } = prev;
      return rest;
    });
  };

  // Commit quantity change (on blur or enter)
  const commitQuantity = async (item: CartItem) => {
    const inputValue = quantityInputs[item.id];
    
    // If no input value, keep current quantity
    if (inputValue === undefined || inputValue === '') {
      setQuantityInputs(prev => {
        const { [item.id]: _, ...rest } = prev;
        return rest;
      });
      return;
    }

    const parsedValue = parseInt(inputValue, 10);
    
    // If invalid, revert to current quantity
    if (isNaN(parsedValue) || parsedValue < 1) {
      setQuantityInputs(prev => {
        const { [item.id]: _, ...rest } = prev;
        return rest;
      });
      setQuantityErrors(prev => {
        const { [item.id]: _, ...rest } = prev;
        return rest;
      });
      return;
    }

    // Get available stock - PRIORITY: Use cached productStock first
    let availableStock = productStock[item.id] ?? 0;
    
    // If not in cache, fetch it
    if (availableStock === 0 || productStock[item.id] === undefined) {
      availableStock = await getProductStock(item.id);
      // Update cache for future use
      if (availableStock > 0) {
        setProductStock(prev => ({ ...prev, [item.id]: availableStock }));
      }
    }
    
    // Si intenta confirmar un valor mayor al stock, mostrar error y NO actualizar
    if (parsedValue > availableStock) {
      toast({
        title: "Stock insuficiente",
        description: `Solo hay ${availableStock} ${availableStock === 1 ? 'unidad disponible' : 'unidades disponibles'} de: ${item.name}`,
        variant: "warning",
      });
      // Revertir al valor actual del carrito
      setQuantityInputs(prev => {
        const { [item.id]: _, ...rest } = prev;
        return rest;
      });
      setQuantityErrors(prev => ({
        ...prev,
        [item.id]: `Stock máximo: ${availableStock} unidades`
      }));
      return; // NO actualiza la cantidad
    }

    // Si es válido, actualizar la cantidad
    setCart(cart.map(cartItem => 
      cartItem.id === item.id 
        ? { ...cartItem, quantity: parsedValue }
        : cartItem
    ));
    
    // Clear input state
    setQuantityInputs(prev => {
      const { [item.id]: _, ...rest } = prev;
      return rest;
    });
    setQuantityErrors(prev => {
      const { [item.id]: _, ...rest } = prev;
      return rest;
    });
  };

  const subtotalUSD = cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);
  const taxRate = 0; // IVA eliminado - siempre 0
  const taxUSD = 0; // IVA eliminado - siempre 0
  const totalUSD = subtotalUSD; // Total = Subtotal (sin IVA)
  const totalBs = totalUSD * finalBcvRate; // ✅ Usar tasa final (puede ser editada)

  const cartPhoneImeiValidation = useMemo(
    () => getCartPhoneImeiValidation(cart),
    [cart]
  );

  const financingInitialReady = useMemo(
    () =>
      isStep4FinancingContinueAllowed({
        isKreceEnabled,
        isCasheaEnabled,
        krece: {
          mode: kreceInitialMode,
          percentageInput: krecePercentageInput,
          usdInput: kreceUsdInput,
          initialAmount: kreceInitialAmount,
        },
        cashea: {
          mode: casheaInitialMode,
          percentageInput: casheaPercentageInput,
          usdInput: casheaUsdInput,
          initialAmount: casheaInitialAmount,
        },
        subtotal: subtotalUSD,
      }),
    [
      isKreceEnabled,
      isCasheaEnabled,
      kreceInitialMode,
      casheaInitialMode,
      krecePercentageInput,
      casheaPercentageInput,
      kreceUsdInput,
      casheaUsdInput,
      kreceInitialAmount,
      casheaInitialAmount,
      subtotalUSD,
    ]
  );

  const filteredProducts = useMemo(() => {
    return products.filter((product) => {
      const matchesCategory =
        !categoryFilter || categoryFilter === 'all' || product.category === categoryFilter;
      return matchesCategory;
    });
  }, [products, categoryFilter]);

  const paymentMethods: PaymentMethod[] = [
    // Primera fila: USD
    { id: "cash_usd", name: "Efectivo USD", icon: null, customIcon: null, customSize: null, customText: "Efectivo USD" },
    { id: "zelle", name: "Zelle", icon: null, customIcon: "/zelle_icono.png", customSize: null },
    { id: "binance", name: "Binance", icon: null, customIcon: "/binance_icono.png", customSize: null },
    // Segunda fila: Bs
    { id: "cash_bs", name: "Efectivo Bs", icon: null, customIcon: null, customSize: null, customText: "Efectivo BS" },
    { id: "pago_movil", name: "Pago Móvil", icon: null, customIcon: null, customSize: null, customText: "Pago Móvil" },
    { id: "pos", name: "Punto de Venta", icon: null, customIcon: null, customSize: null, customText: "Punto de Venta" },
  ];

  const handleCustomerSelect = (customer: Customer | null) => {
    // If customer is null, it means it was cleared. We default to 'Cliente General' implicitly.
    // If a customer is selected, we use their data.
    setSelectedCustomer(customer);
    // El botón "Continuar" en el modal se encargará de avanzar al siguiente paso
  };

  // Buscar cliente por cédula (para panel inline)
  const searchCustomerById = async (idNumber: string) => {
    if (!userProfile?.company_id || idNumber.trim().length < 3) return;
    
    setIsSearchingCustomer(true);
    setCustomerNotFound(false);
    
    try {
      // 🛡️ RLS: No necesitamos filtrar por company_id - RLS lo hace automáticamente
      const { data, error } = await supabase
        .from('customers')
        .select('id, name, id_number, email, phone, address')
        // ✅ REMOVED: .eq('company_id', userProfile.company_id) - RLS handles this automatically
        .eq('id_number', idNumber.trim() as any)
        .maybeSingle();
      
      if (error) throw error;
      
      if (data && !('code' in data)) {
        setSelectedCustomer(data as Customer);
        setCustomerNotFound(false);
        setShowRegistrationForm(false);
      } else {
        setCustomerNotFound(true);
        setNewCustomer(prev => ({ ...prev, id_number: idNumber.trim() }));
      }
    } catch (error) {
      console.error('Error searching customer:', error);
      toast({
        title: "Error",
        description: "Error al buscar el cliente",
        variant: "destructive"
      });
    } finally {
      setIsSearchingCustomer(false);
    }
  };
  
  // Crear nuevo cliente (para panel inline)
  const createNewCustomer = async () => {
    if (!userProfile?.company_id || !newCustomer.name.trim()) {
      console.error('❌ No se puede crear cliente:', { 
        hasUserProfile: !!userProfile, 
        company_id: userProfile?.company_id,
        hasName: !!newCustomer.name.trim() 
      });
      toast({
        title: "Error",
        description: "No se puede registrar el cliente. Verifica que estés autenticado correctamente.",
        variant: "destructive"
      });
      return;
    }
    
    const companyId = userProfile.company_id;
    console.log('✅ Creando cliente con company_id:', companyId);
    
    try {
      const { data, error } = await supabase
        .from('customers')
        .insert({
          name: newCustomer.name.trim(),
          id_number: newCustomer.id_number.trim() || null,
          email: newCustomer.email.trim() || null,
          phone: newCustomer.phone.trim() || null,
          address: newCustomer.address.trim() || null,
          company_id: companyId, // ✅ CRÍTICO: Incluir company_id
        } as any)
        .select('id, name, id_number, email, phone, address')
        .single();
      
      if (error) throw error;
      
      if (data && !('code' in data)) {
        setSelectedCustomer(data as Customer);
        setShowRegistrationForm(false);
        setCustomerNotFound(false);
        setNewCustomer({ name: '', id_number: '', phone: '', email: '', address: '' });
        
        toast({
          variant: "success",
          title: "Cliente registrado",
          description: `${(data as Customer).name} ha sido registrado exitosamente`,
        });
      }
    } catch (error: any) {
      console.error('Error creating customer:', error);
      toast({
        title: "Error",
        description: error?.message || "Error al registrar el cliente. Verifica que todos los campos requeridos estén completos.",
        variant: "destructive"
      });
    }
  };

  const handleBcvRateUpdate = (newRate: string) => {
    const rate = parseFloat(newRate);
    if (!isNaN(rate) && rate > 0) {
      setBcvRate(rate);
      setBcvRateInput(newRate);
      setIsEditingBcvRate(false);
    }
  };


  // ✅ LÓGICA LEGACY ELIMINADA:
  // - syncInvoiceSequence() - Buscaba MAX en frontend (race condition)
  // - invoiceExists() - Verificación no atómica
  // - reserveInvoiceNumber() - Generaba número en frontend (no atómico)
  // - commitInvoiceState() / revertInvoiceState() - Gestión de estado local
  // 
  // ✅ NUEVA ESTRATEGIA: El backend genera el número de factura atómicamente
  // usando una SEQUENCE de PostgreSQL. El frontend solo recibe y muestra el número.

  const persistGeneratedReceiptCopy = useCallback(async (copy: {
    saleId: string;
    html: string;
    companyId: string;
    storeId: string;
  }) => {
    const result = await saveSaleReceiptCopy(receiptCopyStoreRef.current, {
      sale_id: copy.saleId,
      company_id: copy.companyId,
      store_id: copy.storeId,
      html: copy.html,
    });

    if (result.ok) {
      setFailedReceiptCopies((prev) => prev.filter((item) => item.saleId !== copy.saleId));
      setReceiptCopySaveFailed(false);
      return true;
    }

    setReceiptCopySaveFailed(true);
    setFailedReceiptCopies((prev) => {
      if (prev.some((item) => item.saleId === copy.saleId)) return prev;
      return [...prev, copy];
    });
    toast({
      title: RECEIPT_COPY_SAVE_FAILED,
      description: RECEIPT_COPY_SAVE_FAILED,
      variant: "destructive",
    });
    return false;
  }, [toast]);

  const retrySaveReceiptCopies = useCallback(async () => {
    const pending = [...failedReceiptCopies];
    for (const copy of pending) {
      await persistGeneratedReceiptCopy(copy);
    }
  }, [failedReceiptCopies, persistGeneratedReceiptCopy]);

  const persistPendingSaleReceiptCopy = useCallback(async (
    pendingSale: PendingSaleRecord,
    rpcData: unknown
  ) => {
    const saleId = extractProcessSaleId(rpcData);
    const companyId = String(
      pendingSale.company_id ?? pendingSale.saleParams?.p_company_id ?? userProfile?.company_id ?? ''
    ).trim();
    const storeId = String(
      pendingSale.store_id ?? pendingSale.saleParams?.p_store_id ?? resolvedStoreId ?? ''
    ).trim();
    if (!saleId || !companyId || !storeId) return;

    const originalCashierId = resolvePendingSaleCashierId(pendingSale);
    if (!canPersistOriginalPendingReceiptCopy(originalCashierId, userProfile?.id)) {
      return;
    }

    let originalCashierName = String(userProfile?.name ?? '').trim();
    if (!originalCashierName) {
      const { data: cashierRow } = await supabase
        .from('users')
        .select('name')
        .eq('id', originalCashierId)
        .maybeSingle();
      originalCashierName = String((cashierRow as { name?: string | null } | null)?.name ?? '').trim();
    }
    if (!originalCashierName) return;

    const cartSnapshot = Array.isArray(pendingSale.cartSnapshot)
      ? (pendingSale.cartSnapshot as CartItem[])
      : [];
    if (!cartSnapshot.length) return;

    let storeInfo: NonNullable<InvoiceSaleData['store_info']> | Record<string, never> = {};
    if (selectedStore && selectedStore.id === storeId) {
      storeInfo = {
        name: selectedStore.name,
        business_name: selectedStore.business_name,
        tax_id: selectedStore.tax_id,
        fiscal_address: selectedStore.fiscal_address,
        phone_fiscal: selectedStore.phone_fiscal,
        email_fiscal: selectedStore.email_fiscal,
      };
    } else {
      const { data: storeData } = await supabase
        .from('stores')
        .select('id, name, business_name, tax_id, fiscal_address, phone_fiscal, email_fiscal')
        .eq('id', storeId)
        .maybeSingle();
      if (storeData) {
        storeInfo = {
          name: (storeData as { name?: string }).name || '',
          business_name: (storeData as { business_name?: string | null }).business_name ?? null,
          tax_id: (storeData as { tax_id?: string | null }).tax_id ?? null,
          fiscal_address: (storeData as { fiscal_address?: string | null }).fiscal_address ?? null,
          phone_fiscal: (storeData as { phone_fiscal?: string | null }).phone_fiscal ?? null,
          email_fiscal: (storeData as { email_fiscal?: string | null }).email_fiscal ?? null,
        };
      }
    }

    const customer = pendingSale.customer as { name?: string; id_number?: string } | null;
    const bcvRate = Number(pendingSale.saleParams?.p_bcv_rate) || finalBcvRate;
    const invoiceItems = cartSnapshot.flatMap((item) => {
      if (item.category === 'phones' && item.imeis && item.imeis.length > 0) {
        return item.imeis.map((imei) => ({
          id: item.id,
          name: item.name,
          price: item.price,
          quantity: 1,
          imei,
        }));
      }
      return [{
        id: item.id,
        name: item.name,
        price: item.price,
        quantity: item.quantity,
        imei: item.imei,
      }];
    });
    const totalUsd = Number(pendingSale.total_usd) || invoiceItems.reduce(
      (sum, item) => sum + item.price * item.quantity,
      0
    );
    const html = buildInvoiceHtml(
      {
        invoice_number: extractProcessSaleInvoiceNumber(rpcData) || saleId.slice(0, 8),
        customer: customer?.name || String(pendingSale.saleParams?.p_customer_name || 'Cliente General'),
        customer_id: customer?.id_number || (pendingSale.saleParams?.p_customer_id_number as string | null) || null,
        items: invoiceItems,
        subtotal_usd: totalUsd,
        tax_amount_usd: 0,
        total_usd: totalUsd,
        total_bs: Number(pendingSale.saleParams?.p_total_bs) || totalUsd * bcvRate,
        bcv_rate: bcvRate,
        payment_method: String(pendingSale.saleParams?.p_payment_method || ''),
        sale_date: pendingSale.createdAt || new Date().toISOString(),
        store_info: storeInfo.name
          ? storeInfo
          : undefined,
        cashier_name: originalCashierName,
      },
      getTaxRate(),
      getReceiptFooter()
    );

    await persistGeneratedReceiptCopy({
      saleId,
      html,
      companyId,
      storeId,
    });
  }, [
    finalBcvRate,
    getReceiptFooter,
    getTaxRate,
    persistGeneratedReceiptCopy,
    resolvedStoreId,
    selectedStore,
    userProfile?.company_id,
    userProfile?.id,
    userProfile?.name,
  ]);

  const syncPendingSales = useCallback(async () => {
    if (typeof window === 'undefined') return;
    if (!navigator.onLine) return;
    if (syncingOfflineSalesRef.current) return;

    const queueAtStart = loadOfflineSales();
    pendingOfflineSalesRef.current = queueAtStart;

    if (!queueAtStart.length) {
      return;
    }

    syncingOfflineSalesRef.current = true;
    const { queue, syncedIds, hadFailure } = await syncPendingSalesQueue({
      rpc: async (saleParams) => {
        const pendingSale = queueAtStart.find((sale) => sale.saleParams === saleParams);
        const { data, error } = await supabase.rpc('process_sale', saleParams as never);
        if (!error && data && pendingSale) {
          void persistPendingSaleReceiptCopy(pendingSale, data);
        }
        return { data, error };
      },
      onSaleSynced: () => {
        invalidateInventoryDerivedCaches();
      },
    });
    pendingOfflineSalesRef.current = queue;
    syncingOfflineSalesRef.current = false;

    const remainingVisible = listVisiblePendingSales(queue, {
      companyId: userProfile?.company_id ?? null,
      storeId: resolvedStoreId,
      cashierId: userProfile?.id ?? null,
    });
    setVisiblePendingSales(remainingVisible);

    const lock = readPendingCartLock();
    const lockedSaleStillPending = Boolean(
      lock &&
      queue.some((sale) => String(sale.pendingSaleId ?? '').trim() === lock.pendingSaleId)
    );

    if (lock && !lockedSaleStillPending) {
      clearPendingCartLock();
    }
    if (
      shouldReleaseLockedCartAfterSync(
        pendingCartLockedRef.current,
        lockedSaleStillPending
      ) &&
      !unconfirmedSessionLockRef.current
    ) {
      pendingCartLockedRef.current = false;
      setPendingCartLocked(false);
      setLockedPendingSaleId(null);
      setCart([]);
    }

    if (unconfirmedSessionLockRef.current) {
      setPendingSaleNotice(UNCONFIRMED_LOCAL_SALE_NOTICE);
    } else if (remainingVisible.length > 0) {
      setPendingSaleNotice(PENDING_SALE_NOTICE);
      setPendingSyncFailed(hadFailure);
    } else if (syncedIds.length > 0) {
      setPendingSaleNotice(null);
      setPendingSyncFailed(false);
    } else {
      setPendingSaleNotice(null);
      setPendingSyncFailed(false);
    }
  }, [persistPendingSaleReceiptCopy, resolvedStoreId, userProfile?.company_id, userProfile?.id]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleOnline = () => {
      syncPendingSales();
    };

    window.addEventListener('online', handleOnline);

    if (navigator.onLine) {
      syncPendingSales();
    }

    return () => {
      window.removeEventListener('online', handleOnline);
    };
  }, [syncPendingSales]);

  // Helper function to normalize integer values (as suggested by Supabase)
  const normalizeInt = (value: any): number | null => {
      // If null/undefined/""/"null" → null
      if (value === null || value === undefined || value === "" || value === "null") return null;
      
      // If already a number → return it
      if (typeof value === "number") return Number.isFinite(value) ? value : null;
      
      // If string → try to parse as integer
      const parsed = parseInt(value, 10);
      return Number.isNaN(parsed) ? null : parsed;
    };

    // Helper function to ensure numeric values are never empty strings
  const ensureNumeric = (value: any): number => {
      if (value === null || value === undefined || value === "" || value === "null") return 0;
      const num = Number(value);
      return Number.isFinite(num) ? num : 0;
    };

  // Función para verificar ventas duplicadas
  const checkDuplicateSale = async (): Promise<{ isDuplicate: boolean; duplicateSale?: any }> => {
    if (!userProfile?.company_id || !resolvedStoreId) {
      return { isDuplicate: false };
    }

    const cartSubtotal = cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);
    const totalUSD = cartSubtotal;
    const customerId = selectedCustomer?.id || null;
    const paymentMethod = (isKreceEnabled || isCasheaEnabled)
      ? String(isKreceEnabled ? (kreceInitialPaymentMethod || 'cash_usd') : (casheaInitialPaymentMethod || 'cash_usd')).trim()
      : String(selectedPaymentMethod || 'cash_usd').trim();

    // Buscar ventas recientes (últimos 5 minutos) con características similares
    const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();

    try {
      let query = (supabase as any)
        .from('sales')
        .select(`
          id,
          invoice_number,
          total_usd,
          customer_id,
          payment_method,
          created_at,
          sale_items (
            product_id,
            qty,
            price_usd
          )
        `)
        // ✅ REMOVED: .eq('company_id', userProfile.company_id) - RLS handles this automatically
        .eq('store_id', resolvedStoreId) // ✅ KEEP: UI filter for selected store
        .gte('created_at', fiveMinutesAgo)
        .order('created_at', { ascending: false })
        .limit(10);

      if (customerId) {
        query = query.eq('customer_id', customerId);
      }

      const { data: recentSales, error } = await query;

      if (error || !recentSales) {
        console.warn('Error verificando duplicados:', error);
        return { isDuplicate: false };
      }

      // Verificar cada venta reciente
      for (const sale of (recentSales as any[])) {
        // Comparar monto (con margen de 0.01 USD para errores de redondeo)
        if (Math.abs((sale.total_usd || 0) - totalUSD) > 0.01) {
          continue;
        }

        // Comparar método de pago
        if (sale.payment_method !== paymentMethod) {
          continue;
        }

        // Comparar items (misma cantidad de items y mismos productos con mismas cantidades)
        const saleItems = (sale.sale_items as any[]) || [];
        if (saleItems.length !== cart.length) {
          continue;
        }

        // Crear mapas de items para comparación
        const saleItemsMap = new Map<string, { qty: number; price: number }>();
        saleItems.forEach((item: any) => {
          const key = item.product_id;
          saleItemsMap.set(key, {
            qty: item.qty || 0,
            price: item.price_usd || 0
          });
        });

        const cartItemsMap = new Map<string, { qty: number; price: number }>();
        cart.forEach(item => {
          cartItemsMap.set(item.id, {
            qty: item.quantity,
            price: item.price
          });
        });

        // Comparar items
        let itemsMatch = true;
        if (saleItemsMap.size !== cartItemsMap.size) {
          itemsMatch = false;
        } else {
          for (const [productId, cartItem] of cartItemsMap.entries()) {
            const saleItem = saleItemsMap.get(productId);
            if (!saleItem || 
                saleItem.qty !== cartItem.qty || 
                Math.abs(saleItem.price - cartItem.price) > 0.01) {
              itemsMatch = false;
              break;
            }
          }
        }

        if (itemsMatch) {
          return { isDuplicate: true, duplicateSale: sale };
        }
      }

      return { isDuplicate: false };
    } catch (error) {
      console.error('Error verificando duplicados:', error);
      return { isDuplicate: false };
    }
  };

  // Función para preparar datos de pre-validación
  const preparePreValidationData = () => {
    const cartSubtotal = cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);
    const currentPaymentMethod = (isKreceEnabled || isCasheaEnabled)
      ? (isKreceEnabled ? kreceInitialPaymentMethod : casheaInitialPaymentMethod)
      : selectedPaymentMethod;
    
    return {
      customer: selectedCustomer?.name || 'Cliente General',
      customer_id: selectedCustomer?.id_number || null,
      items: cart.map(item => ({
        name: item.name,
        sku: item.sku,
        quantity: item.quantity,
        price: item.price,
        total: item.price * item.quantity,
        imei: item.imei,
        imeis: item.imeis
      })),
      subtotal_usd: cartSubtotal,
      tax_usd: cartSubtotal * taxRate,
      total_usd: cartSubtotal + (cartSubtotal * taxRate),
      total_bs: (cartSubtotal + (cartSubtotal * taxRate)) * finalBcvRate,
      bcv_rate: finalBcvRate, // ✅ Usar tasa final editada
      payment_method: currentPaymentMethod,
      store_name: selectedStore?.name || 'No asignada',
      // ✅ Separación completa: Krece y Cashea tienen campos propios
      is_krece_enabled: isKreceEnabled,
      krece_initial_amount: isKreceEnabled ? kreceInitialAmount : 0,
      krece_financed_amount: isKreceEnabled ? (cartSubtotal - kreceInitialAmount) : 0,
      is_cashea_enabled: isCasheaEnabled,
      cashea_initial_amount: isCasheaEnabled ? casheaInitialAmount : 0,
      cashea_financed_amount: isCasheaEnabled ? (cartSubtotal - casheaInitialAmount) : 0,
      is_mixed_payment: isMixedPayment,
      mixed_payments: mixedPayments
    };
  };

  // Función para abrir modal de pre-validación
  const handleOpenPreValidation = () => {
    // Validaciones básicas antes de abrir el modal
    if (cart.length === 0) {
      toast({
        title: "Carrito vacío",
        description: "Agrega productos al carrito antes de procesar la venta.",
        variant: "destructive",
      });
      return;
    }

    if (!userProfile) {
      toast({
        title: "Error de autenticación",
        description: "No hay usuario autenticado. Por favor, inicia sesión nuevamente.",
        variant: "destructive",
      });
      return;
    }

    if (!isMixedPayment) {
      const isFinancingActive = isKreceEnabled || isCasheaEnabled;
      const currentPaymentMethod = isFinancingActive
        ? (isKreceEnabled ? kreceInitialPaymentMethod : casheaInitialPaymentMethod)
        : selectedPaymentMethod;

      if (!currentPaymentMethod) {
        toast({
          title: "Método de pago requerido",
          description: "Debe seleccionar un método de pago antes de procesar la venta.",
          variant: "destructive",
        });
        return;
      }
    }

    if (isMixedPayment && mixedPayments.length === 0) {
      toast({
        title: "Pagos mixtos requeridos",
        description: "Debe agregar al menos un método de pago mixto.",
        variant: "destructive",
      });
      return;
    }

    // Avanzar al Step 5 (Resumen) en lugar de abrir modal directamente
    setCurrentStep(5);
  };

  const startAnotherSaleWhilePending = () => {
    clearPendingCartLock();
    pendingCartLockedRef.current = false;
    unconfirmedSessionLockRef.current = false;
    setPendingCartLocked(false);
    setLockedPendingSaleId(null);
    setCart([]);
    setSelectedPaymentMethod("");
    setIsKreceEnabled(false);
    setKreceInitialAmount(0);
    setKrecePercentageInput("");
    setKreceUsdInput("");
    setKreceInitialMode("percentage");
    setIsCasheaEnabled(false);
    setCasheaInitialAmount(0);
    setCasheaPercentageInput("");
    setCasheaUsdInput("");
    setCasheaInitialMode("percentage");
    setIsMixedPayment(false);
    setMixedPayments([]);
    setCurrentStep(3);
    setPendingSaleNotice(
      visiblePendingSales.length > 0 ? PENDING_SALE_NOTICE : null
    );
  };

  const processSale = async () => {
    // Prevenir procesamiento múltiple simultáneo
    if (isProcessingSale) {
      return;
    }

    if (pendingCartLockedRef.current) {
      toast({
        title: unconfirmedSessionLockRef.current
          ? UNCONFIRMED_LOCAL_SALE_NOTICE
          : PENDING_SALE_NOTICE,
        description: unconfirmedSessionLockRef.current
          ? UNCONFIRMED_LOCAL_SALE_NOTICE
          : "La venta sigue pendiente de confirmación. No vuelvas a cobrar este carrito.",
        variant: "destructive",
      });
      return;
    }

    // Validaciones básicas
    if (cart.length === 0) {
      toast({
        title: "Carrito vacío",
        description: "Agrega productos al carrito antes de procesar la venta.",
        variant: "destructive",
      });
      return;
    }

    if (!userProfile) {
      toast({
        title: "Error de autenticación",
        description: "No hay usuario autenticado. Por favor, inicia sesión nuevamente.",
        variant: "destructive",
      });
      return;
    }

    // Validar método de pago (considerando financiamiento)
    if (!isMixedPayment) {
      const isFinancingActive = isKreceEnabled || isCasheaEnabled;
      const currentPaymentMethod = isFinancingActive
        ? (isKreceEnabled ? kreceInitialPaymentMethod : casheaInitialPaymentMethod)
        : selectedPaymentMethod;

      if (!currentPaymentMethod) {
        toast({
          title: "Método de pago requerido",
          description: "Debe seleccionar un método de pago antes de procesar la venta.",
          variant: "destructive",
        });
        return;
      }
    }

    if (isMixedPayment && mixedPayments.length === 0) {
      toast({
        title: "Pagos mixtos requeridos",
        description: "Debe agregar al menos un método de pago mixto.",
        variant: "destructive",
      });
      return;
    }

    if (!cartPhoneImeiValidation.ok) {
      toast({
        title: "IMEI requerido",
        description: cartPhoneImeiValidation.message ?? "Complete los IMEI de todos los teléfonos antes de vender.",
        variant: "destructive",
      });
      return;
    }

    // ✅ OPTIMIZACIÓN: Eliminadas validaciones previas redundantes
    // - Validación de stock: La RPC process_sale ya valida el stock de forma segura y atómica
    // - Verificación de duplicados: Consulta adicional innecesaria que agrega latencia
    // Esto reduce la latencia del checkout en ~150-700ms

    // Iniciar procesamiento
    setIsProcessingSale(true);

    // ✅ LÓGICA LEGACY ELIMINADA: Ya no necesitamos reservar números de factura

    try {
      // 🔥 VALIDACIÓN MEJORADA: Verificar que hay una tienda válida (no 'all' ni null)
      if (!hasValidStore) {
        toast({
          title: "Tienda requerida",
          description: userProfile?.role === 'admin'
            ? "Debes seleccionar una sucursal específica para realizar ventas. El filtro 'Todas las sucursales' no está disponible en el POS."
            : "Debe seleccionar una tienda antes de procesar la venta.",
          variant: "destructive",
        });
        setIsProcessingSale(false);
        return;
      }
      
      const isRestrictedUser = userProfile?.role === 'cashier' || userProfile?.role === 'manager';
      
      if (isRestrictedUser && !(userProfile as any)?.assigned_store_id) {
        toast({
          title: "Error de configuración",
          description: "No tienes una tienda asignada. Contacta al administrador.",
          variant: "destructive",
        });
        setIsProcessingSale(false);
        return;
      }
      
      const storeId = resolvedStoreId;
      
      if (!storeId) {
        toast({
          title: "Error",
          description: "No se ha seleccionado una tienda",
          variant: "destructive"
        });
        setIsProcessingSale(false);
        return;
      }

      // Calcular totales
      const cartSubtotal = cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);
      const totalUSD = cartSubtotal;

      // Validar inicial Krece/Cashea (modo % o USD) sin convertir entradas inválidas
      if (isKreceEnabled || isCasheaEnabled) {
        const ready = isKreceEnabled
          ? isFinancingInitialReady({
              financingEnabled: true,
              mode: kreceInitialMode,
              percentageInput: krecePercentageInput,
              usdInput: kreceUsdInput,
              initialAmount: kreceInitialAmount,
              subtotal: cartSubtotal,
            })
          : isFinancingInitialReady({
              financingEnabled: true,
              mode: casheaInitialMode,
              percentageInput: casheaPercentageInput,
              usdInput: casheaUsdInput,
              initialAmount: casheaInitialAmount,
              subtotal: cartSubtotal,
            });
        if (!ready) {
          toast({
            title: "Inicial de financiamiento inválida",
            description:
              "Revise el porcentaje o el monto USD de la inicial antes de confirmar la venta.",
            variant: "destructive",
          });
          setIsProcessingSale(false);
          return;
        }
      }

      // Validar pagos mixtos
      if (isMixedPayment) {
        const mixedTotal = mixedPayments.reduce((sum, payment) => sum + payment.amount, 0);
        
        if (isKreceEnabled || isCasheaEnabled) {
          const financingInitialAmount = isKreceEnabled ? kreceInitialAmount : 
                                         isCasheaEnabled ? casheaInitialAmount : 0;
          const financingType = isKreceEnabled ? 'KRece' : 
                                isCasheaEnabled ? 'Cashea' : '';
          
          if (financingInitialAmount > 0 && Math.abs(mixedTotal - financingInitialAmount) > 0.01) {
            toast({
              title: "Error en pagos mixtos",
              description: `Con ${financingType} activo, el total de pagos mixtos ($${mixedTotal.toFixed(2)}) debe coincidir con la inicial ($${financingInitialAmount.toFixed(2)})`,
              variant: "destructive",
            });
            setIsProcessingSale(false);
            return;
          }
        } else {
          if (Math.abs(mixedTotal - totalUSD) > 0.01) {
            toast({
              title: "Error en pagos mixtos",
              description: `El total de pagos mixtos ($${mixedTotal.toFixed(2)}) no coincide con el total de la venta ($${totalUSD.toFixed(2)})`,
              variant: "destructive",
            });
            setIsProcessingSale(false);
            return;
          }
        }
      }

      // ✅ LÓGICA LEGACY ELIMINADA: Ya no reservamos números de factura en el frontend
      // El backend genera el número de forma atómica usando una SEQUENCE de PostgreSQL

      // PREPARAR ITEMS DE VENTA
      // ✅ CORRECCIÓN: Filtrar items inválidos antes de procesar
      const saleItems = cart
        .filter(item => {
          // Excluir items sin ID válido
          if (!item.id) {
            console.warn('Item sin product_id detectado, excluyendo del carrito:', item);
            return false;
          }
          // Excluir items con cantidad <= 0
          if (!item.quantity || item.quantity <= 0) {
            console.warn('Item con cantidad <= 0 detectado, excluyendo del carrito:', item);
            return false;
          }
          return true;
        })
        .flatMap(item => {
          // Validación y corrección de precio
          let cleanPrice = Math.max(0, Number(item.price) || 0);
          
          if (cleanPrice === 0 && item.originalPrice && item.originalPrice > 0) {
            cleanPrice = item.originalPrice;
          }
          
          if (cleanPrice === 0) {
            const productFromList = products.find(p => p.id === item.id);
            if (productFromList?.sale_price_usd && productFromList.sale_price_usd > 0) {
              cleanPrice = productFromList.sale_price_usd;
            }
          }
          
          // Validación y corrección de nombre
          let cleanName = String(item.name || '').trim();
          const genericNames = ['Producto sin nombre', 'S/SKU', 'Producto', 'N/A', ''];
          const isGenericName = !cleanName || genericNames.some(generic => 
            cleanName.toLowerCase().includes(generic.toLowerCase())
          );
          
          if (isGenericName || !cleanName) {
            const productFromList = products.find(p => p.id === item.id);
            if (productFromList?.name && productFromList.name.trim()) {
              cleanName = productFromList.name.trim();
            } else {
              cleanName = `Producto ${item.sku || item.id}`;
            }
          }
          
          const cleanSku = String(item.sku || 'SKU-000').trim();
          
          const finalItem = {
            product_id: item.id,
            qty: item.quantity,
            price_usd: cleanPrice,
            product_name: cleanName,
            product_sku: cleanSku,
            imei: item.category === 'phones' && item.imeis && item.imeis.length > 0 ? null : (item.imei ? String(item.imei).trim() : null)
          };
          
          // Si es un teléfono con múltiples IMEIs, crear un item por cada IMEI
          if (item.category === 'phones' && item.imeis && item.imeis.length > 0) {
            return item.imeis
              .map((imei) => String(imei).trim())
              .filter((imei) => isValidImeiValue(imei))
              .map((imei) => ({
              ...finalItem,
              qty: 1,
              imei,
            }));
          } else {
            return [finalItem];
          }
        });
      
      // ✅ CORRECCIÓN: Validar que hay items válidos después del filtrado
      if (saleItems.length === 0) {
        toast({
          title: "Error en el carrito",
          description: "El carrito no contiene items válidos para procesar. Verifica que todos los productos tengan cantidad mayor a 0.",
          variant: "destructive",
        });
        setIsProcessingSale(false);
        return;
      }

      // ====================================================================================
      // CÁLCULOS FINALES PARA PERSISTENCIA (SNAPSHOT) - FASE 4: SEPARACIÓN DE DATOS
      // ====================================================================================
      const totalAmount = cartSubtotal; // Sin IVA
      const totalBs = Number((totalAmount * finalBcvRate).toFixed(2)); // ✅ Usar tasa final editada

      // Financiamiento + mixtos: misma función pura cubierta por tests (no duplicar fórmulas)
      const financingFields = buildProcessSaleFinancingFields({
        cartSubtotal,
        bcvRate: finalBcvRate,
        isKreceEnabled,
        isCasheaEnabled,
        kreceInitialAmount,
        casheaInitialAmount,
        kreceInitialPaymentMethod,
        casheaInitialPaymentMethod,
        selectedPaymentMethod,
        isMixedPayment,
        mixedPayments,
      });

      // PARÁMETROS PARA RPC (Separación completa de Krece y Cashea)
      const saleParams = {
        p_company_id: userProfile.company_id,
        p_store_id: storeId,
        p_cashier_id: userProfile.id,
        p_customer_id: selectedCustomer?.id || null,
        p_customer_name: String(selectedCustomer?.name || 'Cliente General').trim(),
        p_bcv_rate: Number(finalBcvRate) || 41.73, // ✅ Usar tasa final editada
        p_customer_id_number: selectedCustomer?.id_number ? String(selectedCustomer.id_number).trim() : null,
        p_items: saleItems,
        p_tax_rate: 0, // IVA eliminado - siempre 0
        ...financingFields,
        p_total_bs: totalBs,
      };

      // ====================================================================================
      // 🎯 PUNTO CRÍTICO: LLAMADA AL RPC process_sale
      // ====================================================================================
      const { data, error } = await supabase.rpc('process_sale', saleParams);

      if (error) {
        console.error('Error al procesar la venta:', error);

        // Manejar errores de red guardando venta offline
        if (isNetworkError(error)) {
          const stored = storeOfflineSale({
            saleParams,
            cartSnapshot: cart,
            customer: selectedCustomer,
            createdAt: new Date().toISOString(),
            store_id: storeId,
            company_id: userProfile.company_id,
            cashier_id: userProfile.id,
            total_usd: totalUSD,
          });
          if (stored.ok) {
            pendingOfflineSalesRef.current = stored.queue;
            const lockSaved = persistPendingCartLock({
              pendingSaleId: stored.pendingSaleId,
              companyId: String(userProfile.company_id),
              storeId: String(storeId),
              cashierId: String(userProfile.id),
            });
            pendingCartLockedRef.current = true;
            setPendingCartLocked(true);
            setLockedPendingSaleId(stored.pendingSaleId);
            setPendingSaleNotice(PENDING_SALE_NOTICE);
            setPendingSyncFailed(false);
            setVisiblePendingSales(
              listVisiblePendingSales(stored.queue, {
                companyId: userProfile.company_id,
                storeId,
                cashierId: userProfile.id,
              })
            );
            if (!lockSaved) {
              toast({
                title: PENDING_SALE_NOTICE,
                description: "La venta quedó en cola, pero no se pudo recordar el bloqueo del carrito tras recargar.",
                variant: "destructive",
              });
            }
          } else {
            unconfirmedSessionLockRef.current = true;
            pendingCartLockedRef.current = true;
            setPendingCartLocked(true);
            setLockedPendingSaleId(null);
            setPendingSaleNotice(UNCONFIRMED_LOCAL_SALE_NOTICE);
            setPendingSyncFailed(false);
            toast({
              title: UNCONFIRMED_LOCAL_SALE_NOTICE,
              description: UNCONFIRMED_LOCAL_SALE_NOTICE,
              variant: "destructive",
            });
          }
        } else {
          toast({
            title: "Error al procesar venta",
            description: error.message || "Ocurrió un error inesperado. Por favor, intenta nuevamente.",
            variant: "destructive",
          });
        }
        setIsProcessingSale(false);
        return;
      }

      if (!data) {
        toast({
          title: "Error del servidor",
          description: "No se recibió respuesta del servidor. Por favor, intenta nuevamente.",
          variant: "destructive",
        });
        setIsProcessingSale(false);
        return;
      }

      // ✅ NUEVO: Extraer sale_id e invoice_number de la respuesta del RPC
      const saleId =
        typeof data === 'string'
          ? data
          : (data as any)?.sale_id
          ? (data as any).sale_id
          : Array.isArray(data) && (data[0] as any)?.sale_id
          ? (data[0] as any).sale_id
          : (data as any)?.id
          ? (data as any).id
          : Array.isArray(data) && (data[0] as any)?.id
          ? (data[0] as any).id
          : null;

      // ✅ NUEVO: Extraer invoice_number generado por el backend
      const invoiceNumber =
        (data as any)?.invoice_number ||
        (Array.isArray(data) && (data[0] as any)?.invoice_number) ||
        null;

      if (!saleId) {
        console.error('No se recibió un identificador válido para la venta:', data);
        toast({
          title: "Error de identificación",
          description: "No se pudo identificar la venta procesada. Por favor, intenta nuevamente.",
          variant: "destructive",
        });
        setIsProcessingSale(false);
        return;
      }

      // ====================================================================================
      // ✅ AISLAMIENTO DEL ÉXITO PERSISTIDO - PRIORIDAD ABSOLUTA
      // ====================================================================================
      // La venta fue procesada exitosamente. Declarar éxito INMEDIATAMENTE antes de
      // cualquier operación secundaria que pueda fallar.
      // ====================================================================================
      invalidateInventoryDerivedCaches();

      // Guardar snapshot del carrito para el modal (antes de limpiar)
      const cartSnapshot = [...cart];
      const customerSnapshot = selectedCustomer;

      // Limpiar formulario INMEDIATAMENTE (la venta ya está persistida)
      setCart([]);
      setSelectedCustomer(null);
      setSelectedPaymentMethod("");
      setIsKreceEnabled(false);
      setKreceInitialAmount(0);
      setKrecePercentageInput("");
      setKreceUsdInput("");
      setKreceInitialMode("percentage");
      setIsCasheaEnabled(false);
      setCasheaInitialAmount(0);
      setCasheaPercentageInput("");
      setCasheaUsdInput("");
      setCasheaInitialMode("percentage");
      setIsMixedPayment(false);
      setMixedPayments([]);
      
      // Establecer estado de venta completada
      setIsSaleConfirmedAndCompleted(true);
      
      // ✅ NUEVO: El invoice_number ya viene en la respuesta del RPC
      // Si no viene, lo obtenemos de la base de datos como fallback
      let finalInvoiceNumber = invoiceNumber;
      
      // Fallback: Si el RPC no retornó el invoice_number, obtenerlo de la base de datos
      if (!finalInvoiceNumber) {
        try {
          const saleRowResponse = await supabase
            .from('sales')
            .select('invoice_number')
            .eq('id', saleId)
            .maybeSingle();

          if (!saleRowResponse.error && saleRowResponse.data && !('code' in saleRowResponse.data)) {
            finalInvoiceNumber = (saleRowResponse.data as { invoice_number: string | null }).invoice_number || null;
          }
        } catch (fetchError) {
          console.warn('No se pudo obtener el número de factura (no crítico):', fetchError);
        }
      }

      // Mostrar toast de éxito
      toast({
        variant: "success",
        title: "Venta completada",
        description: finalInvoiceNumber 
          ? `Venta procesada exitosamente. Factura: ${finalInvoiceNumber}`
          : `Venta procesada exitosamente.`,
        duration: 3000,
      });

      // ====================================================================================
      // OPERACIÓN SECUNDARIA: Obtención de Datos de Tienda (Información Fiscal)
      // ====================================================================================
      let storeInfo: any = {};

      // ====================================================================================
      // OPERACIÓN SECUNDARIA 3: Obtención de Datos de Tienda (Información Fiscal)
      // ====================================================================================
      try {
        if (selectedStore) {
          // Usar la tienda seleccionada con información fiscal completa
          storeInfo = {
            name: selectedStore.name,
            business_name: selectedStore.business_name,
            tax_id: selectedStore.tax_id,
            fiscal_address: selectedStore.fiscal_address,
            phone_fiscal: selectedStore.phone_fiscal,
            email_fiscal: selectedStore.email_fiscal
          };
        } else if ((userProfile as any)?.assigned_store_id) {
          // Fallback: usar la tienda asignada al usuario
          const { data: storeData, error: storeError } = await supabase
            .from('stores')
            .select('id, name, business_name, tax_id, fiscal_address, phone_fiscal, email_fiscal')
            .eq('id', (userProfile as any).assigned_store_id)
            .single();
          
          if (!storeError && storeData) {
            storeInfo = {
              name: (storeData as any).name,
              business_name: (storeData as any).business_name,
              tax_id: (storeData as any).tax_id,
              fiscal_address: (storeData as any).fiscal_address,
              phone_fiscal: (storeData as any).phone_fiscal,
              email_fiscal: (storeData as any).email_fiscal
            };
          }
        }
      } catch (storeError) {
        console.warn('Error obteniendo información de la tienda (no crítico):', storeError);
        // Usar objeto vacío como fallback - no interrumpe el flujo
        storeInfo = {};
      }

      // ====================================================================================
      // FLUJO FINAL DE PRESENTACIÓN
      // ====================================================================================
      // Preparar datos para el modal usando información obtenida con resiliencia
      // ====================================================================================

      // Preparar items para la factura (usar snapshot del carrito)
      const invoiceItems = cartSnapshot.flatMap(item => {
        if (item.category === 'phones' && item.imeis && item.imeis.length > 0) {
          return item.imeis.map(imei => ({
            id: item.id,
            name: item.name,
            price: item.price,
            quantity: 1,
            imei: imei
          }));
        } else {
          return [{
            id: item.id,
            name: item.name,
            price: item.price,
            quantity: item.quantity,
            imei: item.imei
          }];
        }
      });

      // Preparar datos para el modal (Separación completa de Krece y Cashea)
      const saleData = {
        sale_id: saleId,
        invoice_number: finalInvoiceNumber,
        customer: customerSnapshot?.name || 'Cliente General',
        customer_id: customerSnapshot?.id_number || null,
        items: invoiceItems,
        subtotal_usd: cartSubtotal,
        tax_amount_usd: 0,
        total_usd: totalUSD,
        total_bs: totalUSD * finalBcvRate,
        bcv_rate: finalBcvRate, // ✅ Usar tasa final editada
        payment_method: (isKreceEnabled || isCasheaEnabled) 
          ? (isKreceEnabled ? kreceInitialPaymentMethod : casheaInitialPaymentMethod)
          : selectedPaymentMethod,
        sale_date: new Date().toISOString(),
        store_info: storeInfo,
        cashier_name: userProfile.name || 'Sistema',
        // ✅ Krece (solo si está activo)
        krece_enabled: isKreceEnabled,
        krece_initial_amount: isKreceEnabled ? kreceInitialAmount : 0,
        krece_financed_amount: isKreceEnabled ? (cartSubtotal - kreceInitialAmount) : 0,
        krece_initial_percentage: isKreceEnabled && cartSubtotal > 0 
          ? ((kreceInitialAmount / cartSubtotal) * 100) 
          : 0,
        // ✅ Cashea (solo si está activo)
        cashea_enabled: isCasheaEnabled,
        cashea_initial_amount: isCasheaEnabled ? casheaInitialAmount : 0,
        cashea_financed_amount: isCasheaEnabled ? (cartSubtotal - casheaInitialAmount) : 0,
        cashea_initial_percentage: isCasheaEnabled && cartSubtotal > 0 
          ? ((casheaInitialAmount / cartSubtotal) * 100) 
          : 0,
        financing_type: isKreceEnabled ? 'krece' : (isCasheaEnabled ? 'cashea' : null)
      };

      const receiptHtml = buildInvoiceHtml(saleData, getTaxRate(), getReceiptFooter());
      setReceiptCopyHtml(receiptHtml);
      setReceiptCopySaveFailed(false);

      // Mostrar modal de completado
      setCompletedSaleData(saleData);
      setShowSaleModal(true);

      void persistGeneratedReceiptCopy({
        saleId: String(saleId),
        html: receiptHtml,
        companyId: String(userProfile.company_id),
        storeId: String(resolvedStoreId || storeId || ''),
      });
      
      // Finalizar procesamiento
      setIsProcessingSale(false);
      
      console.log('Venta procesada exitosamente:', data);
      
    } catch (error) {
      // Este catch solo debe capturar errores del RPC principal o errores inesperados
      console.error('Error crítico al procesar la venta:', error);
      
      toast({
        title: "Error al procesar venta",
        description: (error as Error).message || "Ocurrió un error inesperado. Por favor, intenta nuevamente.",
        variant: "destructive",
      });
      setIsProcessingSale(false);
    }
  };

  const generateThermalReceipt = (saleData: any) => {
    const receiptContent = `
FACTURA DE VENTA
================
Factura: ${saleData.invoice_number}
Fecha: ${new Date().toLocaleString('es-VE')}
Cliente: ${saleData.customer}
${saleData.customer_id ? `CI/RIF: ${saleData.customer_id}` : ''}

PRODUCTOS:
${saleData.items.map((item: any) => 
  `${item.name}
  ${item.quantity} x Bs ${(item.price * saleData.bcv_rate).toFixed(2)} = Bs ${(item.price * item.quantity * saleData.bcv_rate).toFixed(2)}`
).join('\n')}

================
Subtotal: Bs ${saleData.total_bs ? (saleData.subtotal_usd * saleData.bcv_rate).toFixed(2) : (saleData.subtotal_usd * bcvRate).toFixed(2)}
TOTAL: Bs ${saleData.total_bs ? saleData.total_bs.toFixed(2) : (saleData.total_usd * bcvRate).toFixed(2)}

Tasa BCV: Bs ${saleData.bcv_rate || bcvRate}
Método: ${paymentMethods.find(m => m.id === selectedPaymentMethod)?.name}
${saleData.krece_enabled ? `
================
${saleData.financing_type === 'cashea' ? 'Cashea' : 'Krece'} Financiamiento:
Inicial: $${saleData.krece_initial_amount.toFixed(2)} (${saleData.krece_initial_percentage.toFixed(1)}%)
A financiar: $${saleData.krece_financed_amount.toFixed(2)}
================` : ''}

¡Gracias por su compra!
================
    `.trim();

    // Create printable window for 44mm thermal receipt
    const printWindow = window.open('', '_blank', 'width=300,height=600');
    if (printWindow) {
      printWindow.document.write(`
        <html>
          <head>
            <title>Factura</title>
            <style>
              body {
                font-family: 'Courier New', monospace;
                font-size: 12px;
                line-height: 1.2;
                margin: 0;
                padding: 5px;
                width: 44mm;
                max-width: 44mm;
              }
              @media print {
                body { margin: 0; padding: 2px; }
                @page { size: 44mm auto; margin: 0; }
              }
            </style>
          </head>
          <body>
            <pre>${receiptContent}</pre>
            <script>
              window.onload = function() {
                window.print();
                setTimeout(function() { window.close(); }, 1000);
              }
            </script>
          </body>
        </html>
      `);
      printWindow.document.close();
    }
  };

  // Estable: evita que re-renders del POS cancelen el auto-print del modal de cierre.
  const handlePrintCompletedSaleInvoice = useCallback(() => {
    console.log('📄 POS - onPrintInvoice llamado, completedSaleData:', completedSaleData?.invoice_number);
    if (receiptCopyHtml) {
      printInvoiceHtml(receiptCopyHtml);
    } else if (completedSaleData) {
      printInvoiceHtml(buildInvoiceHtml(completedSaleData, getTaxRate(), getReceiptFooter()));
    } else {
      console.warn('⚠️ POS - completedSaleData es null, no se puede imprimir');
    }
  }, [completedSaleData, getReceiptFooter, getTaxRate, receiptCopyHtml]);

  // Validar que cajeros tengan tienda asignada
  if (userProfile?.role === 'cashier' && !userProfile?.assigned_store_id) {
    return (
      <div className="flex items-center justify-center h-[calc(100vh-8rem)]">
        <Card className="p-6 max-w-md text-center">
          <div className="flex flex-col items-center gap-4">
            <div className="w-16 h-16 rounded-sm bg-yellow-500/20 flex items-center justify-center shadow-md shadow-yellow-500/50 border-none">
              <Store className="w-8 h-8 text-yellow-600" />
            </div>
            <div>
              <h2 className="text-xl font-bold mb-2">Tienda no asignada</h2>
              <p className="text-muted-foreground mb-4">
                Tu cuenta no tiene una tienda asignada. Contacta al administrador para que te asigne una tienda y puedas comenzar a realizar ventas.
              </p>
              <p className="text-sm text-muted-foreground">
                Una vez asignada una tienda, podrás ver los productos, consultar el inventario y realizar ventas desde esa sucursal.
              </p>
            </div>
          </div>
        </Card>
      </div>
    );
  }

  // 🔥 RESTAURACIÓN: Si no hay tienda válida, forzar Step 1 (selección de tienda)
  // No bloquear completamente, sino mostrar el Step 1 para que el usuario seleccione
  useEffect(() => {
    if (!hasValidStore) {
      setCurrentStep(1);
    }
  }, [hasValidStore]);


  return (
    <div className="h-screen flex flex-col overflow-hidden">
      {/* ===== HEADER PRINCIPAL (Igual al Modal) ===== */}
      <div className="flex-shrink-0 border-b p-4">
        <div className="flex items-center justify-between">
          {/* Título */}
          <div className="flex items-center gap-3">
            <ShoppingCart className="w-7 h-7 text-primary" />
            <h1 className="text-2xl font-bold">Punto de Venta</h1>
          </div>
          
          {/* Tasa BCV */}
          <div className="flex items-center gap-2 glass-green-dark px-4 py-2 rounded-full border border-emerald-500/40 shadow-lg shadow-emerald-500/30">
            <DollarSign className="w-4 h-4 text-emerald-300 brightness-150" />
            <span className="text-sm text-white font-medium">Tasa BCV:</span>
            <span className="font-bold text-emerald-300 text-lg brightness-110">Bs {bcvRate.toFixed(2)}</span>
          </div>
        </div>
        
        {/* Step Indicator */}
        <div className="flex items-center justify-center gap-2 mt-4">
          {[
            { num: 1, label: 'Tienda', icon: Store },
            { num: 2, label: 'Cliente', icon: User },
            { num: 3, label: 'Productos', icon: ShoppingCart },
            { num: 4, label: 'Pago', icon: CreditCard },
            { num: 5, label: 'Resumen', icon: Check },
          ].map((step, index) => {
            const Icon = step.icon;
            const isActive = currentStep === step.num;
            const isCompleted = currentStep > step.num;
            const canNavigate = step.num < currentStep;
            
            return (
              <React.Fragment key={step.num}>
                <button
                  onClick={() => canNavigate && setCurrentStep(step.num)}
                  disabled={!canNavigate}
                  className={`flex items-center gap-2 px-3 py-1.5 rounded-full transition-all text-sm ${
                    isActive 
                      ? 'bg-primary-dark text-white shadow-md' 
                      : isCompleted 
                        ? 'glass-input text-emerald-300 border border-emerald-500/50 hover:border-emerald-500/70 cursor-pointer' 
                        : 'glass-input text-white/70 border border-white/10 cursor-not-allowed'
                  }`}
                >
                  {isCompleted ? <Check className="w-4 h-4 text-emerald-300" /> : <Icon className="w-4 h-4" />}
                  <span className="hidden sm:inline">{step.label}</span>
                </button>
                {index < 4 && (
                  <div className={`w-6 h-0.5 ${currentStep > step.num ? 'bg-accent-primary' : 'bg-muted'}`} />
                )}
              </React.Fragment>
            );
          })}
        </div>
        
        {/* Info Bar: Tienda + Cliente (visible después de seleccionar) */}
        {currentStep > 1 && selectedStore && (
          <div className="flex items-center gap-4 mt-3 p-3 glass-green-dark rounded-lg border border-emerald-500/30">
            <div className="flex items-center gap-2">
              <Store className="w-4 h-4 text-emerald-300 brightness-150" />
              <span className="font-semibold text-sm text-white">{selectedStore.name}</span>
            </div>
            {selectedCustomer && (
              <>
                <div className="w-px h-6 bg-white/20" />
                <div className="flex items-center gap-2">
                  <User className="w-4 h-4 text-emerald-300 brightness-150" />
                  <span className="font-semibold text-sm text-white">{selectedCustomer.name}</span>
                  <Badge variant="outline" className="text-xs bg-emerald-500/30 text-emerald-300 border-emerald-500/50 font-medium shadow-sm shadow-emerald-500/20">{selectedCustomer.id_number}</Badge>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {failedReceiptCopies.length > 0 && (
        <div className="flex-shrink-0 mx-4 mt-3 p-3 rounded-lg border border-red-400/70 bg-red-500/15">
          <p className="text-sm font-semibold text-red-100">
            {RECEIPT_COPY_SAVE_FAILED}
          </p>
          <div className="mt-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                void retrySaveReceiptCopies();
              }}
            >
              Reintentar guardar copia
            </Button>
          </div>
        </div>
      )}

      {(pendingSaleNotice || visiblePendingSales.length > 0) && (
        <div className="flex-shrink-0 mx-4 mt-3 p-3 rounded-lg border border-amber-400/70 bg-amber-500/15">
          <p className="text-sm font-semibold text-amber-100">
            {pendingSaleNotice || PENDING_SALE_NOTICE}
          </p>
          {pendingSyncFailed && (
            <p className="text-xs text-amber-50 mt-1">
              La venta sigue pendiente de confirmación.
            </p>
          )}
          {visiblePendingSales.length > 0 && (
            <ul className="mt-2 space-y-1 text-xs text-amber-50">
              {visiblePendingSales.map((sale) => (
                <li key={sale.pendingSaleId}>
                  {sale.kind === 'own'
                    ? `Pendiente propia${sale.createdAt ? ` · ${new Date(sale.createdAt).toLocaleString('es-VE')}` : ''}${sale.totalUsd != null ? ` · $${sale.totalUsd.toFixed(2)}` : ''}`
                    : 'Hay una venta pendiente de otro operador en esta sucursal.'}
                </li>
              ))}
            </ul>
          )}
          {pendingCartLocked && (
            <div className="mt-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={startAnotherSaleWhilePending}
              >
                Iniciar otra venta
              </Button>
            </div>
          )}
        </div>
      )}
      
      {/* ===== CONTENIDO PRINCIPAL (Scrollable) ===== */}
      <div className="flex-1 overflow-y-auto p-4">

      {/* 🔥 RESTAURACIÓN: STEP 1 siempre visible cuando no hay tienda válida */}
      {/* ========== STEP 1: Selección de Tienda (PANEL INLINE) ========== */}
      {(currentStep === 1 || !hasValidStore) && (
        <Card className="p-6 glass-card border border-green-500/30 animate-fade-in">
          <div className="max-w-2xl mx-auto text-center">
            <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-primary/10 flex items-center justify-center">
              <Store className="w-8 h-8 text-primary" />
            </div>
            <h2 className="text-2xl font-bold mb-2">Tienda de Operación</h2>
            <p className="text-muted-foreground mb-6">
              {isRestrictedToStore 
                ? `Operando desde: ${selectedStore?.name || 'Tu tienda asignada'}`
                : 'Elige la sucursal desde donde realizarás la venta'
              }
            </p>
            
            {storeLoading ? (
              <div className="flex items-center justify-center py-8">
                <Loader2 className="w-8 h-8 animate-spin text-primary" />
              </div>
            ) : availableStores.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground">
                <Store className="w-16 h-16 mx-auto mb-4 opacity-30" />
                <p>No hay tiendas disponibles</p>
              </div>
            ) : isRestrictedToStore ? (
              // Para managers y cajeros: mostrar solo su tienda asignada (sin selector)
              <div className="py-8">
                <Card className="p-6 bg-primary/5 border border-primary/20">
                  <div className="flex items-center justify-center gap-3">
                    <Store className="w-8 h-8 text-primary" />
                    <div>
                      <p className="text-lg font-bold">
                        {selectedStore?.name || availableStores.find(s => s.id === (userProfile as any)?.assigned_store_id)?.name || 'Cargando...'}
                      </p>
                      <p className="text-sm text-muted-foreground">Tienda asignada</p>
                    </div>
                  </div>
                </Card>
              </div>
            ) : (
              // Para admins: mostrar selector de tiendas
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {availableStores.map((store) => (
                  <Button
                    key={store.id}
                    variant={selectedStore?.id === store.id ? "default" : "outline"}
                    className={`h-auto p-4 justify-start text-white ${
                      selectedStore?.id === store.id 
                        ? 'bg-primary-dark glow-primary' 
                        : 'glass-input hover:bg-primary/20 border-white/20'
                    }`}
                    onClick={() => {
                      // 🔥 RESTAURACIÓN: Sincronizar tanto selectedStore como selectedStoreId
                      setSelectedStore(store);
                      setSelectedStoreId(store.id); // Asegurar que selectedStoreId sea un UUID válido
                      setHasSelectedStoreInSession(true);
                    }}
                  >
                    <Store className="w-5 h-5 mr-3" />
                    <span className="font-semibold">{store.name}</span>
                  </Button>
                ))}
              </div>
            )}
            
            <div className="mt-6 flex justify-center">
              <Button
                onClick={() => {
                  // Si es manager/cashier, asegurar que la tienda esté seleccionada
                  if (isRestrictedToStore && selectedStore) {
                    setHasSelectedStoreInSession(true);
                  }
                  // 🔥 RESTAURACIÓN: Asegurar que selectedStoreId sea un UUID válido antes de continuar
                  if (selectedStore && selectedStoreId !== 'all') {
                    setSelectedStoreId(selectedStore.id);
                  }
                  setCurrentStep(2);
                }}
                disabled={!hasValidStore || (!isRestrictedToStore && !hasSelectedStoreInSession)}
                className="bg-primary-dark glow-primary px-8"
                title={!hasValidStore ? "Debes seleccionar una sucursal específica para continuar" : undefined}
              >
                Continuar
                <ChevronRight className="w-4 h-4 ml-2" />
              </Button>
            </div>
          </div>
        </Card>
      )}

      {/* 🔥 RESTAURACIÓN: Solo mostrar Steps 2+ si hay tienda válida */}
      {hasValidStore && (
        <>
      {/* ========== STEP 2: Identificación de Cliente (PANEL INLINE) ========== */}
      {currentStep === 2 && (
        <Card className="p-6 glass-card border border-green-500/30 animate-fade-in">
          <div className="max-w-2xl mx-auto">
            <div className="text-center mb-6">
              <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-primary/10 flex items-center justify-center">
                <User className="w-8 h-8 text-primary" />
              </div>
              <h2 className="text-2xl font-bold mb-2">Identifica al Cliente</h2>
              <p className="text-muted-foreground">
                Busca por Cédula o RIF para validar el cliente
              </p>
            </div>
            
            {/* Si ya hay cliente seleccionado, mostrar info */}
            {selectedCustomer ? (
              <Card className="p-4 bg-accent-hover/10 border border-accent-primary/30 mb-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-full bg-accent-primary/20 flex items-center justify-center">
                      <Check className="w-5 h-5 text-accent-primary" />
                    </div>
                    <div>
                      <p className="font-semibold">{selectedCustomer.name}</p>
                      <p className="text-sm text-emerald-300 font-medium">{selectedCustomer.id_number}</p>
                    </div>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setSelectedCustomer(null);
                      setIdSearchTerm('');
                      setCustomerNotFound(false);
                      setShowRegistrationForm(false);
                    }}
                  >
                    Cambiar Cliente
                  </Button>
                </div>
              </Card>
            ) : (
              <>
                {/* Buscador de cliente */}
                <div className="space-y-4">
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-white/70" />
                      <Input
                        type="text"
                        placeholder="Ingresa la Cédula o RIF..."
                        value={idSearchTerm}
                        onChange={(e) => setIdSearchTerm(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && idSearchTerm.trim().length >= 3) {
                            searchCustomerById(idSearchTerm);
                          }
                        }}
                        className="pl-10 h-12 text-lg glass-input text-white"
                      />
                    </div>
                    <Button
                      onClick={() => searchCustomerById(idSearchTerm)}
                      disabled={idSearchTerm.trim().length < 3 || isSearchingCustomer}
                      className="h-12 px-6"
                    >
                      {isSearchingCustomer ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Search className="w-4 h-4" />
                      )}
                    </Button>
                  </div>
                  
                  {idSearchTerm.trim().length > 0 && idSearchTerm.trim().length < 3 && (
                    <p className="text-xs text-muted-foreground">Ingresa al menos 3 caracteres para buscar</p>
                  )}
                </div>
                
                {/* Cliente no encontrado - Mostrar registro */}
                {customerNotFound && !showRegistrationForm && (
                  <Card className="mt-4 p-4 bg-amber-500/10 border border-amber-500/30">
                    <div className="flex items-center gap-3 mb-3">
                      <AlertCircle className="w-5 h-5 text-amber-600" />
                      <p className="font-medium">Cliente no registrado</p>
                    </div>
                    <p className="text-sm text-muted-foreground mb-3">
                      La cédula <span className="font-mono font-bold">{idSearchTerm}</span> no está en el sistema.
                    </p>
                    <Button
                      onClick={() => setShowRegistrationForm(true)}
                      className="w-full bg-amber-600 hover:bg-amber-700"
                    >
                      Registrar Nuevo Cliente
                    </Button>
                  </Card>
                )}
                
                {/* Formulario de registro inline */}
                {showRegistrationForm && (
                  <Card className="mt-4 p-4 bg-zinc-900/80 border border-green-500/30 animate-in slide-in-from-top">
                    <h3 className="text-lg font-semibold mb-4 flex items-center gap-2">
                      <User className="w-5 h-5 text-green-500" />
                      Registrar Nuevo Cliente
                    </h3>
                    <div className="space-y-4">
                      <div>
                        <Label className="text-sm text-white/90">Cédula / RIF</Label>
                        <Input
                          value={newCustomer.id_number}
                          disabled
                          className="font-mono glass-input text-white/70"
                        />
                      </div>
                      <div>
                        <Label className="text-sm text-white/90">Nombre Completo *</Label>
                        <Input
                          placeholder="Ej: Juan Pérez"
                          value={newCustomer.name}
                          onChange={(e) => setNewCustomer(prev => ({ ...prev, name: e.target.value }))}
                          autoFocus
                          className="glass-input text-white"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <Label className="text-sm text-white/90">Teléfono (opcional)</Label>
                          <Input
                            placeholder="04XX-XXXXXXX"
                            value={newCustomer.phone}
                            onChange={(e) => setNewCustomer(prev => ({ ...prev, phone: e.target.value }))}
                            className="glass-input text-white"
                          />
                        </div>
                        <div>
                          <Label className="text-sm text-white/90">Email (opcional)</Label>
                          <Input
                            type="email"
                            placeholder="correo@ejemplo.com"
                            value={newCustomer.email}
                            onChange={(e) => setNewCustomer(prev => ({ ...prev, email: e.target.value }))}
                            className="glass-input text-white"
                          />
                        </div>
                      </div>
                      <div>
                        <Label className="text-sm text-white/90">Dirección (opcional)</Label>
                        <Input
                          placeholder="Dirección del cliente"
                          value={newCustomer.address}
                          onChange={(e) => setNewCustomer(prev => ({ ...prev, address: e.target.value }))}
                          className="glass-input text-white"
                        />
                      </div>
                      <div className="flex gap-2 pt-2">
                        <Button
                          variant="outline"
                          onClick={() => {
                            setShowRegistrationForm(false);
                            setNewCustomer({ name: '', id_number: '', phone: '', email: '', address: '' });
                          }}
                          className="flex-1"
                        >
                          Cancelar
                        </Button>
                        <Button
                          onClick={createNewCustomer}
                          disabled={!newCustomer.name.trim()}
                          className="flex-1"
                        >
                          Registrar y Continuar
                        </Button>
                      </div>
                    </div>
                  </Card>
                )}
              </>
            )}
            
            {/* Botones de navegación */}
            <div className="mt-6 flex justify-between">
              <Button
                variant="outline"
                onClick={() => setCurrentStep(1)}
              >
                <ChevronLeft className="w-4 h-4 mr-2" />
                Anterior
              </Button>
              <Button
                onClick={() => setCurrentStep(3)}
                disabled={!selectedCustomer}
                className="bg-primary-dark glow-primary"
              >
                Continuar
                <ChevronRight className="w-4 h-4 ml-2" />
              </Button>
            </div>
          </div>
        </Card>
      )}

      {/* ========== STEP 3: Productos/Carrito (2 COLUMNAS COMO EL MODAL) ========== */}
      {currentStep === 3 && (
        <div className="flex flex-col h-full animate-fade-in">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 flex-1 overflow-hidden">
            {/* Columna Izquierda: Búsqueda de Productos */}
            <div className="flex flex-col gap-3 overflow-hidden">
            {/* Search Bar */}
            <Card className="p-4 glass-card shrink-0">
          <div className="flex items-center gap-3">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-white/70" />
              <Input
                type="text"
                placeholder={scanMode ? "Escanear código de barras..." : "Buscar productos..."}
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                ref={searchInputRef}
                onKeyDown={async (e) => {
                  if (e.key === 'Enter' && searchTerm.trim()) {
                    if (scanMode) {
                      await handleBarcodeScanned(searchTerm.trim());
                      setSearchTerm("");
                      setTimeout(() => searchInputRef.current?.focus(), 0);
                    } else {
                      await searchProducts(searchTerm);
                      setHasSearched(true);
                    }
                  }
                }}
                className="pl-10 pr-4 h-12 text-lg glass-input text-white border border-green-500/30 shadow-md shadow-green-500/40 focus:shadow-lg focus:shadow-green-500/50 focus:glow-primary"
              />
            </div>
            <Button 
              size="sm" 
              variant={scanMode ? "default" : "outline"}
              className={scanMode ? "px-3 bg-primary-dark glow-primary text-white" : "px-3 glass-input text-white hover:bg-primary/20"}
              title={scanMode ? "Modo escáner activo" : "Activar modo escáner"}
              onClick={() => setScanMode((v) => !v)}
            >
              <Scan className="w-4 h-4" />
            </Button>
          </div>
            {!scanMode && <div className="mt-3 text-sm text-muted-foreground">Escriba para buscar…</div>}
          </Card>

          {/* Products toolbar */}
          <div className="flex items-center justify-between shrink-0">
            <div className="text-sm text-muted-foreground">
            {isSearching ? 'Buscando...' : `${filteredProducts.length} productos`}
          </div>
          <div className="flex items-center gap-2">
            <Select value={categoryFilter} onValueChange={setCategoryFilter}>
              <SelectTrigger className="w-32 h-8 text-xs glass-input border-white/20 text-white">
                <SelectValue placeholder="Categoría" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todas</SelectItem>
                {PRODUCT_CATEGORIES.map((category) => (
                  <SelectItem key={category.value} value={category.value}>
                    {category.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button variant={productView==='cards'? 'default':'outline'} size="sm" className={productView==='cards'? 'bg-primary-dark text-white':'glass-input text-white'} onClick={() => setProductView('cards')}>Cards</Button>
            <Button variant={productView==='list'? 'default':'outline'} size="sm" className={productView==='list'? 'bg-primary-dark text-white':'glass-input text-white'} onClick={() => setProductView('list')}>Lista</Button>
            </div>
          </div>

          {/* Products View (Scrollable) */}
          <div className="flex flex-col gap-3 overflow-y-auto pr-2" style={{ maxHeight: 'calc(60vh - 8rem)' }}>
            {!hasSearched ? (
            <div className="col-span-full text-center py-8">
              <Search className="w-16 h-16 mx-auto mb-4 text-muted-foreground/30" />
              <p className="text-muted-foreground">Escriba para buscar o escanee un código</p>
            </div>
          ) : isSearching ? (
            <PosProductListSkeleton count={6} />
          ) : filteredProducts.length === 0 ? (
            <div className="col-span-full text-center py-8">
              <Search className="w-16 h-16 mx-auto mb-4 text-muted-foreground/30" />
              <p className="text-muted-foreground">No se encontraron productos</p>
            </div>
          ) : (
            productView === 'cards' ? (
              filteredProducts.map((product) => (
                <Card key={product.id} className="p-4 glass-card hover-glow cursor-pointer" onClick={() => addToCart(product).catch(console.error)}>
                  <div className="flex items-center gap-4 min-h-[56px]">
                    <div className="w-12 h-12 rounded-sm bg-gradient-glow flex items-center justify-center shrink-0">
                      <ShoppingCart className="w-5 h-5 text-primary" />
                    </div>
                    <div className="flex-1 min-w-0 pr-2">
                      <h3 className="font-medium text-sm truncate">{product.name}</h3>
                      <div className="flex gap-3 text-xs text-muted-foreground">
                        <span className="truncate">{product.sku}</span>
                        {product.barcode && <span className="truncate">CB: {product.barcode}</span>}
                      </div>
                    </div>
                    <div className="text-right text-sm font-semibold whitespace-nowrap ml-auto">
                      <div>${ (product.sale_price_usd ?? 0).toFixed(2) }</div>
                      <div className={`text-xs font-medium ${productStock[product.id] > 0 ? 'text-green-600' : 'text-red-600'}`}>
                        Stock: {productStock[product.id] || 0}
                      </div>
                    </div>
                  </div>
                </Card>
              ))
            ) : (
              filteredProducts.map((product) => (
                <div key={product.id} className="grid grid-cols-12 items-center gap-3 p-4 rounded-sm glass-card border border-green-500/30 shadow-md shadow-green-500/40 hover:shadow-lg hover:shadow-green-500/50 cursor-pointer min-h-[56px]" onClick={() => addToCart(product).catch(console.error)}>
                  <div className="col-span-5 truncate text-sm pr-2">{product.name}</div>
                  <div className="col-span-2 font-mono text-xs text-muted-foreground truncate pr-2">{product.sku}</div>
                  <div className="col-span-2 text-xs text-muted-foreground truncate pr-2">{product.barcode ?? '-'}</div>
                  <div className="col-span-1 text-xs text-muted-foreground truncate">{product.category ?? '-'}</div>
                  <div className="col-span-2 text-right">
                    <div className="text-sm font-semibold whitespace-nowrap">${(product.sale_price_usd ?? 0).toFixed(2)}</div>
                    <div className={`text-xs font-medium ${productStock[product.id] > 0 ? 'text-green-600' : 'text-red-600'}`}>
                      Stock: {productStock[product.id] || 0}
                    </div>
                  </div>
                </div>
              ))
            )
            )}
          </div>

          </div>

          {/* Columna Derecha: Carrito */}
          <div className="flex flex-col gap-3 overflow-hidden">
            <Card className="glass-card flex flex-col flex-1 overflow-hidden">
              <div className="flex items-center justify-between p-3 border-b border-green-500/30">
                <h3 className="text-lg font-semibold flex items-center gap-2">
                  <ShoppingCart className="w-5 h-5" />
                  Carrito
                </h3>
                <Badge variant="secondary">{cart.length} {cart.length === 1 ? 'producto' : 'productos'}</Badge>
              </div>
              
              <div className="flex-1 overflow-y-auto p-3">
                {cart.length === 0 ? (
                  <div className="text-center py-12 text-muted-foreground flex flex-col items-center justify-center h-full">
                    <ShoppingCart className="w-16 h-16 mb-4 opacity-30" />
                    <p className="text-lg">Carrito vacío</p>
                    <p className="text-sm">Busca productos a la izquierda para agregarlos</p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {cart.map((item) => (
                      <Card key={item.id} className="p-3 border border-green-500/20">
                        <div className="flex items-start gap-3">
                          <div className="flex-1 min-w-0">
                            <p className="font-medium text-sm truncate">{item.name}</p>
                            <p className="text-xs text-muted-foreground">{item.sku}</p>
                          </div>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="w-7 h-7 text-destructive hover:bg-destructive/10"
                            onClick={() => removeFromCart(item.id)}
                            disabled={pendingCartLocked}
                          >
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        </div>
                        
                        <div className="flex items-center justify-between mt-3 pt-2 border-t border-dashed">
                          {/* Precio */}
                          <div className="flex items-center gap-1">
                            <span className="text-xs text-muted-foreground">$</span>
                            <Input
                              type="number"
                              value={priceInputs[item.id] ?? item.price.toFixed(2)}
                              onChange={(e) => handleUnitPriceChange(item.id, e.target.value)}
                              onBlur={() => commitUnitPrice(item)}
                              disabled={pendingCartLocked}
                              className="w-20 h-8 text-sm text-right glass-input text-white"
                              step="0.01"
                            />
                          </div>
                          
                          {/* Cantidad */}
                          <div className="flex items-center gap-1">
                            <Button
                              size="icon"
                              variant="outline"
                              className="w-7 h-7"
                              onClick={() => updateQuantity(item.id, -1).catch(console.error)}
                              disabled={pendingCartLocked || item.quantity <= 1}
                            >
                              <Minus className="w-3 h-3" />
                            </Button>
                            <span className="w-8 text-center font-semibold">{item.quantity}</span>
                            <Button
                              size="icon"
                              variant="outline"
                              className="w-7 h-7"
                              onClick={() => updateQuantity(item.id, 1).catch(console.error)}
                              disabled={pendingCartLocked}
                            >
                              <Plus className="w-3 h-3" />
                            </Button>
                          </div>
                          
                          {/* Subtotal */}
                          <div className="text-right">
                            <p className="font-bold text-green-600">${(item.price * item.quantity).toFixed(2)}</p>
                          </div>
                        </div>
                        
                        {/* IMEI Inputs Inline para teléfonos */}
                        {item.category === 'phones' && item.quantity > 0 && (
                          <div className="mt-3 pt-3 border-t border-dashed border-muted-foreground/30 space-y-2">
                            <div className="flex items-center gap-2 text-xs text-muted-foreground">
                              <Smartphone className="w-3 h-3" />
                              <span>Registrar IMEI por unidad ({item.imeis?.filter(i => i?.trim() && i.trim().length >= 15).length || 0}/{item.quantity})</span>
                              {(item.imeis?.filter(i => i?.trim() && i.trim().length >= 15).length || 0) === item.quantity && (
                                <Check className="w-3 h-3 text-green-500" />
                              )}
                            </div>
                            <div className="space-y-1">
                              {Array.from({ length: item.quantity }, (_, index) => {
                                const imeiValue = item.imeis?.[index] || '';
                                const isValidLength = imeiValue.trim().length >= 15 && imeiValue.trim().length <= 17;
                                const hasValue = imeiValue.trim().length > 0;
                                const isInvalidLength = hasValue && !isValidLength;
                                
                                return (
                                  <div key={index} className="flex items-center gap-2">
                                    <span className="text-xs text-muted-foreground w-12 flex-shrink-0">
                                      Equipo {index + 1}:
                                    </span>
                                    <Input
                                      type="text"
                                      placeholder="Escanear o ingresar IMEI (15-17 dígitos)"
                                      value={imeiValue}
                                      onChange={(e) => updateIMEI(item.id, index, e.target.value)}
                                      className={`h-8 text-xs font-mono flex-1 glass-input
                                        ${isValidLength 
                                          ? 'border-green-500 text-green-300' 
                                          : isInvalidLength 
                                            ? 'border-red-500 text-red-300' 
                                            : 'border-amber-400 text-amber-300 text-white'
                                        }`}
                                    />
                                    {isValidLength && <Check className="w-4 h-4 text-green-500 flex-shrink-0" />}
                                    {isInvalidLength && <AlertCircle className="w-4 h-4 text-red-500 flex-shrink-0" />}
                                  </div>
                                );
                              })}
                            </div>
                            {/* Mensaje de validación */}
                            {(() => {
                              const validImeis = item.imeis?.filter(i => i?.trim() && i.trim().length >= 15 && i.trim().length <= 17).length || 0;
                              const missingImeis = item.quantity - validImeis;
                              if (missingImeis > 0) {
                                return (
                                  <div className="flex items-center gap-1 text-xs text-amber-500">
                                    <AlertCircle className="w-3 h-3" />
                                    <span>Faltan {missingImeis} IMEI(s) por registrar</span>
                                  </div>
                                );
                              }
                              return null;
                            })()}
                          </div>
                        )}
                      </Card>
                    ))}
                  </div>
                )}
              </div>
              
              {/* Subtotal del carrito */}
              {cart.length > 0 && (
                <div className="p-3 border-t border-green-500/30 glass-muted-dark">
                  <div className="flex justify-between items-center">
                    <span className="font-medium">Subtotal:</span>
                    <span className="text-xl font-bold text-green-600">${subtotalUSD.toFixed(2)}</span>
                  </div>
                </div>
              )}
            </Card>
          </div>
          </div>
          
          {/* Footer con navegación */}
          <div className="flex justify-between items-center pt-4 border-t mt-4">
            <Button variant="outline" onClick={() => setCurrentStep(2)}>
              <ChevronLeft className="w-4 h-4 mr-2" />
              Anterior
            </Button>
            <div className="text-center">
              <p className="text-sm text-muted-foreground">Paso 3 de 5</p>
            </div>
            <Button 
              onClick={() => setCurrentStep(4)} 
              disabled={cart.length === 0}
              className="bg-primary-dark glow-primary"
            >
              Continuar a Pago
              <ChevronRight className="w-4 h-4 ml-2" />
            </Button>
          </div>
        </div>
      )}

      {/* ========== STEP 4: Pago y Financiamiento (PANEL SEPARADO) ========== */}
      {currentStep === 4 && (
        <div className="flex flex-col h-full animate-fade-in">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 flex-1">
            {/* Columna Izquierda: Financiamiento y Métodos de Pago */}
            <div className="space-y-4">

              {/* KRece Financing Section */}
              <Card className="p-3 glass-card">
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-sm font-semibold flex items-center gap-2">
                  <img 
                    src="/krece_icono.png" 
                    alt="Krece"
                    className="w-4 h-4 object-contain"
                  />
                  Krece Financiamiento
                </h3>
                <Button
                  variant={isKreceEnabled ? "default" : "outline"}
                  size="sm"
                  onClick={() => {
                    if (!isKreceEnabled) {
                      const next = activateExclusiveFinancingProvider({
                        target: "krece",
                        subtotal: subtotalUSD,
                        defaultPercentage: 30,
                      });
                      setIsKreceEnabled(next.krece.enabled);
                      setKreceInitialMode(next.krece.mode);
                      setKreceInitialAmount(next.krece.initialAmount);
                      setKrecePercentageInput(next.krece.percentageInput);
                      setKreceUsdInput(next.krece.usdInput);
                      setIsCasheaEnabled(next.cashea.enabled);
                      setCasheaInitialMode(next.cashea.mode);
                      setCasheaInitialAmount(next.cashea.initialAmount);
                      setCasheaPercentageInput(next.cashea.percentageInput);
                      setCasheaUsdInput(next.cashea.usdInput);
                    } else {
                      setIsKreceEnabled(false);
                      setKreceInitialAmount(0);
                      setKrecePercentageInput("");
                      setKreceUsdInput("");
                      setKreceInitialMode("percentage");
                    }
                  }}
                  className={`text-xs ${isKreceEnabled ? "bg-blue-600 hover:bg-blue-700 text-white" : "glass-input text-white hover:bg-blue-500/20"}`}
                  disabled={isCasheaEnabled} // Deshabilitar si Cashea está activo
                >
                  {isKreceEnabled ? "Activado" : "Activar"}
                </Button>
            </div>
            
            {isKreceEnabled && (
              <div className="space-y-3">
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant={kreceInitialMode === "percentage" ? "default" : "outline"}
                    className="text-xs flex-1"
                    onClick={() => {
                      const next = switchFinancingInitialMode({
                        nextMode: "percentage",
                        current: {
                          enabled: true,
                          mode: kreceInitialMode,
                          initialAmount: kreceInitialAmount,
                          percentageInput: krecePercentageInput,
                          usdInput: kreceUsdInput,
                        },
                        subtotal: subtotalUSD,
                        fallbackPercentage: 30,
                      });
                      setKreceInitialMode(next.mode);
                      setKreceInitialAmount(next.initialAmount);
                      setKrecePercentageInput(next.percentageInput);
                      setKreceUsdInput(next.usdInput);
                    }}
                  >
                    Porcentaje
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={kreceInitialMode === "usd" ? "default" : "outline"}
                    className="text-xs flex-1"
                    onClick={() => {
                      const next = switchFinancingInitialMode({
                        nextMode: "usd",
                        current: {
                          enabled: true,
                          mode: kreceInitialMode,
                          initialAmount: kreceInitialAmount,
                          percentageInput: krecePercentageInput,
                          usdInput: kreceUsdInput,
                        },
                        subtotal: subtotalUSD,
                        fallbackPercentage: 30,
                      });
                      setKreceInitialMode(next.mode);
                      setKreceInitialAmount(next.initialAmount);
                      setKrecePercentageInput(next.percentageInput);
                      setKreceUsdInput(next.usdInput);
                    }}
                  >
                    Monto USD
                  </Button>
                </div>

                {kreceInitialMode === "percentage" ? (
                <div className="space-y-2">
                  <label className="text-xs font-medium text-white/90">
                    Porcentaje de inicial (%):
                  </label>
                  <Input
                    id="krece-percentage-input"
                    ref={kreceInputRef}
                    type="number"
                    value={krecePercentageInput}
                    onChange={(e) => {
                      const inputValue = e.target.value;
                      setKrecePercentageInput(inputValue);
                      
                      if (inputValue !== "" && !isNaN(parseFloat(inputValue))) {
                        const percentage = parseFloat(inputValue);
                        if (percentage >= 0 && percentage <= 100) {
                          const normalizedPercentage = normalizePercentage(percentage);
                          const amount = calculateAmountFromPercentage(normalizedPercentage, subtotalUSD);
                          setKreceInitialAmount(amount);
                        }
                      } else if (inputValue === "") {
                        setKreceInitialAmount(0);
                      }
                    }}
                    onBlur={(e) => {
                      const inputValue = e.target.value;
                      if (inputValue === "" || isNaN(parseFloat(inputValue))) {
                        setKreceInitialAmount(0);
                        setKrecePercentageInput("");
                      } else {
                        const percentage = parseFloat(inputValue);
                        const snapped = snapToNearestFive(percentage);
                        const normalizedPercentage = normalizePercentage(snapped);
                        const amount = calculateAmountFromPercentage(normalizedPercentage, subtotalUSD);
                        setKreceInitialAmount(amount);
                        setKrecePercentageInput(normalizedPercentage.toString());
                      }
                    }}
                    className="h-10 text-sm glass-input text-white border-white/20"
                    placeholder="Ejemplo: 30, 40, 50, 60"
                    min="0"
                    max="100"
                    step="1"
                    disabled={subtotalUSD === 0}
                  />
                  {subtotalUSD === 0 ? (
                    <div className="text-xs text-muted-foreground text-center py-2">
                      Agrega productos al carrito para calcular financiamiento
                    </div>
                  ) : (
                    <div className="text-xs text-muted-foreground">
                      Ingrese el porcentaje de inicial del financiamiento (Ley del 5)
                    </div>
                  )}
                </div>
                ) : (
                <div className="space-y-2">
                  <label className="text-xs font-medium text-white/90">
                    Monto inicial (USD):
                  </label>
                  <Input
                    id="krece-usd-input"
                    type="number"
                    value={kreceUsdInput}
                    onChange={(e) => {
                      const inputValue = e.target.value;
                      setKreceUsdInput(inputValue);
                      const parsed = parseUsdInitialInput(inputValue, subtotalUSD);
                      if (parsed.ok) {
                        setKreceInitialAmount(parsed.amount);
                      }
                      // Inválido: no sobrescribir el monto con un cobro distinto
                    }}
                    onBlur={(e) => {
                      const parsed = parseUsdInitialInput(e.target.value, subtotalUSD);
                      if (parsed.ok) {
                        setKreceInitialAmount(parsed.amount);
                        setKreceUsdInput(parsed.amount.toFixed(2));
                      } else if (parsed.reason === "empty") {
                        setKreceInitialAmount(0);
                        setKreceUsdInput("");
                      }
                    }}
                    className="h-10 text-sm glass-input text-white border-white/20"
                    placeholder="Ejemplo: 20.00"
                    min="0"
                    max={subtotalUSD || undefined}
                    step="0.01"
                    disabled={subtotalUSD === 0}
                  />
                  {subtotalUSD === 0 ? (
                    <div className="text-xs text-muted-foreground text-center py-2">
                      Agrega productos al carrito para calcular financiamiento
                    </div>
                  ) : (
                    <div className="text-xs text-muted-foreground">
                      Monto exacto en USD (sin redondeo a múltiplos de 5). Equivale a{" "}
                      {derivePercentageFromAmount(kreceInitialAmount, subtotalUSD).toFixed(2)}%
                    </div>
                  )}
                  {kreceUsdInput.trim() !== "" &&
                    !parseUsdInitialInput(kreceUsdInput, subtotalUSD).ok && (
                      <div className="text-xs text-destructive">
                        Monto inválido: use un número ≥ 0 y ≤ ${subtotalUSD.toFixed(2)}
                      </div>
                    )}
                </div>
                )}

                {/* Dashboard Financiero Dual (USD + BS) */}
                {subtotalUSD > 0 && (
                  <Card className="p-3 glass-green-dark border border-blue-500/30">
                    <div className="space-y-3">
                      <div className="text-xs font-semibold text-blue-300 mb-2">
                        📊 Tablero de Control Financiero
                      </div>
                      
                      {/* Total Venta */}
                      <div className="flex justify-between items-center pb-2 border-b border-white/10">
                        <span className="text-xs font-medium text-white/80">TOTAL VENTA</span>
                        <div className="text-right">
                          <div className="font-bold text-sm text-white">
                            ${subtotalUSD.toFixed(2)}
                          </div>
                          <div className="text-[11px] text-white/70">
                            Bs. {Number((subtotalUSD * bcvRate).toFixed(2)).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </div>
                        </div>
                      </div>

                      {/* A Cobrar Hoy (Inicial) */}
                      <div className="flex justify-between items-center">
                        <span className="text-xs font-medium text-emerald-300 flex items-center gap-1">
                          🟢 A COBRAR HOY:
                        </span>
                        <div className="text-right">
                          <div className="font-bold text-sm text-emerald-400">
                            ${kreceInitialAmount.toFixed(2)}
                          </div>
                          <div className="text-[11px] text-emerald-300">
                            Bs. {Number((kreceInitialAmount * bcvRate).toFixed(2)).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </div>
                        </div>
                      </div>

                      {/* A Financiar (Deuda) */}
                      <div className="flex justify-between items-center pt-2 border-t border-white/10">
                        <span className="text-xs font-medium text-red-400 flex items-center gap-1">
                          🔴 A FINANCIAR:
                        </span>
                        <div className="text-right">
                          <div className="font-bold text-sm text-red-400">
                            ${(subtotalUSD - kreceInitialAmount).toFixed(2)}
                          </div>
                          <div className="text-[11px] text-red-300">
                            Bs. {Number(((subtotalUSD - kreceInitialAmount) * bcvRate).toFixed(2)).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </div>
                        </div>
                      </div>

                      {/* Porcentaje */}
                      <div className="flex justify-between items-center pt-1">
                        <span className="text-xs text-white/70">Porcentaje inicial:</span>
                        <span className="text-xs font-semibold text-blue-300">
                          {subtotalUSD > 0 ? ((kreceInitialAmount / subtotalUSD) * 100).toFixed(1) : '0'}%
                        </span>
                      </div>
                    </div>
                  </Card>
                )}
              </div>
            )}
              </Card>

              {/* Cashea Financing Section */}
              <Card className="p-3 glass-card">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-sm font-semibold flex items-center gap-2">
                <img 
                  src="/cashea_icono.png" 
                  alt="Cashea"
                  className="w-4 h-4 object-contain"
                  onError={(e) => {
                    // Si no existe el ícono, usar emoji como fallback visual
                    e.currentTarget.style.display = 'none';
                    const fallback = document.createElement('span');
                    fallback.className = 'text-base';
                    fallback.textContent = '💰';
                    fallback.style.marginRight = '0.5rem';
                    e.currentTarget.parentNode?.insertBefore(fallback, e.currentTarget.nextSibling);
                  }}
                />
                Cashea Financiamiento
              </h3>
              <Button
                variant={isCasheaEnabled ? "default" : "outline"}
                size="sm"
                onClick={() => {
                  if (!isCasheaEnabled) {
                    const next = activateExclusiveFinancingProvider({
                      target: "cashea",
                      subtotal: subtotalUSD,
                      defaultPercentage: 50,
                    });
                    setIsKreceEnabled(next.krece.enabled);
                    setKreceInitialMode(next.krece.mode);
                    setKreceInitialAmount(next.krece.initialAmount);
                    setKrecePercentageInput(next.krece.percentageInput);
                    setKreceUsdInput(next.krece.usdInput);
                    setIsCasheaEnabled(next.cashea.enabled);
                    setCasheaInitialMode(next.cashea.mode);
                    setCasheaInitialAmount(next.cashea.initialAmount);
                    setCasheaPercentageInput(next.cashea.percentageInput);
                    setCasheaUsdInput(next.cashea.usdInput);
                  } else {
                    setIsCasheaEnabled(false);
                    setCasheaInitialAmount(0);
                    setCasheaPercentageInput("");
                    setCasheaUsdInput("");
                    setCasheaInitialMode("percentage");
                  }
                }}
                className={`text-xs ${isCasheaEnabled ? "bg-purple-600 hover:bg-purple-700 text-white" : "glass-input text-white hover:bg-purple-500/20"}`}
                disabled={isKreceEnabled} // Deshabilitar si KRECE está activo
              >
                {isCasheaEnabled ? "Activado" : "Activar"}
              </Button>
            </div>
            
            {isCasheaEnabled && (
              <div className="space-y-2">
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant={casheaInitialMode === "percentage" ? "default" : "outline"}
                    className="text-xs flex-1"
                    onClick={() => {
                      const next = switchFinancingInitialMode({
                        nextMode: "percentage",
                        current: {
                          enabled: true,
                          mode: casheaInitialMode,
                          initialAmount: casheaInitialAmount,
                          percentageInput: casheaPercentageInput,
                          usdInput: casheaUsdInput,
                        },
                        subtotal: subtotalUSD,
                        fallbackPercentage: 50,
                      });
                      setCasheaInitialMode(next.mode);
                      setCasheaInitialAmount(next.initialAmount);
                      setCasheaPercentageInput(next.percentageInput);
                      setCasheaUsdInput(next.usdInput);
                    }}
                  >
                    Porcentaje
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={casheaInitialMode === "usd" ? "default" : "outline"}
                    className="text-xs flex-1"
                    onClick={() => {
                      const next = switchFinancingInitialMode({
                        nextMode: "usd",
                        current: {
                          enabled: true,
                          mode: casheaInitialMode,
                          initialAmount: casheaInitialAmount,
                          percentageInput: casheaPercentageInput,
                          usdInput: casheaUsdInput,
                        },
                        subtotal: subtotalUSD,
                        fallbackPercentage: 50,
                      });
                      setCasheaInitialMode(next.mode);
                      setCasheaInitialAmount(next.initialAmount);
                      setCasheaPercentageInput(next.percentageInput);
                      setCasheaUsdInput(next.usdInput);
                    }}
                  >
                    Monto USD
                  </Button>
                </div>

                {casheaInitialMode === "percentage" ? (
                <div className="space-y-2">
                  <label className="text-xs font-medium text-white/90">
                    Porcentaje de inicial (%):
                  </label>
                  <Input
                    id="cashea-percentage-input"
                    ref={casheaInputRef}
                    type="number"
                    value={casheaPercentageInput}
                    onChange={(e) => {
                      const inputValue = e.target.value;
                      setCasheaPercentageInput(inputValue);
                      
                      if (inputValue !== "" && !isNaN(parseFloat(inputValue))) {
                        const percentage = parseFloat(inputValue);
                        if (percentage >= 0 && percentage <= 100) {
                          const normalizedPercentage = normalizePercentage(percentage);
                          const amount = calculateAmountFromPercentage(normalizedPercentage, subtotalUSD);
                          setCasheaInitialAmount(amount);
                        }
                      } else if (inputValue === "") {
                        setCasheaInitialAmount(0);
                      }
                    }}
                    onBlur={(e) => {
                      const inputValue = e.target.value;
                      if (inputValue === "" || isNaN(parseFloat(inputValue))) {
                        setCasheaInitialAmount(0);
                        setCasheaPercentageInput("");
                      } else {
                        const percentage = parseFloat(inputValue);
                        const snapped = snapToNearestFive(percentage);
                        const normalizedPercentage = normalizePercentage(snapped);
                        const amount = calculateAmountFromPercentage(normalizedPercentage, subtotalUSD);
                        setCasheaInitialAmount(amount);
                        setCasheaPercentageInput(normalizedPercentage.toString());
                      }
                    }}
                    className="h-10 text-sm glass-input text-white border-white/20"
                    placeholder="Ejemplo: 30, 40, 50, 60"
                    min="0"
                    max="100"
                    step="1"
                    disabled={subtotalUSD === 0}
                  />
                  {subtotalUSD === 0 ? (
                    <div className="text-xs text-muted-foreground text-center py-2">
                      Agrega productos al carrito para calcular financiamiento
                    </div>
                  ) : (
                    <div className="text-xs text-muted-foreground">
                      Ingrese el porcentaje de inicial del financiamiento (Ley del 5)
                    </div>
                  )}
                </div>
                ) : (
                <div className="space-y-2">
                  <label className="text-xs font-medium text-white/90">
                    Monto inicial (USD):
                  </label>
                  <Input
                    id="cashea-usd-input"
                    type="number"
                    value={casheaUsdInput}
                    onChange={(e) => {
                      const inputValue = e.target.value;
                      setCasheaUsdInput(inputValue);
                      const parsed = parseUsdInitialInput(inputValue, subtotalUSD);
                      if (parsed.ok) {
                        setCasheaInitialAmount(parsed.amount);
                      }
                    }}
                    onBlur={(e) => {
                      const parsed = parseUsdInitialInput(e.target.value, subtotalUSD);
                      if (parsed.ok) {
                        setCasheaInitialAmount(parsed.amount);
                        setCasheaUsdInput(parsed.amount.toFixed(2));
                      } else if (parsed.reason === "empty") {
                        setCasheaInitialAmount(0);
                        setCasheaUsdInput("");
                      }
                    }}
                    className="h-10 text-sm glass-input text-white border-white/20"
                    placeholder="Ejemplo: 20.00"
                    min="0"
                    max={subtotalUSD || undefined}
                    step="0.01"
                    disabled={subtotalUSD === 0}
                  />
                  {subtotalUSD === 0 ? (
                    <div className="text-xs text-muted-foreground text-center py-2">
                      Agrega productos al carrito para calcular financiamiento
                    </div>
                  ) : (
                    <div className="text-xs text-muted-foreground">
                      Monto exacto en USD (sin redondeo a múltiplos de 5). Equivale a{" "}
                      {derivePercentageFromAmount(casheaInitialAmount, subtotalUSD).toFixed(2)}%
                    </div>
                  )}
                  {casheaUsdInput.trim() !== "" &&
                    !parseUsdInitialInput(casheaUsdInput, subtotalUSD).ok && (
                      <div className="text-xs text-destructive">
                        Monto inválido: use un número ≥ 0 y ≤ ${subtotalUSD.toFixed(2)}
                      </div>
                    )}
                </div>
                )}
                
                {/* Dashboard Financiero Dual (USD + BS) - Cashea */}
                {subtotalUSD > 0 && (
                  <Card className="p-3 glass-green-dark border border-purple-500/30">
                    <div className="space-y-3">
                      <div className="text-xs font-semibold text-purple-300 mb-2">
                        📊 Tablero de Control Financiero
                      </div>
                      
                      {/* Total Venta */}
                      <div className="flex justify-between items-center pb-2 border-b border-white/10">
                        <span className="text-xs font-medium text-white/80">TOTAL VENTA</span>
                        <div className="text-right">
                          <div className="font-bold text-sm text-white">
                            ${subtotalUSD.toFixed(2)}
                          </div>
                          <div className="text-[11px] text-white/70">
                            Bs. {Number((subtotalUSD * bcvRate).toFixed(2)).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </div>
                        </div>
                      </div>

                      {/* A Cobrar Hoy (Inicial) */}
                      <div className="flex justify-between items-center">
                        <span className="text-xs font-medium text-emerald-300 flex items-center gap-1">
                          🟢 A COBRAR HOY:
                        </span>
                        <div className="text-right">
                          <div className="font-bold text-sm text-emerald-400">
                            ${casheaInitialAmount.toFixed(2)}
                          </div>
                          <div className="text-[11px] text-emerald-300">
                            Bs. {Number((casheaInitialAmount * finalBcvRate).toFixed(2)).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </div>
                        </div>
                      </div>

                      {/* A Financiar (Deuda) */}
                      <div className="flex justify-between items-center pt-2 border-t border-white/10">
                        <span className="text-xs font-medium text-red-400 flex items-center gap-1">
                          🔴 A FINANCIAR:
                        </span>
                        <div className="text-right">
                          <div className="font-bold text-sm text-red-400">
                            ${(subtotalUSD - casheaInitialAmount).toFixed(2)}
                          </div>
                          <div className="text-[11px] text-red-300">
                            Bs. {Number(((subtotalUSD - casheaInitialAmount) * finalBcvRate).toFixed(2)).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </div>
                        </div>
                      </div>

                      {/* Porcentaje */}
                      <div className="flex justify-between items-center pt-1">
                        <span className="text-xs text-white/70">Porcentaje inicial:</span>
                        <span className="text-xs font-semibold text-purple-300">
                          {subtotalUSD > 0 ? ((casheaInitialAmount / subtotalUSD) * 100).toFixed(1) : '0'}%
                        </span>
                      </div>
                    </div>
                  </Card>
                )}
              </div>
            )}
              </Card>

              <Card className="p-3 glass-card">
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-sm font-semibold">Método de Pago</h3>
                  <Button
                variant={isMixedPayment ? "default" : "outline"}
                size="sm"
                onClick={() => {
                  setIsMixedPayment(!isMixedPayment);
                  if (!isMixedPayment) {
                    setSelectedPaymentMethod("");
                    setMixedPayments([]);
                  } else {
                    setSelectedPaymentMethod("");
                  }
                }}
                className={`text-xs text-white ${isMixedPayment ? "bg-orange-600 hover:bg-orange-700" : "glass-input hover:bg-orange-500/20 border-white/20"}`}
              >
                  {isMixedPayment ? "Pagos Mixtos" : "Pago Único"}
                  </Button>
                </div>
                
                {!isMixedPayment ? (
                  // Pago único
                  <div className="space-y-2">
                    <div className="grid grid-cols-3 gap-2">
                      {paymentMethods.slice(0, 3).map((method) => {
                    const Icon = method.icon;
                    const isFinancingActive = isKreceEnabled || isCasheaEnabled;
                    const currentPaymentMethod = isFinancingActive 
                      ? (isKreceEnabled ? kreceInitialPaymentMethod : casheaInitialPaymentMethod)
                      : selectedPaymentMethod;
                    const isSelected = currentPaymentMethod === method.id;
                    return (
                      <Button 
                        key={method.id} 
                        variant={isSelected ? "default" : "outline"} 
                        className={`justify-center h-10 text-white ${isSelected ? "bg-primary-dark glow-primary" : "glass-input hover:bg-primary/20 border-white/20"}`} 
                        onClick={() => {
                          if (isFinancingActive) {
                            // Si hay financiamiento activo, actualizar el método de pago de la inicial
                            if (isKreceEnabled) {
                              setKreceInitialPaymentMethod(method.id);
                            } else {
                              setCasheaInitialPaymentMethod(method.id);
                            }
                          } else {
                            setSelectedPaymentMethod(method.id);
                          }
                        }}
                      >
                        {method.customIcon ? (
                          <img 
                            src={method.customIcon} 
                            alt={method.name}
                            className={method.customSize || "w-12 h-12 object-contain"}
                          />
                        ) : method.customText ? (
                          <span className="text-xs font-medium">{method.customText}</span>
                        ) : (
                          <Icon className="w-6 h-6" />
                        )}
                      </Button>
                    );
                      })}
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {paymentMethods.slice(3, 6).map((method) => {
                    const Icon = method.icon;
                    const isFinancingActive = isKreceEnabled || isCasheaEnabled;
                    const currentPaymentMethod = isFinancingActive 
                      ? (isKreceEnabled ? kreceInitialPaymentMethod : casheaInitialPaymentMethod)
                      : selectedPaymentMethod;
                    const isSelected = currentPaymentMethod === method.id;
                    return (
                      <Button 
                        key={method.id} 
                        variant={isSelected ? "default" : "outline"} 
                        className={`justify-center h-10 text-white ${isSelected ? "bg-primary-dark glow-primary" : "glass-input hover:bg-primary/20 border-white/20"}`} 
                        onClick={() => {
                          if (isFinancingActive) {
                            // Si hay financiamiento activo, actualizar el método de pago de la inicial
                            if (isKreceEnabled) {
                              setKreceInitialPaymentMethod(method.id);
                            } else {
                              setCasheaInitialPaymentMethod(method.id);
                            }
                          } else {
                            setSelectedPaymentMethod(method.id);
                          }
                        }}
                      >
                        {method.customIcon ? (
                          <img 
                            src={method.customIcon} 
                            alt={method.name}
                            className={method.customSize || "w-12 h-12 object-contain"}
                          />
                        ) : method.customText ? (
                          <span className="text-xs font-medium">{method.customText}</span>
                        ) : (
                          <Icon className="w-6 h-6" />
                        )}
                      </Button>
                    );
                      })}
                    </div>
                  </div>
                ) : (
                  // Pagos mixtos
                  <div className="space-y-3">
                <div className="text-xs text-muted-foreground">
                  Agrega múltiples métodos de pago para dividir el total
                </div>
                
                {/* Métodos disponibles */}
                <div className="space-y-2">
                  <div className="grid grid-cols-3 gap-2">
                    {paymentMethods.slice(0, 3).map((method) => {
                      const Icon = method.icon;
                      const isSelected = mixedPayments.some(p => p.method === method.id);
                      return (
                        <Button 
                          key={method.id} 
                          variant={isSelected ? "default" : "outline"} 
                          size="sm"
                          className={`justify-center h-8 text-xs ${isSelected ? "bg-primary-dark glow-primary" : "hover-glow"}`} 
                          onClick={() => {
                            if (isSelected) {
                              setMixedPayments(prev => prev.filter(p => p.method !== method.id));
                            } else {
                              setMixedPayments(prev => [...prev, { method: method.id, amount: 0 }]);
                            }
                          }}
                        >
                          {method.customIcon ? (
                            <img 
                              src={method.customIcon} 
                              alt={method.name}
                              className="w-5 h-5 object-contain"
                            />
                          ) : method.customText ? (
                            <span className="text-xs font-medium">{method.customText}</span>
                          ) : (
                            <Icon className="w-5 h-5" />
                          )}
                        </Button>
                      );
                    })}
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {paymentMethods.slice(3, 6).map((method) => {
                      const Icon = method.icon;
                      const isSelected = mixedPayments.some(p => p.method === method.id);
                      return (
                        <Button 
                          key={method.id} 
                          variant={isSelected ? "default" : "outline"} 
                          size="sm"
                          className={`justify-center h-8 text-xs ${isSelected ? "bg-primary-dark glow-primary" : "hover-glow"}`} 
                          onClick={() => {
                            if (isSelected) {
                              setMixedPayments(prev => prev.filter(p => p.method !== method.id));
                            } else {
                              setMixedPayments(prev => [...prev, { method: method.id, amount: 0 }]);
                            }
                          }}
                        >
                          {method.customIcon ? (
                            <img 
                              src={method.customIcon} 
                              alt={method.name}
                              className="w-5 h-5 object-contain"
                            />
                          ) : method.customText ? (
                            <span className="text-xs font-medium">{method.customText}</span>
                          ) : (
                            <Icon className="w-5 h-5" />
                          )}
                        </Button>
                      );
                    })}
                  </div>
                </div>
                
                {/* Montos por método */}
                {mixedPayments.length > 0 && (
                  <div className="space-y-3">
                    <div className="text-xs font-medium text-muted-foreground">Montos por método:</div>
                    {mixedPayments.map((payment, index) => {
                      const method = paymentMethods.find(m => m.id === payment.method);
                      const totalPaid = mixedPayments.reduce((sum, p) => sum + p.amount, 0);
                      const remaining = totalUSD - totalPaid;
                      
                      return (
                        <div key={index} className="flex items-center gap-3 p-2 bg-muted/50 rounded-sm shadow-sm shadow-green-500/30">
                          <div className="flex-1">
                            <div className="text-xs font-medium text-white/90 mb-1">{method?.name}</div>
                            <Input
                              type="number"
                              value={payment.amount === 0 ? "" : payment.amount.toString()}
                              className="glass-input text-white"
                              onChange={(e) => {
                                const value = parseFloat(e.target.value) || 0;
                                const financingAmount = (isKreceEnabled || isCasheaEnabled) 
                                  ? (isKreceEnabled ? kreceInitialAmount : casheaInitialAmount)
                                  : totalUSD;
                                const maxAllowed = (isKreceEnabled || isCasheaEnabled) 
                                  ? Math.min(value, financingAmount) 
                                  : Math.min(value, totalUSD);
                                setMixedPayments(prev => prev.map((p, i) => 
                                  i === index ? { ...p, amount: maxAllowed } : p
                                ));
                              }}
                              className="h-8 text-sm"
                              placeholder="0.00"
                              min="0"
                              max={(isKreceEnabled || isCasheaEnabled) 
                                ? (isKreceEnabled ? kreceInitialAmount : casheaInitialAmount)
                                : totalUSD}
                              step="0.01"
                            />
                          </div>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setMixedPayments(prev => prev.filter((_, i) => i !== index))}
                            className="h-8 w-8 p-0 hover:bg-destructive/10 hover:text-destructive"
                          >
                            <X className="w-4 h-4" />
                          </Button>
                        </div>
                      );
                    })}
                    
                    {/* Resumen */}
                    <div className="text-xs space-y-2 glass-muted-dark p-3 rounded-sm shadow-sm shadow-green-500/30">
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Total pagado:</span>
                        <span className="font-semibold text-primary">${mixedPayments.reduce((sum, p) => sum + p.amount, 0).toFixed(2)}</span>
                      </div>
                      {(isKreceEnabled || isCasheaEnabled) ? (
                        <>
                          <div className="flex justify-between">
                            <span className="text-muted-foreground">Meta (Inicial {isKreceEnabled ? 'KRece' : 'Cashea'}):</span>
                            <span className={`font-semibold ${isKreceEnabled ? 'text-blue-600' : 'text-purple-600'}`}>
                              ${(isKreceEnabled ? kreceInitialAmount : casheaInitialAmount).toFixed(2)}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-muted-foreground">Diferencia:</span>
                            <span className={`font-semibold ${Math.abs(mixedPayments.reduce((sum, p) => sum + p.amount, 0) - (isKreceEnabled ? kreceInitialAmount : casheaInitialAmount)) <= 0.01 ? 'text-success' : 'text-destructive'}`}>
                              ${(mixedPayments.reduce((sum, p) => sum + p.amount, 0) - (isKreceEnabled ? kreceInitialAmount : casheaInitialAmount)).toFixed(2)}
                            </span>
                          </div>
                          {Math.abs(mixedPayments.reduce((sum, p) => sum + p.amount, 0) - (isKreceEnabled ? kreceInitialAmount : casheaInitialAmount)) > 0.01 && (
                            <div className="text-destructive text-xs font-medium">
                              ⚠️ El total debe ser igual a la inicial de {isKreceEnabled ? 'KRece' : 'Cashea'}
                            </div>
                          )}
                        </>
                      ) : (
                        <>
                          <div className="flex justify-between">
                            <span className="text-muted-foreground">Restante:</span>
                            <span className={`font-semibold ${(totalUSD - mixedPayments.reduce((sum, p) => sum + p.amount, 0)) >= 0 ? 'text-success' : 'text-destructive'}`}>
                              ${(totalUSD - mixedPayments.reduce((sum, p) => sum + p.amount, 0)).toFixed(2)}
                            </span>
                          </div>
                          {(totalUSD - mixedPayments.reduce((sum, p) => sum + p.amount, 0)) < 0 && (
                            <div className="text-destructive text-xs font-medium">
                              ⚠️ El monto excede el total
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>
                )}
              </Card>

              <Card className="p-3 glass-card">
                {(isKreceEnabled || isCasheaEnabled) ? (
                  // ✅ CASO B: VENTA FINANCIADA - Mostrar Inicial a Pagar
                  <div className="space-y-2">
                    <div className="space-y-1 text-xs">
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Subtotal Venta:</span>
                        <span>${subtotalUSD.toFixed(2)}</span>
                      </div>
                    </div>
                    <div className="border-t pt-2 mt-2">
                      <div className="flex justify-between items-center mb-2">
                        <span className="font-bold text-sm text-green-700">INICIAL A PAGAR:</span>
                        <span className="text-lg font-bold text-green-700">
                          ${(isKreceEnabled ? kreceInitialAmount : casheaInitialAmount).toFixed(2)}
                        </span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="font-semibold text-xs text-muted-foreground">Total Bs (Hoy):</span>
                        <span className="text-sm font-bold text-primary">
                          Bs. {Number(((isKreceEnabled ? kreceInitialAmount : casheaInitialAmount) * finalBcvRate).toFixed(2)).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                      </div>
                    </div>
                    <div className="border-t pt-1 mt-1">
                      <div className="flex justify-between text-xs">
                        <span className="text-muted-foreground">Restante Deuda:</span>
                        <span className="text-muted-foreground">
                          ${(subtotalUSD - (isKreceEnabled ? kreceInitialAmount : casheaInitialAmount)).toFixed(2)}
                        </span>
                      </div>
                    </div>
                  </div>
                ) : (
                  // ✅ CASO A: VENTA NORMAL - Mostrar Total Completo
                  <>
                    <div className="space-y-1 text-xs">
                      <div className="flex justify-between"><span>Subtotal:</span><span>${subtotalUSD.toFixed(2)}</span></div>
                      {/* IVA eliminado - no se muestra */}
                    </div>
                    <div className="pt-1 mt-1">
                      <div className="flex justify-between font-semibold text-sm"><span>Total USD:</span><span className="text-success">${totalUSD.toFixed(2)}</span></div>
                      <div className="flex justify-between font-bold text-md"><span>Total Bs:</span><span className="text-primary">Bs {totalBs.toFixed(2)}</span></div>
                    </div>
                  </>
                )}
              </Card>

              <div className="grid grid-cols-1 gap-3">
                <Button 
                  onClick={() => setCurrentStep(5)} 
              disabled={
                isSaleConfirmedAndCompleted ||
                isProcessingSale ||
                pendingCartLocked ||
                cart.length === 0 || 
                !financingInitialReady ||
                (
                  !isMixedPayment && 
                  (() => {
                    const isFinancingActive = isKreceEnabled || isCasheaEnabled;
                    const currentPaymentMethod = isFinancingActive
                      ? (isKreceEnabled ? kreceInitialPaymentMethod : casheaInitialPaymentMethod)
                      : selectedPaymentMethod;
                    return !currentPaymentMethod;
                  })()
                ) ||
                (isMixedPayment && mixedPayments.length === 0) ||
                (isMixedPayment && mixedPayments.some(p => p.amount <= 0)) ||
                !cartPhoneImeiValidation.ok ||
                (
                  isMixedPayment && 
                  (() => {
                    const mixedTotal = mixedPayments.reduce((sum, p) => sum + p.amount, 0);
                    const isFinancingActive = isKreceEnabled || isCasheaEnabled;
                    const financingInitialAmount = isFinancingActive
                      ? (isKreceEnabled ? kreceInitialAmount : casheaInitialAmount)
                      : 0;

                    if (isFinancingActive) {
                      return financingInitialAmount > 0 && Math.abs(mixedTotal - financingInitialAmount) > 0.01;
                    }

                    return Math.abs(mixedTotal - totalUSD) > 0.01;
                  })()
                )
              } 
              className="w-full bg-primary-dark glow-primary disabled:opacity-50"
              title={
                !cartPhoneImeiValidation.ok
                  ? cartPhoneImeiValidation.message
                  : !financingInitialReady
                    ? "Inicial de financiamiento inválida"
                    : undefined
              }
              size="lg"
            >
              Continuar a Resumen
              <ChevronRight className="w-4 h-4 ml-2" />
                </Button>
              </div>
              
              {/* Footer con navegación */}
              <div className="flex justify-between items-center pt-4 border-t mt-4">
                <Button variant="outline" onClick={() => setCurrentStep(3)}>
                  <ChevronLeft className="w-4 h-4 mr-2" />
                  Anterior
                </Button>
                <p className="text-sm text-muted-foreground">Paso 4 de 5</p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========== STEP 5: Resumen Final (PANEL INLINE) ========== */}
      {currentStep === 5 && (
        <Card className="p-6 glass-card border border-green-500/30 animate-fade-in">
          <div className="max-w-4xl mx-auto">
            <div className="text-center mb-6">
              <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-accent-primary/20 flex items-center justify-center">
                <Check className="w-8 h-8 text-accent-primary" />
              </div>
              <h2 className="text-2xl font-bold mb-2">Resumen de la Venta</h2>
              <p className="text-muted-foreground">
                Verifica todos los datos antes de procesar
              </p>
            </div>
            
            {/* Resumen en Grid */}
            <div className="grid grid-cols-3 gap-4 mb-6">
              <Card className="p-4 border border-green-500/30 glass-green-dark">
                <div className="flex items-center gap-2 mb-2">
                  <Store className="w-4 h-4 text-emerald-300 brightness-150" />
                  <span className="text-sm text-white/90 font-medium">Tienda</span>
                </div>
                <p className="font-bold text-white">{selectedStore?.name}</p>
              </Card>
              
              <Card className="p-4 border border-green-500/30 glass-green-dark">
                <div className="flex items-center gap-2 mb-2">
                  <User className="w-4 h-4 text-emerald-300 brightness-150" />
                  <span className="text-sm text-white/90 font-medium">Cliente</span>
                </div>
                <p className="font-bold text-white">{selectedCustomer?.name}</p>
                {selectedCustomer?.id_number && (
                  <p className="text-xs text-emerald-300 font-medium mt-1 brightness-110">Cédula: {selectedCustomer.id_number}</p>
                )}
              </Card>
              
              <Card className="p-4 border border-emerald-500/40 glass-green-dark shadow-lg shadow-emerald-500/30">
                <div className="flex items-center gap-2 mb-2">
                  <DollarSign className="w-4 h-4 text-emerald-300 brightness-150" />
                  <span className="text-sm text-white font-medium">Tasa BCV</span>
                </div>
                <div className="flex items-center gap-2">
                  <Input
                    type="number"
                    value={bcvRateInput}
                    onChange={(e) => {
                      const value = e.target.value;
                      setBcvRateInput(value);
                      const numValue = parseFloat(value);
                      if (!isNaN(numValue) && numValue > 0) {
                        setFinalBcvRate(numValue);
                      }
                    }}
                    onBlur={() => {
                      const numValue = parseFloat(bcvRateInput);
                      if (isNaN(numValue) || numValue <= 0) {
                        setBcvRateInput(finalBcvRate.toFixed(2));
                      } else {
                        void commitManualBcvRate(numValue);
                      }
                    }}
                    className="w-28 h-9 text-base font-bold !bg-[rgba(17,24,39,0.8)] !border-emerald-500/50 focus:!border-emerald-400 focus:!ring-emerald-400/50 !text-emerald-300 placeholder:!text-emerald-300/50"
                    step="0.01"
                    min="0.01"
                  />
                  <span className="text-xs text-white/70">Bs</span>
                </div>
                <p className="text-[10px] text-white/60 mt-1">Editable antes de procesar</p>
              </Card>
            </div>
            
            {/* Productos */}
            <Card className="p-4 border border-green-500/30 mb-6">
              <h3 className="font-semibold mb-3 flex items-center gap-2">
                <ShoppingCart className="w-4 h-4" />
                Productos ({cart.length})
              </h3>
              <div className="space-y-2 max-h-48 overflow-y-auto">
                {cart.map((item) => (
                  <div key={item.id} className="flex justify-between items-center p-2 glass-muted-dark rounded">
                    <div className="flex-1">
                      <p className="font-medium text-sm text-white">{item.name}</p>
                      <p className="text-xs text-white/70">SKU: {item.sku}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-sm font-semibold text-white">{item.quantity} x ${item.price.toFixed(2)}</p>
                      <p className="text-xs text-emerald-400">${(item.price * item.quantity).toFixed(2)}</p>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
            
            {/* Totales */}
            <Card className="p-4 border border-green-500/40 glass-green-dark mb-6">
              {(isKreceEnabled || isCasheaEnabled) ? (
                // ✅ CASO B: VENTA FINANCIADA - Mostrar Inicial a Pagar
                <div className="space-y-3">
                  <div className="flex justify-between text-sm pb-2 border-b">
                    <span className="text-muted-foreground">Subtotal Venta:</span>
                    <span className="font-semibold">${subtotalUSD.toFixed(2)}</span>
                  </div>
                  <div className="space-y-2">
                    <div className="flex justify-between items-center">
                      <span className="font-bold text-base text-green-700">INICIAL A PAGAR:</span>
                      <div className="text-right">
                        <div className="text-2xl font-bold text-green-700">
                          ${(isKreceEnabled ? kreceInitialAmount : casheaInitialAmount).toFixed(2)}
                        </div>
                        <div className="text-sm font-semibold text-primary mt-1">
                          Bs. {Number(((isKreceEnabled ? kreceInitialAmount : casheaInitialAmount) * finalBcvRate).toFixed(2)).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </div>
                      </div>
                    </div>
                    <div className="pt-2 border-t">
                      <div className="flex justify-between text-xs">
                        <span className="text-muted-foreground">Restante Deuda:</span>
                        <span className="text-muted-foreground">
                          ${(subtotalUSD - (isKreceEnabled ? kreceInitialAmount : casheaInitialAmount)).toFixed(2)}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                // ✅ CASO A: VENTA NORMAL - Mostrar Total Completo
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <div className="flex justify-between text-sm">
                      <span>Subtotal:</span>
                      <span className="font-semibold">${subtotalUSD.toFixed(2)}</span>
                    </div>
                    {/* IVA eliminado - no se muestra */}
                  </div>
                  <div className="border-l pl-4">
                    <div className="flex justify-between items-center mb-2">
                      <span className="font-bold">Total USD:</span>
                      <span className="text-2xl font-bold text-green-600">${totalUSD.toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="font-bold">Total Bs:</span>
                      <span className="text-2xl font-bold text-primary">Bs {totalBs.toFixed(2)}</span>
                    </div>
                  </div>
                </div>
              )}
            </Card>
            
            {/* Método de Pago */}
            <Card className="p-4 border border-green-500/30 mb-6">
              <div className="flex items-center gap-2 mb-2">
                <CreditCard className="w-4 h-4 text-green-600" />
                <span className="font-semibold">Método de Pago</span>
              </div>
              <p className="text-lg font-bold">
                {isMixedPayment 
                  ? `Pagos Mixtos (${mixedPayments.length} métodos)`
                  : (isKreceEnabled || isCasheaEnabled)
                    ? `${isKreceEnabled ? 'Krece' : 'Cashea'} Financiamiento`
                    : paymentMethods.find(m => m.id === selectedPaymentMethod)?.name || 'No seleccionado'
                }
              </p>
              {(isKreceEnabled || isCasheaEnabled) && (
                <div className="mt-3 space-y-2">
                  <div className="flex justify-between items-center text-sm">
                    <span className="text-muted-foreground">Inicial:</span>
                    <div className="text-right">
                      <span className="font-semibold text-green-700">
                        ${(isKreceEnabled ? kreceInitialAmount : casheaInitialAmount).toFixed(2)}
                      </span>
                      <span className="text-xs text-muted-foreground ml-2">
                        (Bs. {Number(((isKreceEnabled ? kreceInitialAmount : casheaInitialAmount) * finalBcvRate).toFixed(2)).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})
                      </span>
                    </div>
                  </div>
                  <div className="flex justify-between items-center text-sm">
                    <span className="text-muted-foreground">A financiar:</span>
                    <div className="text-right">
                      <span className="font-semibold text-red-700">
                        ${(subtotalUSD - (isKreceEnabled ? kreceInitialAmount : casheaInitialAmount)).toFixed(2)}
                      </span>
                      <span className="text-xs text-muted-foreground ml-2">
                        (Bs. {Number(((subtotalUSD - (isKreceEnabled ? kreceInitialAmount : casheaInitialAmount)) * finalBcvRate).toFixed(2)).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </Card>
            
            {/* Botones de navegación */}
            <div className="flex justify-between">
              <Button
                variant="outline"
                onClick={() => setCurrentStep(3)}
              >
                <ChevronLeft className="w-4 h-4 mr-2" />
                Volver a Productos
              </Button>
              <Button
                onClick={() => setShowPreValidationModal(true)}
                disabled={
                  cart.length === 0 ||
                  isProcessingSale ||
                  isSaleConfirmedAndCompleted ||
                  pendingCartLocked ||
                  !hasValidStore ||
                  !cartPhoneImeiValidation.ok
                }
                className="glow-primary px-8"
                title={
                  !hasValidStore
                    ? "Debes seleccionar una sucursal específica para realizar ventas"
                    : !cartPhoneImeiValidation.ok
                      ? cartPhoneImeiValidation.message
                      : undefined
                }
              >
                {isSaleConfirmedAndCompleted ? (
                  <>
                    <Check className="w-5 h-5 mr-2" />
                    ✅ Venta Completada
                  </>
                ) : (
                  <>
                    <Check className="w-5 h-5 mr-2" />
                    Procesar Venta
                  </>
                )}
              </Button>
            </div>
          </div>
        </Card>
      )}
        </>
      )}
      
      </div>{/* Cierre del div CONTENIDO PRINCIPAL (Scrollable) */}

      {/* Pre-Validation Modal */}
      <Dialog open={showPreValidationModal} onOpenChange={setShowPreValidationModal}>
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto glass-card">
          <DialogHeader>
            <DialogTitle className="text-2xl font-bold">Revisar Venta Antes de Procesar</DialogTitle>
            <DialogDescription>
              Verifica todos los datos antes de confirmar la venta
            </DialogDescription>
          </DialogHeader>
          
          <div className="space-y-4 py-4">
            {/* Fila 1: Cliente, Tienda y Tasa BCV (horizontal) */}
            <div className="grid grid-cols-3 gap-3">
              <Card className="p-3 border border-green-500/30 glass-green-dark">
                <div className="flex items-center gap-2 mb-1">
                  <User className="w-4 h-4 text-emerald-300 brightness-150" />
                  <span className="text-xs text-white/90 font-medium">Cliente</span>
                </div>
                <p className="font-semibold text-sm truncate text-white">{selectedCustomer?.name || 'Cliente General'}</p>
                {selectedCustomer?.id_number && (
                  <p className="text-xs text-emerald-300 font-medium brightness-110">Cédula: {selectedCustomer.id_number}</p>
                )}
              </Card>

              <Card className="p-3 border border-green-500/30 glass-green-dark">
                <div className="flex items-center gap-2 mb-1">
                  <Store className="w-4 h-4 text-emerald-300 brightness-150" />
                  <span className="text-xs text-white/90 font-medium">Tienda</span>
                </div>
                <p className="font-semibold text-sm truncate text-white">{selectedStore?.name || 'No asignada'}</p>
              </Card>

              <Card className="p-3 border border-emerald-500/40 glass-green-dark shadow-lg shadow-emerald-500/30">
                <div className="flex items-center gap-2 mb-1">
                  <DollarSign className="w-4 h-4 text-emerald-300 brightness-150" />
                  <span className="text-xs text-white font-medium">Tasa BCV</span>
                </div>
                <div className="flex items-center gap-2">
                  <Input
                    type="number"
                    value={bcvRateInput}
                    onChange={(e) => {
                      const value = e.target.value;
                      setBcvRateInput(value);
                      const numValue = parseFloat(value);
                      if (!isNaN(numValue) && numValue > 0) {
                        setFinalBcvRate(numValue);
                      }
                    }}
                    onBlur={() => {
                      const numValue = parseFloat(bcvRateInput);
                      if (isNaN(numValue) || numValue <= 0) {
                        setBcvRateInput(finalBcvRate.toFixed(2));
                      } else {
                        void commitManualBcvRate(numValue);
                      }
                    }}
                    className="w-28 h-9 text-base font-bold !bg-[rgba(17,24,39,0.8)] !border-emerald-500/50 focus:!border-emerald-400 focus:!ring-emerald-400/50 !text-emerald-300 placeholder:!text-emerald-300/50"
                    step="0.01"
                    min="0.01"
                  />
                  <span className="text-xs text-white/70">Bs</span>
                </div>
                <p className="text-[10px] text-white/60 mt-1">Editable antes de procesar</p>
              </Card>
            </div>

            {/* Fila 2: Productos y Totales (2 columnas) */}
            <div className="grid grid-cols-5 gap-3">
              {/* Productos - 3 columnas */}
              <Card className="col-span-3 p-4 border border-green-500/30">
                <h3 className="font-semibold mb-3 flex items-center gap-2 text-sm">
                  <ShoppingCart className="w-4 h-4" />
                  Productos ({cart.length})
                </h3>
                <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                  {cart.map((item) => (
                    <div key={item.id} className="flex justify-between items-center p-2 glass-muted-dark rounded-sm">
                      <div className="flex-1 min-w-0">
                        <p className="font-medium text-sm truncate text-white">{item.name}</p>
                        <p className="text-xs text-white/70">SKU: {item.sku}</p>
                        {item.imeis && item.imeis.length > 0 && (
                          <p className="text-xs text-white/70 truncate">
                            IMEIs: {item.imeis.join(', ')}
                          </p>
                        )}
                      </div>
                      <div className="text-right ml-3 flex-shrink-0">
                        <p className="text-sm font-semibold text-white">{item.quantity} x ${item.price.toFixed(2)}</p>
                        <p className="text-xs text-emerald-400 font-medium">${(item.price * item.quantity).toFixed(2)}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </Card>

              {/* Totales y Pago - 2 columnas */}
              <div className="col-span-2 space-y-3">
                {/* Totales */}
                <Card className="p-4 border border-green-500/40 glass-green-dark">
                  {(isKreceEnabled || isCasheaEnabled) ? (
                    // ✅ CASO B: VENTA FINANCIADA - Mostrar Inicial a Pagar
                    <div className="space-y-2">
                      <div className="flex justify-between text-sm pb-2 border-b border-green-500/30">
                        <span className="text-white/80">Subtotal Venta:</span>
                        <span className="font-semibold text-white">${subtotalUSD.toFixed(2)}</span>
                      </div>
                      <div className="space-y-2 pt-2">
                        <div className="flex justify-between items-center">
                          <span className="font-bold text-sm text-emerald-300">Monto a cobrar hoy:</span>
                          <div className="text-right">
                            <div className="text-lg font-bold text-emerald-400">
                              ${(isKreceEnabled ? kreceInitialAmount : casheaInitialAmount).toFixed(2)}
                            </div>
                            <div className="text-xs font-semibold text-emerald-300">
                              (Bs. {Number(((isKreceEnabled ? kreceInitialAmount : casheaInitialAmount) * bcvRate).toFixed(2)).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})
                            </div>
                          </div>
                        </div>
                        <div className="pt-1 border-t border-white/10">
                          <div className="flex justify-between text-xs">
                            <span className="text-white/70">Restante Deuda:</span>
                            <span className="text-white/70">
                              ${(subtotalUSD - (isKreceEnabled ? kreceInitialAmount : casheaInitialAmount)).toFixed(2)}
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : (
                    // ✅ CASO A: VENTA NORMAL - Mostrar Total Completo
                    <div className="space-y-2">
                      <div className="flex justify-between text-sm">
                        <span className="text-white/80">Subtotal:</span>
                        <span className="font-semibold text-white">${subtotalUSD.toFixed(2)}</span>
                      </div>
                      {/* IVA eliminado - no se muestra */}
                      <div className="border-t border-white/10 pt-2 mt-2 space-y-1">
                        <div className="flex justify-between font-bold">
                          <span className="text-white">Total USD:</span>
                          <span className="text-emerald-400 text-lg">${totalUSD.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between font-bold">
                          <span className="text-white">Total Bs:</span>
                          <span className="text-emerald-400 text-lg">Bs {totalBs.toFixed(2)}</span>
                        </div>
                      </div>
                    </div>
                  )}
                </Card>

                {/* Método de Pago */}
                <Card className="p-3 border border-green-500/30">
                  <div className="flex items-center gap-2 mb-2">
                    <CreditCard className="w-4 h-4 text-green-600" />
                    <span className="text-xs text-white/70">Método de Pago</span>
                  </div>
                  <p className="text-sm font-semibold text-white">
                    {isMixedPayment 
                      ? `Pagos Mixtos (${mixedPayments.length})`
                      : (isKreceEnabled || isCasheaEnabled)
                        ? `${isKreceEnabled ? 'Krece' : 'Cashea'}`
                        : paymentMethods.find(m => m.id === selectedPaymentMethod)?.name || 'No seleccionado'
                    }
                  </p>
                  {(isKreceEnabled || isCasheaEnabled) && (
                    <div className="mt-2 space-y-1.5">
                      <div className="flex justify-between items-center text-xs">
                        <span className="text-white/70">Inicial:</span>
                        <div className="text-right">
                          <span className="font-semibold text-emerald-400">
                            ${(isKreceEnabled ? kreceInitialAmount : casheaInitialAmount).toFixed(2)}
                          </span>
                          <span className="text-[11px] text-white/60 ml-1">
                            (Bs. {Number(((isKreceEnabled ? kreceInitialAmount : casheaInitialAmount) * bcvRate).toFixed(2)).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})
                          </span>
                        </div>
                      </div>
                      <div className="flex justify-between items-center text-xs">
                        <span className="text-white/70">Financiar:</span>
                        <div className="text-right">
                          <span className="font-semibold text-red-400">
                            ${((isKreceEnabled ? (subtotalUSD - kreceInitialAmount) : (subtotalUSD - casheaInitialAmount))).toFixed(2)}
                          </span>
                          <span className="text-[11px] text-white/60 ml-1">
                            (Bs. {Number(((isKreceEnabled ? (subtotalUSD - kreceInitialAmount) : (subtotalUSD - casheaInitialAmount)) * finalBcvRate).toFixed(2)).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})
                          </span>
                        </div>
                      </div>
                    </div>
                  )}
                </Card>
              </div>
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              onClick={() => setShowPreValidationModal(false)}
            >
              Cancelar
            </Button>
            <Button
              onClick={async () => {
                setShowPreValidationModal(false);
                setCurrentStep(4); // Avanzar al paso 4 (Revisión/Procesamiento)
                await processSale();
              }}
              className="bg-primary-dark glow-primary"
              disabled={isProcessingSale || pendingCartLocked || !hasValidStore || !cartPhoneImeiValidation.ok}
              title={
                !hasValidStore
                  ? "Debes seleccionar una sucursal específica para realizar ventas"
                  : !cartPhoneImeiValidation.ok
                    ? cartPhoneImeiValidation.message
                    : undefined
              }
            >
              {isProcessingSale ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Procesando...
                </>
              ) : (
                <>
                  <Check className="w-4 h-4 mr-2" />
                  Confirmar y Procesar Venta
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ✅ NUEVO: Overlay de Procesamiento de Venta */}
      {isProcessingSale && (
        <Dialog open={isProcessingSale} onOpenChange={() => {}}>
          <DialogContent className="max-w-md glass-card" closeButton={false}>
            <DialogHeader>
              <DialogTitle className="text-center text-2xl font-bold flex items-center justify-center gap-3">
                <Loader2 className="w-8 h-8 animate-spin text-primary" />
                Procesando Venta...
              </DialogTitle>
              <DialogDescription className="text-center pt-4">
                <p className="text-lg font-semibold text-foreground mb-2">
                  Por favor, espere mientras se procesa la venta.
                </p>
                <p className="text-sm text-muted-foreground">
                  ⚠️ <strong>No cierre la ventana</strong> durante este proceso.
                </p>
                <p className="text-xs text-muted-foreground mt-2">
                  Esto puede tardar unos segundos...
                </p>
              </DialogDescription>
            </DialogHeader>
            <div className="flex justify-center py-4">
              <div className="w-full max-w-xs">
                <div className="h-2 bg-muted rounded-full overflow-hidden">
                  <div className="h-full bg-primary animate-pulse" style={{ width: '60%' }}></div>
                </div>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}

      {/* Sale Completion Modal */}
      <SaleCompletionModal
        isOpen={showSaleModal}
        onClose={() => {
          setShowSaleModal(false);
          // Limpiar completedSaleData para evitar bucle de reapertura
          setCompletedSaleData(null);
        }}
        saleData={completedSaleData}
        onPrintInvoice={handlePrintCompletedSaleInvoice}
        receiptCopySaveFailed={receiptCopySaveFailed}
        onRetryReceiptCopy={() => {
          void retrySaveReceiptCopies();
        }}
        onNewSale={() => {
          // Resetear todo el estado para una nueva venta
          setIsSaleConfirmedAndCompleted(false);
          setShowSaleModal(false);
          setCart([]);
          // Limpiar método de pago y financiamiento
          setSelectedPaymentMethod("");
          setIsKreceEnabled(false);
          setKreceInitialAmount(0);
          setKrecePercentageInput("");
          setKreceUsdInput("");
          setKreceInitialMode("percentage");
          setIsCasheaEnabled(false);
          setCasheaInitialAmount(0);
          setCasheaPercentageInput("");
          setCasheaUsdInput("");
          setCasheaInitialMode("percentage");
          setIsMixedPayment(false);
          setMixedPayments([]);
          setCompletedSaleData(null);
          // Mantener tienda y cliente, ir directo al paso 3 (Productos)
          setCurrentStep(3);
        }}
        onExitPOS={() => {
          // Limpiar TODO el estado antes de salir (romper el ciclo)
          setIsSaleConfirmedAndCompleted(false);
          setShowSaleModal(false);
          setCart([]);
          setSelectedCustomer(null);
          setSelectedPaymentMethod("");
          setIsKreceEnabled(false);
          setKreceInitialAmount(0);
          setKrecePercentageInput("");
          setKreceUsdInput("");
          setKreceInitialMode("percentage");
          setIsCasheaEnabled(false);
          setCasheaInitialAmount(0);
          setCasheaPercentageInput("");
          setCasheaUsdInput("");
          setCasheaInitialMode("percentage");
          setIsMixedPayment(false);
          setMixedPayments([]);
          setCompletedSaleData(null);
          setCurrentStep(1);
          setHasSelectedStoreInSession(false);
          // La redirección a /dashboard se hace en el componente SaleCompletionModal
        }}
      />

      {/* IMEI Modal */}
      <IMEIModal
        isOpen={showIMEIModal}
        onClose={handleIMEIClose}
        onConfirm={handleIMEIConfirm}
        productName={pendingProduct?.name || ''}
        existingQuantity={pendingProduct ? cart.find(item => item.id === pendingProduct.id)?.quantity || 0 : 0}
      />
    </div>
  );
}
