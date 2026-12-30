import { useState, useEffect, useRef, useCallback } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { 
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { format } from "date-fns";
import { es } from "date-fns/locale";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { 
  Receipt,
  Search,
  Filter,
  Download,
  RefreshCw,
  Eye,
  MoreHorizontal,
  Calendar as CalendarIcon,
  DollarSign,
  TrendingUp,
  Users,
  CreditCard,
  FileDown,
  X,
  ChevronLeft,
  ChevronRight,
  Trash2,
  ChevronDown,
  ChevronUp,
  Package,
  Smartphone,
  Headphones,
  Wrench
} from "lucide-react";
import { useSalesData, SalesFilters, type Sale, type SaleItem } from "@/hooks/useSalesData";
import { formatCurrency } from "@/utils/currency";
import { useToast } from "@/hooks/use-toast";
import { Separator } from "@/components/ui/separator";
import { SaleDetailModal } from "@/components/sales/SaleDetailModal";
import { ConfirmDeleteModal } from "@/components/ui/ConfirmDeleteModal";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useInventoryAuthorization } from "@/contexts/InventoryAuthorizationContext";
import {
  deletedSaleToastCopy,
  executeAuthorizedSaleDelete,
} from "@/utils/authorizedSaleDelete";
import { PRODUCT_CATEGORIES, getCategoryLabel } from "@/constants/categories";
import { generateSalesReportPdf } from "@/lib/reports/salesReport";
import type jsPDF from "jspdf";
import { useStore } from "@/contexts/StoreContext";
import { StoreFilterBar } from "@/components/inventory/StoreFilterBar";
import { invalidateInventoryDerivedCaches } from "@/utils/invalidateInventoryDerivedCaches";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { GenerateReportModal } from "@/components/reports/GenerateReportModal";
import { formatVenezuelaDateTime } from "@/utils/venezuelaTime";
import {
  caracasInclusiveDayEndIso,
  caracasInclusiveDayStartIso,
  caracasTodayCalendarDate,
  SALES_HISTORY_SEARCH_DEBOUNCE_MS,
  shiftCaracasCalendarDate,
  type SalesHistoryFinancing,
  type SalesHistoryPaymentFilter,
} from "@/utils/salesHistorySearch";
import {
  civilDateKeyFromCalendarDate,
} from "@/utils/historialMovimientos";

export default function SalesPage() {
  const { toast } = useToast();
  const { userProfile } = useAuth();
  const { requestInventoryAuthorization } = useInventoryAuthorization();
  const { selectedStoreId, setSelectedStoreId, availableStores } = useStore();
  const {
    data,
    loading,
    error,
    filters,
    page,
    pageSize,
    setFilters,
    setPage,
    setPageSize,
    clearFilters,
    refreshData,
    exportData
  } = useSalesData();

  const [selectedSaleId, setSelectedSaleId] = useState<string | null>(null);
  const [showSaleDetail, setShowSaleDetail] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [saleToDelete, setSaleToDelete] = useState<{
    id: string;
    invoice_number: string;
  } | null>(null);
  const [deletingSale, setDeletingSale] = useState(false);
  const saleToDeleteRef = useRef<{ id: string; invoice_number: string } | null>(null);
  const deleteInFlightRef = useRef(false);
  saleToDeleteRef.current = saleToDelete;
  
  // Estados para filtros rápidos
  const [searchInput, setSearchInput] = useState('');
  const [financingFilter, setFinancingFilter] = useState<string>('all');
  const [paymentMethodFilter, setPaymentMethodFilter] = useState<string>('all');
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<string>('all');
  const [dateRangePreset, setDateRangePreset] = useState<string>('custom');
  const [dateRangeStart, setDateRangeStart] = useState<Date | null>(null);
  const [dateRangeEnd, setDateRangeEnd] = useState<Date | null>(null);
  const [showStartCalendar, setShowStartCalendar] = useState(false);
  const [showEndCalendar, setShowEndCalendar] = useState(false);
  const [expandedSaleId, setExpandedSaleId] = useState<string | null>(null);
  const [expandedSaleItems, setExpandedSaleItems] = useState<Record<string, Array<{
    id: string;
    product_name: string;
    product_sku?: string;
    sku?: string; // ✅ NUEVO: SKU corregido de products
    quantity: number;
    unit_price_usd: number;
    total_price_usd: number;
    category?: string;
  }>>>({});
  const [loadingItems, setLoadingItems] = useState<Record<string, boolean>>({});
  const loadingItemsRef = useRef<Record<string, boolean>>({});
  // ✅ OPTIMIZACIÓN: Cache mejorado con TTL (Time To Live)
  const loadedSaleItemsCache = useRef<Map<string, {
    items: Array<any>;
    timestamp: number;
  }>>(new Map());
  const CACHE_TTL = 5 * 60 * 1000; // 5 minutos
  const [showPdfDialog, setShowPdfDialog] = useState(false);
  const [lockPdfStore, setLockPdfStore] = useState(false);
  const [pdfStoreId, setPdfStoreId] = useState<string>('all');
  const [showPdfPreview, setShowPdfPreview] = useState(false);
  const [pdfPreviewUrl, setPdfPreviewUrl] = useState<string | null>(null);
  const pdfPreviewDocRef = useRef<jsPDF | null>(null);
  const pdfPreviewUrlRef = useRef<string | null>(null);
  const [pdfPreviewMeta, setPdfPreviewMeta] = useState<{
    count: number;
    storeName?: string;
    dateFrom?: string;
    dateTo?: string;
  } | null>(null);
  
  // Estado para totales por categoría (unidades, USD, BS)
  const [categoryTotals, setCategoryTotals] = useState({
    phones: { units: 0, usd: 0, bs: 0 },
    accessories: { units: 0, usd: 0, bs: 0 },
    technical_service: { units: 0, usd: 0, bs: 0 },
  });


  const handleExport = async () => {
    try {
      await exportData();
      toast({
        title: "Exportación exitosa",
        description: "Los datos se han exportado correctamente",
        variant: "success",
      });
    } catch (error) {
      toast({
        title: "Error al exportar",
        description: error instanceof Error ? error.message : "Error desconocido",
        variant: "destructive",
      });
    }
  };

  const handleOpenPdfDialog = () => {
    setPdfStoreId(filters.storeId || selectedStoreId || 'all');
    setLockPdfStore(false);
    setShowPdfDialog(true);
  };

  const handleOpenStorePdfDialog = () => {
    const storeId = filters.storeId && filters.storeId !== 'all'
      ? filters.storeId
      : selectedStoreId && selectedStoreId !== 'all'
        ? selectedStoreId
        : undefined;

    if (!storeId) {
      toast({
        title: "Selecciona una sucursal",
        description: "Debes elegir una sucursal antes de generar el reporte por tienda.",
        variant: "destructive",
      });
      return;
    }

    setPdfStoreId(storeId);
    setLockPdfStore(true);
    setShowPdfDialog(true);
  };

  useEffect(() => {
    return () => {
      if (pdfPreviewUrlRef.current) {
        URL.revokeObjectURL(pdfPreviewUrlRef.current);
        pdfPreviewUrlRef.current = null;
      }
    };
  }, []);

  // Sincronizar las tarjetas de categorías con los totales calculados en el servidor
  useEffect(() => {
    if (data?.categoryStats) {
      setCategoryTotals({
        phones: {
          units: data.categoryStats.phones.units,
          usd:   data.categoryStats.phones.amount_usd,
          bs:    data.categoryStats.phones.amount_bs,
        },
        accessories: {
          units: data.categoryStats.accessories.units,
          usd:   data.categoryStats.accessories.amount_usd,
          bs:    data.categoryStats.accessories.amount_bs,
        },
        technical_service: {
          units: data.categoryStats.technical_service.units,
          usd:   data.categoryStats.technical_service.amount_usd,
          bs:    data.categoryStats.technical_service.amount_bs,
        },
      });
    } else {
      setCategoryTotals({
        phones: { units: 0, usd: 0, bs: 0 },
        accessories: { units: 0, usd: 0, bs: 0 },
        technical_service: { units: 0, usd: 0, bs: 0 },
      });
    }
  }, [data?.categoryStats]);

  const closePdfPreview = () => {
    if (pdfPreviewUrlRef.current) {
      URL.revokeObjectURL(pdfPreviewUrlRef.current);
      pdfPreviewUrlRef.current = null;
    }
    pdfPreviewDocRef.current = null;
    setPdfPreviewUrl(null);
    setPdfPreviewMeta(null);
    setShowPdfPreview(false);
  };

  const handlePreviewDownload = () => {
    if (!pdfPreviewDocRef.current) {
      toast({
        title: "PDF no disponible",
        description: "Genera nuevamente el reporte para descargarlo.",
      });
      return;
    }
    pdfPreviewDocRef.current.save("reporte-ventas.pdf");
  };

  const handlePreviewPrint = () => {
    if (!pdfPreviewDocRef.current) {
      toast({
        title: "PDF no disponible",
        description: "Genera nuevamente el reporte para imprimirlo.",
      });
      return;
    }
    const printBlob = pdfPreviewDocRef.current.output('blob') as Blob;
    const printUrl = URL.createObjectURL(printBlob);
    const printWindow = window.open(printUrl, '_blank', 'noopener,noreferrer');
    if (!printWindow) {
      toast({
        title: "Ventana bloqueada",
        description: "Permite ventanas emergentes para imprimir el PDF.",
      });
      setTimeout(() => URL.revokeObjectURL(printUrl), 2000);
      return;
    }

    const revokeUrl = () => URL.revokeObjectURL(printUrl);

    printWindow.addEventListener('load', () => {
      try {
        printWindow.focus();
        printWindow.print();
      } finally {
        setTimeout(revokeUrl, 2000);
      }
    });
  };

  const handleGenerateReport = async (reportFilters: {
    storeId: string;
    dateFrom: string;
    dateTo: string;
    categoryId?: string;
  }) => {
    try {
      if (!userProfile?.company_id) {
        toast({
          title: "Error",
          description: "No se pudo obtener la información de la empresa.",
          variant: "destructive",
        });
        return;
      }

      console.log('📊 Generando reporte con filtros:', reportFilters);

      // PASO 1: Obtener IDs de productos por categoría (si se aplica filtro de categoría)
      let categoryProductIds: string[] | null = null;
      if (reportFilters.categoryId && reportFilters.categoryId !== 'all') {
        // 🛡️ RLS: No necesitamos filtrar por company_id - RLS lo hace automáticamente
        const { data: productsData, error: productsError } = await supabase
          .from('products')
          .select('id')
          // ✅ REMOVED: .eq('company_id', userProfile.company_id) - RLS handles this automatically
          .eq('category', reportFilters.categoryId);

        if (productsError) {
          console.error('❌ Error obteniendo productos de categoría:', productsError);
          toast({
            title: "Error",
            description: "No se pudo obtener los productos de la categoría seleccionada.",
            variant: "destructive",
          });
          return;
        }

        if (!productsData || productsData.length === 0) {
          toast({
            title: "Sin datos",
            description: "No hay productos en la categoría seleccionada.",
            variant: "destructive",
          });
          return;
        }

        categoryProductIds = productsData.map((p: any) => p.id);
        console.log('✅ Productos de categoría encontrados:', categoryProductIds.length);
      }

      // PASO 2: Obtener sale_ids filtrados por categoría (si aplica)
      let filteredSaleIds: string[] | null = null;
      if (categoryProductIds && categoryProductIds.length > 0) {
        console.log('🔍 Filtrando por categoría con', categoryProductIds.length, 'productos');
        
        let saleItemsQuery = supabase
          .from('sale_items')
          .select('sale_id, sales!inner(id, company_id, store_id, created_at)')
          .eq('sales.company_id', userProfile.company_id)
          .in('product_id', categoryProductIds);

        // Aplicar filtros de tienda y fecha en la consulta de sale_items
        if (reportFilters.storeId !== 'all') {
          console.log('🏪 Aplicando filtro de tienda en sale_items:', reportFilters.storeId);
          saleItemsQuery = saleItemsQuery.eq('sales.store_id', reportFilters.storeId);
        }

        if (reportFilters.dateFrom) {
          const fromDate = new Date(`${reportFilters.dateFrom}T00:00:00`).toISOString();
          console.log('📅 Aplicando filtro de fecha desde:', fromDate);
          saleItemsQuery = saleItemsQuery.gte('sales.created_at', fromDate);
        }

        if (reportFilters.dateTo) {
          const toDate = new Date(`${reportFilters.dateTo}T23:59:59`).toISOString();
          console.log('📅 Aplicando filtro de fecha hasta:', toDate);
          saleItemsQuery = saleItemsQuery.lte('sales.created_at', toDate);
        }

        const { data: saleItemsData, error: saleItemsError } = await saleItemsQuery;

        if (saleItemsError) {
          console.error('❌ Error obteniendo sale_items filtrados:', saleItemsError);
          console.error('❌ Detalles del error sale_items:', JSON.stringify(saleItemsError, null, 2));
          toast({
            title: "Error",
            description: `No se pudo obtener las ventas filtradas por categoría: ${saleItemsError.message || 'Error desconocido'}`,
            variant: "destructive",
          });
          return;
        }

        if (!saleItemsData || saleItemsData.length === 0) {
          console.log('⚠️ No hay sale_items que coincidan con los filtros');
          toast({
            title: "Sin datos",
            description: "No hay ventas que coincidan con los filtros seleccionados.",
            variant: "destructive",
          });
          return;
        }

        filteredSaleIds = [...new Set(saleItemsData.map((item: any) => item.sale_id))];
        console.log('✅ Ventas filtradas por categoría:', filteredSaleIds.length, 'ventas únicas');
      }

      // PASO 3: Consultar ventas directamente desde Supabase con TODOS los filtros aplicados
      let salesQuery = supabase
        .from('sales')
        .select(`
          id,
          invoice_number,
          customer_id,
          customer_name,
          store_id,
          cashier_id,
          subtotal_usd,
          tax_amount_usd,
          total_usd,
          total_bs,
          bcv_rate_used,
          payment_method,
          is_mixed_payment,
          krece_enabled,
          krece_initial_percentage,
          notes,
          created_at,
          updated_at
        `)
        // ✅ REMOVED: .eq('company_id', userProfile.company_id) - RLS handles this automatically
        .order('created_at', { ascending: false });

      // Aplicar filtro de sale_ids si se filtró por categoría
      if (filteredSaleIds && filteredSaleIds.length > 0) {
        salesQuery = salesQuery.in('id', filteredSaleIds);
      } else if (reportFilters.categoryId && reportFilters.categoryId !== 'all' && categoryProductIds && categoryProductIds.length === 0) {
        // Si se filtró por categoría pero no hay productos en esa categoría, no hay ventas
        toast({
          title: "Sin datos",
          description: "No hay productos en la categoría seleccionada.",
          variant: "destructive",
        });
        return;
      }

      // Aplicar filtros de fecha (solo si NO se filtró por categoría, porque ya se aplicaron en sale_items)
      if (reportFilters.dateFrom && !filteredSaleIds) {
        const fromDate = new Date(`${reportFilters.dateFrom}T00:00:00`).toISOString();
        salesQuery = salesQuery.gte('created_at', fromDate);
      }

      if (reportFilters.dateTo && !filteredSaleIds) {
        const toDate = new Date(`${reportFilters.dateTo}T23:59:59`).toISOString();
        salesQuery = salesQuery.lte('created_at', toDate);
      }

      // Aplicar filtro de sucursal (solo si NO se filtró por categoría, porque ya se aplicó en sale_items)
      if (reportFilters.storeId !== 'all' && !filteredSaleIds) {
        salesQuery = salesQuery.eq('store_id', reportFilters.storeId);
      }

      console.log('📊 Ejecutando consulta de ventas con filtros:', {
        hasCategoryFilter: !!filteredSaleIds,
        filteredSaleIdsCount: filteredSaleIds?.length || 0,
        dateFrom: reportFilters.dateFrom,
        dateTo: reportFilters.dateTo,
        storeId: reportFilters.storeId,
      });

      const { data: salesData, error: salesError } = await salesQuery;

      if (salesError) {
        console.error('❌ Error obteniendo ventas:', salesError);
        console.error('❌ Detalles del error:', JSON.stringify(salesError, null, 2));
        toast({
          title: "Error",
          description: `No se pudo obtener las ventas para el reporte: ${salesError.message || 'Error desconocido'}`,
          variant: "destructive",
        });
        return;
      }

      if (salesError) {
        console.error('❌ Error obteniendo ventas:', salesError);
        toast({
          title: "Error",
          description: "No se pudo obtener las ventas para el reporte.",
          variant: "destructive",
        });
        return;
      }

      if (!salesData || salesData.length === 0) {
        toast({
          title: "Sin datos",
          description: "No hay ventas que coincidan con los filtros seleccionados.",
          variant: "destructive",
        });
        return;
      }

      console.log('✅ Ventas obtenidas para reporte:', salesData.length);

      // PASO 4: Obtener datos relacionados (cajeros, clientes, tiendas) de forma eficiente
      const cashierIds = [...new Set(salesData.map((sale: any) => sale.cashier_id).filter(id => id))];
      const customerIds = [...new Set(salesData.map((sale: any) => sale.customer_id).filter(id => id))];
      const storeIds = [...new Set(salesData.map((sale: any) => sale.store_id).filter(id => id))];

      // Obtener datos de cajeros (users)
      const usersMap = new Map<string, { id: string; name: string; email: string }>();
      if (cashierIds.length > 0) {
        // 🛡️ RLS: No necesitamos filtrar por company_id - RLS lo hace automáticamente
        const { data: usersData } = await supabase
          .from('users')
          .select('id, name, email')
          // ✅ REMOVED: .eq('company_id', userProfile.company_id) - RLS handles this automatically
          .in('id', cashierIds);

        if (usersData) {
          usersData.forEach((user: any) => {
            usersMap.set(user.id, user);
          });
        }
      }

      // Obtener datos de clientes
      const customersMap = new Map<string, { id: string; name: string }>();
      if (customerIds.length > 0) {
        const { data: customersData } = await supabase
          .from('customers')
          .select('id, name')
          .in('id', customerIds);

        if (customersData) {
          customersData.forEach((customer: any) => {
            customersMap.set(customer.id, customer);
          });
        }
      }

      // Obtener datos de tiendas
      const storesMap = new Map<string, { id: string; name: string }>();
      if (storeIds.length > 0) {
        // 🛡️ RLS: No necesitamos filtrar por company_id - RLS lo hace automáticamente
        const { data: storesData } = await supabase
          .from('stores')
          .select('id, name')
          // ✅ REMOVED: .eq('company_id', userProfile.company_id) - RLS handles this automatically
          .in('id', storeIds);

        if (storesData) {
          storesData.forEach((store: any) => {
            storesMap.set(store.id, store);
          });
        }
      }

      // ✅ OPTIMIZACIÓN: Batch Loading - Cargar items de TODAS las ventas en una sola consulta
      // En lugar de N consultas (una por venta), hacemos 1 o pocas consultas batch
      const saleIds = salesData.map((sale: any) => sale.id);
      console.log(`📦 [BATCH] Cargando items de ${saleIds.length} ventas...`);

      // ✅ BATCH LOADING: Obtener todos los items de todas las ventas de una vez
      // Supabase limita .in() a 1000 valores, así que dividimos en chunks si es necesario
      let allItemsData: any[] = [];
      let allImeiMap = new Map<string, string | null>();

      // Dividir saleIds en chunks de 1000 (límite de Supabase)
      const saleIdChunks: string[][] = [];
      for (let i = 0; i < saleIds.length; i += 1000) {
        saleIdChunks.push(saleIds.slice(i, i + 1000));
      }

      console.log(`📦 [BATCH] Dividido en ${saleIdChunks.length} chunk(s) de máximo 1000 ventas cada uno`);

      // Ejecutar todas las consultas batch en paralelo (con IMEI)
      const batchResultsWithImei = await Promise.all(
        saleIdChunks.map(async (chunk) => {
          let query = supabase
            .from('sale_items')
            .select(`
              id,
              sale_id,
              product_id,
              product_name,
              product_sku,
              qty,
              price_usd,
              subtotal_usd,
              imei,
              products(category)
            `)
            .in('sale_id', chunk);

          // Si hay filtro de categoría, filtrar items por categoría también
          if (categoryProductIds && categoryProductIds.length > 0) {
            query = query.in('product_id', categoryProductIds);
          }

          return await query;
        })
      );

      // Verificar si alguna consulta falló
      const batchErrorWithImei = batchResultsWithImei.find(result => result.error)?.error;
      const allItemsWithImei = batchResultsWithImei
        .filter(result => result.data)
        .flatMap(result => result.data || []);

      if (batchErrorWithImei) {
        // Si falla, intentar sin IMEI
        console.warn('⚠️ Error obteniendo items con IMEI en batch, intentando sin IMEI:', batchErrorWithImei);
        
        // Intentar sin IMEI (también en chunks)
        const batchResultsWithoutImei = await Promise.all(
          saleIdChunks.map(async (chunk) => {
            let query = supabase
              .from('sale_items')
              .select(`
                id,
                sale_id,
                product_id,
                product_name,
                product_sku,
                qty,
                price_usd,
                subtotal_usd,
                products(category)
              `)
              .in('sale_id', chunk);

            if (categoryProductIds && categoryProductIds.length > 0) {
              query = query.in('product_id', categoryProductIds);
            }

            return await query;
          })
        );

        const batchErrorWithoutImei = batchResultsWithoutImei.find(result => result.error)?.error;
        const allItemsWithoutImei = batchResultsWithoutImei
          .filter(result => result.data)
          .flatMap(result => result.data || []);

        if (batchErrorWithoutImei) {
          console.error('❌ Error en batch loading de items:', batchErrorWithoutImei);
          toast({
            title: "Error",
            description: "No se pudieron cargar los items de las ventas para el reporte.",
            variant: "destructive",
          });
          return;
        }

        allItemsData = allItemsWithoutImei || [];

        // Intentar obtener IMEIs por separado en batch
        const allItemIds = allItemsData.map((item: any) => item.id);
        if (allItemIds.length > 0) {
          try {
            // Dividir en chunks de 1000 (límite de Supabase .in())
            const chunks = [];
            for (let i = 0; i < allItemIds.length; i += 1000) {
              chunks.push(allItemIds.slice(i, i + 1000));
            }

            const imeiPromises = chunks.map(chunk =>
              supabase
                .from('sale_items')
                .select('id, imei')
                .in('id', chunk)
            );

            const imeiResults = await Promise.all(imeiPromises);
            imeiResults.forEach(result => {
              if (result.data) {
                result.data.forEach((item: any) => {
                  allImeiMap.set(item.id, item.imei || null);
                });
              }
            });
          } catch (imeiError) {
            console.warn('⚠️ No se pudo obtener IMEIs en batch:', imeiError);
          }
        }
      } else {
        // ✅ ÉXITO: IMEI incluido en la consulta batch
        allItemsData = allItemsWithImei || [];
        allItemsData.forEach((item: any) => {
          allImeiMap.set(item.id, item.imei || null);
        });
        console.log(`✅ [BATCH] Items obtenidos con IMEI: ${allItemsData.filter((i: any) => i.imei).length} de ${allItemsData.length} items tienen IMEI`);
      }

      // ✅ AGRUPAR ITEMS POR SALE_ID
      const itemsBySaleId = new Map<string, any[]>();
      allItemsData.forEach((item: any) => {
        const saleId = item.sale_id;
        if (!itemsBySaleId.has(saleId)) {
          itemsBySaleId.set(saleId, []);
        }
        itemsBySaleId.get(saleId)!.push(item);
      });

      console.log(`✅ [BATCH] Items agrupados por venta: ${itemsBySaleId.size} ventas con items`);

      // ✅ PROCESAR CADA VENTA CON SUS ITEMS (ya agrupados)
      const salesWithItems = salesData
        .map((sale: any) => {
          const itemsData = itemsBySaleId.get(sale.id) || [];

          if (itemsData.length === 0) {
            return null; // Filtrar ventas sin items
          }

          const items = itemsData.map((item: any) => {
            const product = Array.isArray(item.products) ? item.products[0] : item.products;
            return {
              id: item.id,
              product_id: item.product_id,
              // ✅ NUEVO: Usar campos de la RPC si están disponibles
              sku: item.sku || item.product_sku || 'N/A',
              name: item.name || item.product_name || 'Producto sin nombre',
              qty: item.qty || Number(item.qty) || 0,
              price: item.price || Number(item.price_usd) || 0,
              subtotal: item.subtotal || Number(item.subtotal_usd) || 0,
              // Campos legacy para compatibilidad
              product_name: item.name || item.product_name || 'Producto sin nombre',
              product_sku: item.sku || item.product_sku || 'N/A',
              quantity: item.qty || Number(item.qty) || 0,
              unit_price_usd: item.price || Number(item.price_usd) || 0,
              total_price_usd: item.subtotal || Number(item.subtotal_usd) || 0,
              category: item.category || product?.category || undefined,
              imei: item.imei || allImeiMap.get(item.id) || null, // ✅ IMEI (de consulta directa o mapa)
            };
          });

          // Enriquecer datos de la venta usando los mapas
          const customer = sale.customer_id ? customersMap.get(sale.customer_id) : null;
          const store = sale.store_id ? storesMap.get(sale.store_id) : null;
          const cashier = sale.cashier_id ? usersMap.get(sale.cashier_id) : null;

          return {
            ...sale,
            customer_name: sale.customer_name || customer?.name || 'Sin cliente',
            store_name: store?.name || 'Sin sucursal',
            cashier_name: cashier?.name || cashier?.email || 'Sin cajero',
            items,
          };
        });

      // Filtrar ventas nulas (sin items)
      const finalFilteredSales = salesWithItems.filter((sale): sale is NonNullable<typeof salesWithItems[0]> => sale !== null);

      if (!finalFilteredSales.length) {
        toast({
          title: "Sin datos",
          description: "No hay ventas con productos que coincidan con los filtros seleccionados.",
          variant: "destructive",
        });
        return;
      }

      console.log('✅ Ventas finales para reporte:', finalFilteredSales.length);

      const appliedFilters: SalesFilters = {
        storeId: reportFilters.storeId !== 'all' ? reportFilters.storeId : undefined,
        dateFrom: reportFilters.dateFrom || undefined,
        dateTo: reportFilters.dateTo || undefined,
        category: reportFilters.categoryId || undefined,
      };

      const storeName = availableStores.find(store => store.id === reportFilters.storeId)?.name;
      const companyDisplayName =
        (userProfile as any)?.company?.name ??
        (userProfile as any)?.company_name ??
        "Reporte de Ventas";
      
      const pdf = generateSalesReportPdf({
        sales: finalFilteredSales,
        filters: appliedFilters,
        storeName,
        companyName: companyDisplayName,
      });
      
      if (pdfPreviewUrlRef.current) {
        URL.revokeObjectURL(pdfPreviewUrlRef.current);
      }
      
      const blob = pdf.output('blob') as Blob;
      const blobUrl = URL.createObjectURL(blob);
      pdfPreviewDocRef.current = pdf;
      pdfPreviewUrlRef.current = blobUrl;
      setPdfPreviewUrl(blobUrl);
      setPdfPreviewMeta({
        count: finalFilteredSales.length,
        storeName,
        dateFrom: reportFilters.dateFrom,
        dateTo: reportFilters.dateTo,
      });
      setShowPdfDialog(false);
      setShowPdfPreview(true);
    } catch (error) {
      console.error("Error generating PDF:", error);
      toast({
        title: "Error",
        description: "No se pudo generar el PDF.",
        variant: "destructive",
      });
    }
  };

  // ✅ NUEVO: Función para formatear el método de pago (instrumento real)
  // NOTA: La RPC ya devuelve los valores formateados, pero mantenemos esta función por compatibilidad
  const formatPaymentMethod = (method: string | null | undefined): string => {
    if (!method) return 'N/A';
    
    const methodMap: Record<string, string> = {
      'cash_usd': 'Efectivo USD',
      'cash_bs': 'Efectivo BS',
      'card': 'Punto de Venta',
      'transfer': 'Transferencia',
      'pago_movil': 'Pago Móvil',
      'biopago': 'Biopago',
      'zelle': 'Zelle',
      'binance': 'Binance',
      'krece': 'KRECE',
      'cashea': 'CASHEA',
    };
    
    return methodMap[method.toLowerCase()] || method;
  };

  // ✅ NUEVO: Función para obtener el color del badge según el método de pago (compatible con valores en español de la RPC)
  // 🎨 DISEÑO: Paleta de ALTO CONTRASTE y vibrante, SIN grises ni verdes apagados
  const getMethodBadgeColor = (method: string | null | undefined, isMixed: boolean): string => {
    if (isMixed) return 'bg-fuchsia-100 text-fuchsia-800 border-fuchsia-200'; // Mixto -> Fucsia
    
    if (!method) return 'bg-amber-100 text-amber-800 border-amber-200'; // Fallback -> Amarillo (atención)
    
    const m = method.toLowerCase();
    
    // Biopago -> Rojo (RED) - Diferenciación máxima
    if (m.includes('biopago')) {
      return 'bg-red-100 text-red-800 border-red-200';
    }
    
    // Punto de Venta (POS/Tarjeta) -> Naranja (ORANGE) - Alta visibilidad
    if (m.includes('punto') || m.includes('tarjeta') || m.includes('pos') || m.includes('card')) {
      return 'bg-orange-100 text-orange-800 border-orange-200';
    }
    
    // Zelle -> Morado (PURPLE) - Color de marca
    if (m.includes('zelle')) {
      return 'bg-purple-100 text-purple-800 border-purple-200';
    }
    
    // Transferencia -> Índigo (INDIGO) - Oscuro y distinto al morado de Zelle
    if (m.includes('transferencia') || m.includes('transfer')) {
      return 'bg-indigo-100 text-indigo-800 border-indigo-200';
    }
    
    // Efectivo USD -> Verde Manzana Intenso (LIME-300) - Destaca mucho
    if (m.includes('efectivo') && m.includes('usd')) {
      return 'bg-lime-300 text-lime-900 border-lime-400';
    }
    
    // Efectivo BS -> Terracota (ORANGE tierra) - Color terracota
    if (m.includes('efectivo') && (m.includes('bs') || m.includes('bolívares') || m.includes('bolivares'))) {
      return 'bg-orange-200 text-orange-900 border-orange-300';
    }
    
    // Efectivo Genérico (Fallback) -> Terracota
    if (m.includes('efectivo') || m.includes('cash')) {
      return 'bg-orange-200 text-orange-900 border-orange-300';
    }
    
    // Pago Móvil -> Cian (CYAN) - Tono digital
    if (m.includes('pago móvil') || m.includes('pago movil')) {
      return 'bg-cyan-100 text-cyan-800 border-cyan-200';
    }
    
    // Fallback -> Amarillo (AMBER) - Atención, método no reconocido
    return 'bg-amber-100 text-amber-800 border-amber-200';
  };

  const getPaymentMethodBadge = (method: string, isMixed: boolean) => {
    if (isMixed) {
      return <Badge variant="outline" className="bg-purple-500/20 text-purple-300 border-purple-500/30">Mixto</Badge>;
    }
    
    switch (method) {
      case 'cash_usd':
        return <Badge variant="outline" className="bg-green-50 text-green-600 shadow-sm">Efectivo USD</Badge>;
      case 'cash_bs':
        return <Badge variant="outline" className="bg-blue-500/20 text-blue-300 border-blue-500/30">Efectivo BS</Badge>;
      case 'card':
        return <Badge variant="outline" className="bg-orange-500/20 text-orange-300 border-orange-500/30">Tarjeta</Badge>;
      case 'transfer':
        return <Badge variant="outline" className="bg-cyan-50 text-cyan-700">Transferencia</Badge>;
      case 'binance':
        return <Badge variant="outline" className="bg-yellow-500/20 text-yellow-300 border-yellow-500/30">Binance</Badge>;
      case 'zelle':
        return <Badge variant="outline" className="bg-indigo-500/20 text-indigo-300 border-indigo-500/30">Zelle</Badge>;
      default:
        return <Badge variant="outline">{method}</Badge>;
    }
  };

  const getKreceBadge = (sale: any) => {
    if (sale.krece_enabled) {
      // Determinar tipo de financiamiento desde notes
      const financingType = sale.notes?.includes('financing_type:cashea') ? 'cashea' : 
                           sale.notes?.includes('financing_type:krece') ? 'krece' : 
                           'krece'; // Por defecto KRECE para compatibilidad
      
      const isCashea = financingType === 'cashea';
      
      return (
        <div className="flex space-x-1">
          <Badge variant="outline" className={isCashea ? "bg-purple-500/20 text-purple-300 border-purple-500/30" : "bg-red-500/20 text-red-300 border-red-500/30"}>
            {isCashea ? 'CASHEA' : 'KRECE'}
          </Badge>
          {sale.krece_initial_percentage && (
            <Badge variant="outline" className={isCashea ? "bg-purple-500/30 text-purple-200 border-purple-500/40" : "bg-orange-500/20 text-orange-300 border-orange-500/30"}>
              {sale.krece_initial_percentage}%
            </Badge>
          )}
        </div>
      );
    }
    
    // Si no es financiamiento, mostrar "DE CONTADO" en verde
    return (
      <Badge variant="outline" className="bg-green-50 text-green-600 shadow-sm">
        DE CONTADO
      </Badge>
    );
  };

  const formatDate = (dateString: string) => formatVenezuelaDateTime(dateString);

  const handleViewSale = (saleId: string) => {
    setSelectedSaleId(saleId);
    setShowSaleDetail(true);
  };

  const mapRpcItemsForExpand = (items: SaleItem[]) =>
    items.map((item) => ({
      id: item.id,
      product_name: item.name || item.product_name || 'Producto',
      sku: item.sku || item.product_sku || 'N/A',
      quantity: item.qty ?? item.quantity ?? 0,
      unit_price_usd: item.price ?? item.unit_price_usd ?? 0,
      total_price_usd: item.subtotal ?? item.total_price_usd ?? 0,
      category: item.category,
    }));

  const handleToggleSaleExpand = (sale: Sale) => {
    if (expandedSaleId === sale.id) {
      setExpandedSaleId(null);
      return;
    }
    if (sale.items && sale.items.length > 0) {
      setExpandedSaleItems((prev) => ({
        ...prev,
        [sale.id]: mapRpcItemsForExpand(sale.items!),
      }));
    }
    setExpandedSaleId(sale.id);
  };

  // Función para cargar items de una venta (solo si la RPC no trajo items)
  const fetchSaleItems = useCallback(async (saleId: string) => {
    const saleFromPage = data?.sales.find((s) => s.id === saleId);
    if (saleFromPage?.items && saleFromPage.items.length > 0) {
      const mapped = mapRpcItemsForExpand(saleFromPage.items);
      setExpandedSaleItems((prev) => ({ ...prev, [saleId]: mapped }));
      loadedSaleItemsCache.current.set(saleId, { items: mapped, timestamp: Date.now() });
      return;
    }
    // Verificar si ya está cargando usando ref
    if (loadingItemsRef.current[saleId]) {
      console.log(`ℹ️ Ya se está cargando venta ${saleId}, omitiendo carga duplicada`);
      return;
    }

    // ✅ OPTIMIZACIÓN: Verificar cache primero (con TTL)
    const cached = loadedSaleItemsCache.current.get(saleId);
    if (cached && (Date.now() - cached.timestamp) < CACHE_TTL) {
      console.log(`✅ Items de venta ${saleId} obtenidos de cache`);
      setExpandedSaleItems(prev => ({ ...prev, [saleId]: cached.items }));
      return;
    }
    
    // Si el cache expiró, limpiarlo
    if (cached && (Date.now() - cached.timestamp) >= CACHE_TTL) {
      console.log(`🔄 Cache expirado para venta ${saleId}, recargando...`);
      loadedSaleItemsCache.current.delete(saleId);
    }

    // Marcar como cargando
    loadingItemsRef.current[saleId] = true;
    setLoadingItems(prev => ({ ...prev, [saleId]: true }));

    try {
      console.log('📦 Cargando items de venta:', saleId);

      // ✅ INTENTAR OBTENER IMEI EN LA PRIMERA CONSULTA
      let itemsData: any[] = [];
      let imeiMap = new Map<string, string | null>();
      
      // Primero intentar con IMEI incluido
      const { data: itemsWithImei, error: itemsErrorWithImei } = await supabase
        .from('sale_items')
        .select(`
          id, 
          product_id, 
          product_name, 
          product_sku,
          qty, 
          price_usd, 
          subtotal_usd,
          imei,
          products (
            sku,
            barcode
          )
        `)
        .eq('sale_id', saleId);

      if (itemsErrorWithImei) {
        // Si falla, intentar sin IMEI
        console.warn('⚠️ Error obteniendo items con IMEI, intentando sin IMEI:', itemsErrorWithImei);
        const { data: itemsWithoutImei, error: itemsErrorWithoutImei } = await supabase
          .from('sale_items')
          .select(`
            id, 
            product_id, 
            product_name, 
            product_sku,
            qty, 
            price_usd, 
            subtotal_usd,
            products (
              sku,
              barcode
            )
          `)
          .eq('sale_id', saleId);

        if (itemsErrorWithoutImei) {
          console.error('❌ Error obteniendo items:', itemsErrorWithoutImei);
          throw itemsErrorWithoutImei;
        }
        
        itemsData = itemsWithoutImei || [];
        
        // Intentar obtener IMEIs por separado
        const itemIds = itemsData.map((item: any) => item.id);
        if (itemIds.length > 0) {
          try {
            const { data: imeiData, error: imeiError } = await supabase
              .from('sale_items')
              .select('id, imei')
              .in('id', itemIds);
            
            if (imeiError) {
              console.warn('⚠️ Error obteniendo IMEIs por separado:', imeiError);
            } else if (imeiData) {
              imeiMap = new Map(imeiData.map((item: any) => [item.id, item.imei || null]));
              console.log(`✅ IMEIs obtenidos por separado: ${imeiData.filter((i: any) => i.imei).length} de ${imeiData.length} items`);
            }
          } catch (imeiError) {
            console.warn('⚠️ Excepción al obtener IMEIs:', imeiError);
          }
        }
      } else {
        // ✅ ÉXITO: IMEI incluido en la primera consulta
        itemsData = itemsWithImei || [];
        imeiMap = new Map(itemsData.map((item: any) => [item.id, item.imei || null]));
        console.log(`✅ Items obtenidos con IMEI: ${itemsData.filter((i: any) => i.imei).length} de ${itemsData.length} items tienen IMEI`);
      }

      const itemsError = null; // Ya manejado arriba

      console.log(`📋 Items obtenidos de Supabase para venta ${saleId}:`, itemsData?.length || 0, itemsData);

      // ✅ CORRECCIÓN: Obtener SKU correcto de products (similar a la lógica de la RPC)
      let itemsWithCategory = itemsData.map((item: any) => {
        const product = Array.isArray(item.products) ? item.products[0] : item.products;
        // ✅ Lógica de SKU: usar product_sku si existe, sino sku de products, sino barcode, sino 'N/A'
        const sku = item.product_sku && item.product_sku !== '' && item.product_sku !== 'N/A'
          ? item.product_sku
          : product?.sku || product?.barcode || 'N/A';
        
        return {
          id: item.id,
          name: item.product_name || 'Producto', // ✅ Campo name para compatibilidad con RPC
          product_name: item.product_name || 'Producto',
          product_sku: item.product_sku || '', // Mantener para compatibilidad
          sku: sku, // ✅ SKU corregido (prioridad: product_sku > products.sku > products.barcode > 'N/A')
          quantity: Number(item.qty) || 0,
          qty: Number(item.qty) || 0, // ✅ Campo qty para compatibilidad
          unit_price_usd: Number(item.price_usd) || 0,
          total_price_usd: Number(item.subtotal_usd) || 0,
          product_id: item.product_id,
          category: undefined as string | undefined, // Se llenará después si hay product_id
          imei: item.imei || imeiMap.get(item.id) || null, // ✅ IMEI (de consulta directa o mapa)
        };
      });

      console.log(`📦 Items transformados (antes de categorías) para venta ${saleId}:`, itemsWithCategory.length, itemsWithCategory);

      // Si hay items, obtener las categorías de los productos
      if (itemsWithCategory.length > 0 && userProfile?.company_id) {
        const productIds = itemsWithCategory
          .map(item => item.product_id)
          .filter(id => id) as string[];

        if (productIds.length > 0) {
          // 🛡️ RLS: No necesitamos filtrar por company_id - RLS lo hace automáticamente
          const { data: productsData, error: productsError } = await supabase
            .from('products')
            .select('id, category')
            // ✅ REMOVED: .eq('company_id', userProfile.company_id) - RLS handles this automatically
            .in('id', productIds);

          if (!productsError && productsData) {
            const categoryMap = new Map(
              productsData.map((p: any) => [p.id, p.category])
            );

            itemsWithCategory = itemsWithCategory.map(item => ({
              ...item,
              category: categoryMap.get(item.product_id),
            }));

            console.log(`🏷️ Categorías obtenidas para venta ${saleId}:`, categoryMap);
          }
        }
      }

      console.log(`✅ Items finales cargados para venta ${saleId}:`, itemsWithCategory.length, itemsWithCategory);

      // ✅ OPTIMIZACIÓN: Guardar en cache con timestamp
      loadedSaleItemsCache.current.set(saleId, {
        items: itemsWithCategory,
        timestamp: Date.now()
      });
      
      // Guardar en estado también
      setExpandedSaleItems(prev => ({
        ...prev,
        [saleId]: itemsWithCategory,
      }));

    } catch (error) {
      console.error('❌ Error cargando items de venta:', error);
      toast({
        title: "Error",
        description: "No se pudieron cargar los productos de esta venta",
        variant: "destructive",
      });
    } finally {
      loadingItemsRef.current[saleId] = false;
      setLoadingItems(prev => ({ ...prev, [saleId]: false }));
    }
  }, [userProfile?.company_id, toast, data?.sales]);

  // Cargar items cuando se expande el acordeón
  useEffect(() => {
    if (expandedSaleId) {
      console.log('🔄 useEffect detectó cambio en expandedSaleId:', expandedSaleId);
      fetchSaleItems(expandedSaleId);
    } else {
      console.log('🔄 useEffect: expandedSaleId es null, no se cargarán items');
    }
  }, [expandedSaleId, fetchSaleItems]);

  // ✅ OPTIMIZACIÓN: Limpiar cache expirado periódicamente
  useEffect(() => {
    const interval = setInterval(() => {
      const now = Date.now();
      let cleaned = 0;
      
      loadedSaleItemsCache.current.forEach((value, key) => {
        if (now - value.timestamp > CACHE_TTL) {
          loadedSaleItemsCache.current.delete(key);
          cleaned++;
        }
      });
      
      if (cleaned > 0) {
        console.log(`🧹 Cache limpiado: ${cleaned} entradas expiradas eliminadas`);
      }
    }, 60000); // Revisar cada minuto

    return () => clearInterval(interval);
  }, []);

  const handleDeleteSale = (saleId: string, invoiceNumber: string) => {
    if (!userProfile?.company_id) {
      toast({
        title: "Error",
        description: "No se pudo identificar la empresa",
        variant: "destructive",
      });
      return;
    }

    setSaleToDelete({ id: saleId, invoice_number: invoiceNumber });
    setShowDeleteModal(true);
  };

  const handleConfirmDelete = async () => {
    if (!saleToDelete || !userProfile?.company_id) return;
    if (deleteInFlightRef.current) return;

    const targetSale = saleToDelete;
    setDeletingSale(true);
    setShowDeleteModal(false);

    try {
      // Confirmación ya aceptada: pedir PIN de esa factura y solo entonces borrar.
      // El PIN no se guarda ni se envía al servidor.
      const outcome = await executeAuthorizedSaleDelete({
        saleId: targetSale.id,
        getCurrentSaleId: () => saleToDeleteRef.current?.id ?? null,
        isContextActive: () => true,
        requestAuthorization: requestInventoryAuthorization,
        invokeDelete: (saleId) =>
          supabase.rpc('delete_sale_and_restore_inventory', {
            p_sale_id: saleId,
          }),
        inFlight: deleteInFlightRef,
      });

      if (outcome.status === 'aborted') {
        return;
      }

      if (outcome.status === 'transport_error' || outcome.status === 'rejected') {
        toast({
          title: "Error al eliminar venta",
          description: outcome.message,
          variant: "destructive",
        });
        return;
      }

      const copy = deletedSaleToastCopy(targetSale.invoice_number, outcome.warnings);
      toast({
        title: copy.title,
        description: copy.description,
        variant: copy.variant,
      });

      invalidateInventoryDerivedCaches();
      refreshData();
      setSaleToDelete(null);
    } catch (error) {
      console.error('Error deleting sale:', error);
      toast({
        title: "Error al eliminar venta",
        description: error instanceof Error ? error.message : "Error desconocido",
        variant: "destructive",
      });
    } finally {
      setDeletingSale(false);
      if (saleToDeleteRef.current?.id === targetSale.id) {
        setSaleToDelete(null);
      }
    }
  };

  const handleCancelDelete = () => {
    setShowDeleteModal(false);
    setSaleToDelete(null);
  };

  // Calcular fechas según el rango predefinido seleccionado
  useEffect(() => {
    if (dateRangePreset === 'custom') {
      // Si es custom, usar las fechas seleccionadas manualmente
      return;
    }

    const today = caracasTodayCalendarDate();

    switch (dateRangePreset) {
      case 'today': {
        setDateRangeStart(today);
        setDateRangeEnd(today);
        break;
      }
      case 'yesterday': {
        const yesterday = shiftCaracasCalendarDate(today, -1);
        setDateRangeStart(yesterday);
        setDateRangeEnd(yesterday);
        break;
      }
      case '2days': {
        setDateRangeStart(shiftCaracasCalendarDate(today, -1));
        setDateRangeEnd(today);
        break;
      }
      case '7days': {
        setDateRangeStart(shiftCaracasCalendarDate(today, -6));
        setDateRangeEnd(today);
        break;
      }
      case '15days': {
        setDateRangeStart(shiftCaracasCalendarDate(today, -14));
        setDateRangeEnd(today);
        break;
      }
      case 'month': {
        const todayKey = civilDateKeyFromCalendarDate(today);
        const monthStart = new Date(`${todayKey.slice(0, 8)}01T12:00:00.000-04:00`);
        setDateRangeStart(monthStart);
        setDateRangeEnd(today);
        break;
      }
      default:
        break;
    }
  }, [dateRangePreset]);

  // Aplicar filtros cuando cambien los filtros rápidos
  useEffect(() => {
    const newFilters: Partial<SalesFilters> = {};

    // Sincronizar filtros rápidos con los filtros globales usando StoreContext
    if (selectedStoreId && selectedStoreId !== 'all') {
      newFilters.storeId = selectedStoreId;
    } else {
      // Si se limpia, eliminar el filtro de storeId
      newFilters.storeId = undefined;
    }

    if (selectedCategoryFilter && selectedCategoryFilter !== 'all') {
      newFilters.category = selectedCategoryFilter;
    } else {
      // Si se limpia, eliminar el filtro de category
      newFilters.category = undefined;
    }

    if (dateRangeStart) {
      newFilters.dateFrom = caracasInclusiveDayStartIso(dateRangeStart);
    } else {
      newFilters.dateFrom = undefined;
    }

    if (dateRangeEnd) {
      newFilters.dateTo = caracasInclusiveDayEndIso(dateRangeEnd);
    } else {
      newFilters.dateTo = undefined;
    }

    if (financingFilter && financingFilter !== 'all') {
      newFilters.financing = financingFilter as SalesHistoryFinancing;
    } else {
      newFilters.financing = undefined;
    }

    if (paymentMethodFilter && paymentMethodFilter !== 'all') {
      newFilters.paymentMethod = paymentMethodFilter as SalesHistoryPaymentFilter;
    } else {
      newFilters.paymentMethod = undefined;
    }

    // Actualizar solo estos filtros específicos, manteniendo otros filtros del panel avanzado
    setFilters(newFilters);
  }, [selectedStoreId, selectedCategoryFilter, dateRangeStart, dateRangeEnd, financingFilter, paymentMethodFilter, setFilters]);

  useEffect(() => {
    const handle = window.setTimeout(() => {
      const nextSearch = searchInput.trim() || undefined;
      if ((filters.searchTerm || undefined) === nextSearch) return;
      setFilters({ searchTerm: nextSearch });
    }, SALES_HISTORY_SEARCH_DEBOUNCE_MS);

    return () => window.clearTimeout(handle);
  }, [searchInput, filters.searchTerm, setFilters]);

  // Actualizar lista: Ctrl+R / Cmd+R (sin Shift) / F5 solo.
  // Ctrl+Shift+R y Ctrl+F5 son logout global (CtrlF5SignOutShortcut).
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.shiftKey &&
        (e.key === 'r' || e.key === 'R')
      ) {
        e.preventDefault();
        refreshData();
      } else if (e.key === 'F5' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        refreshData();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [refreshData]);

  if (error) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-center">
          <Receipt className="w-12 h-12 text-destructive mx-auto mb-4" />
          <h3 className="text-lg font-semibold mb-2">Error al cargar ventas</h3>
          <p className="text-white/90 mb-4">{error}</p>
          <Button onClick={refreshData} variant="outline">
            <RefreshCw className="w-4 h-4 mr-2" />
            Reintentar
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header: título y acciones; el filtro de sucursal va dentro del card del historial */}
      <div className="flex flex-col space-y-4 sm:flex-row sm:items-center sm:justify-between sm:space-y-0">
        <div className="space-y-2">
          <h1 className="text-2xl font-bold flex items-center sm:text-3xl">
            <Receipt className="w-6 h-6 mr-2 sm:w-8 sm:h-8 sm:mr-3" />
            Gestión de Ventas
          </h1>
          <Badge
            variant="secondary"
            className="w-fit text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 bg-accent-primary text-white shadow-md shadow-accent-primary/50"
          >
            v-valid
          </Badge>
          <p className="text-sm text-white/90 sm:text-base sm:mt-2">
            Administra y analiza todas las ventas de tu empresa
          </p>
        </div>
        <div className="flex flex-col space-y-2 sm:flex-row sm:space-x-2 sm:space-y-0">
          <Button 
            variant="outline" 
            onClick={refreshData} 
            disabled={loading} 
            className="w-full sm:w-auto border-emerald-500/50 text-emerald-400 hover:bg-emerald-500/20"
            title="Actualizar lista de ventas (Ctrl+R)"
          >
            <RefreshCw className={`w-4 h-4 mr-2 ${loading ? 'animate-spin' : ''}`} />
            Actualizar
          </Button>
          <Button onClick={handleExport} disabled={loading || !data?.sales.length} className="w-full sm:w-auto">
            <Download className="w-4 h-4 mr-2" />
            Exportar
          </Button>
          <Button
            onClick={handleOpenPdfDialog}
            disabled={loading || !data?.sales.length}
            className="w-full sm:w-auto"
          >
            <FileDown className="w-4 h-4 mr-2" />
            Generar Reportes
          </Button>
          {(filters.storeId && filters.storeId !== 'all') || (selectedStoreId && selectedStoreId !== 'all') ? (
            <Button
              variant="secondary"
              onClick={handleOpenStorePdfDialog}
              disabled={loading || !data?.sales.length}
              className="w-full sm:w-auto"
            >
              <FileDown className="w-4 h-4 mr-2" />
              PDF Sucursal
            </Button>
          ) : null}
        </div>
      </div>

      {/* Sales Table */}
      <Card className="glass-panel-dense">
        <CardHeader>
          <div className="flex flex-col space-y-4">
            {/* Primera fila: Título y Registros por página */}
            <div className="flex items-center justify-between flex-wrap gap-4">
              <div className="flex items-center gap-4 flex-wrap">
                <div>
                  <CardTitle>Historial de Ventas</CardTitle>
                  <CardDescription>
                    {data ? `Mostrando ${data.sales.length} de ${data.totalCount} ventas` : 'Cargando ventas...'}
                    {/* ✅ Mensaje informativo en verde cuando hay filtros aplicados */}
                    {(() => {
                      // Verificar si hay filtros realmente activos que afecten la consulta
                      const hasStoreFilter = (filters.storeId && filters.storeId !== 'all') || (selectedStoreId && selectedStoreId !== 'all');
                      const hasCategoryFilter = filters.category && filters.category !== 'all';
                      const hasDateFilter = filters.dateFrom || filters.dateTo;
                      const hasSearchFilter = Boolean(filters.searchTerm);
                      const hasFinancingFilter = Boolean(filters.financing);
                      const hasPaymentFilter = Boolean(filters.paymentMethod);
                      
                      // Solo mostrar mensaje si HAY filtros realmente aplicados
                      return hasStoreFilter || hasCategoryFilter || hasDateFilter || hasSearchFilter || hasFinancingFilter || hasPaymentFilter;
                    })() && (
                      <span className="ml-2 text-green-400 text-xs font-medium">
                        Filtros Aplicados - Solo muestra ventas solicitadas
                      </span>
                    )}
                  </CardDescription>
                </div>
              </div>
              <div className="flex items-center space-x-2">
                <Label htmlFor="pageSize" className="whitespace-nowrap">Registros por página:</Label>
                <Select
                  value={pageSize.toString()}
                  onValueChange={(value) => setPageSize(parseInt(value))}
                >
                  <SelectTrigger className="w-20">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="10">10</SelectItem>
                    <SelectItem value="15">15</SelectItem>
                    <SelectItem value="20">20</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <StoreFilterBar pageTitle="Historial de Ventas" />

            {/* Filtros rápidos: búsqueda, categoría, modalidad, método, rango y fechas */}
            <div className="flex flex-wrap items-center gap-3 pt-2 border-t">
              <div className="flex items-center space-x-2">
                <Label htmlFor="salesHistorySearch" className="text-sm whitespace-nowrap">Buscar:</Label>
                <div className="relative">
                  <Search className="absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    id="salesHistorySearch"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder="Buscar factura, cliente, teléfono, producto o SKU"
                    className="w-[280px] pl-8"
                  />
                </div>
              </div>

              <div className="flex items-center space-x-2">
                <Label htmlFor="financingFilter" className="text-sm whitespace-nowrap">Modalidad:</Label>
                <Select value={financingFilter} onValueChange={setFinancingFilter}>
                  <SelectTrigger className="w-[150px]">
                    <SelectValue placeholder="Todas" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todas</SelectItem>
                    <SelectItem value="contado">Contado</SelectItem>
                    <SelectItem value="krece">Krece</SelectItem>
                    <SelectItem value="cashea">Cashea</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="flex items-center space-x-2">
                <Label htmlFor="paymentMethodFilter" className="text-sm whitespace-nowrap">Método:</Label>
                <Select value={paymentMethodFilter} onValueChange={setPaymentMethodFilter}>
                  <SelectTrigger className="w-[170px]">
                    <SelectValue placeholder="Todos" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todos</SelectItem>
                    <SelectItem value="cash_usd">Efectivo USD</SelectItem>
                    <SelectItem value="zelle">Zelle</SelectItem>
                    <SelectItem value="binance">Binance</SelectItem>
                    <SelectItem value="cash_bs">Efectivo Bs</SelectItem>
                    <SelectItem value="pago_movil">Pago Móvil</SelectItem>
                    <SelectItem value="pos">Punto de Venta</SelectItem>
                    <SelectItem value="mixed">Mixto</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Filtro por Categoría */}
              <div className="flex items-center space-x-2">
                <Label htmlFor="categoryFilter" className="text-sm whitespace-nowrap">Categoría:</Label>
                <Select value={selectedCategoryFilter} onValueChange={setSelectedCategoryFilter}>
                  <SelectTrigger className="w-[180px]">
                    <SelectValue placeholder="Todas las categorías" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todas las categorías</SelectItem>
                    {PRODUCT_CATEGORIES.map((category) => (
                      <SelectItem key={category.value} value={category.value}>
                        {category.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Filtro por Rango de Fechas - Select de Rangos Predefinidos */}
              <div className="flex items-center space-x-2">
                <Label htmlFor="dateRangePreset" className="text-sm whitespace-nowrap">Rango:</Label>
                <Select value={dateRangePreset} onValueChange={(value) => {
                  setDateRangePreset(value);
                  // Si se selecciona un rango predefinido, las fechas se calcularán automáticamente en el useEffect
                }}>
                  <SelectTrigger className="w-[180px]">
                    <SelectValue placeholder="Seleccionar rango" />
                  </SelectTrigger>
                  <SelectContent>
                  <SelectItem value="today">Hoy</SelectItem>
                  <SelectItem value="yesterday">Ayer</SelectItem>
                  <SelectItem value="2days">Hace 2 días</SelectItem>
                  <SelectItem value="7days">Última semana</SelectItem>
                  <SelectItem value="15days">Últimos 15 días</SelectItem>
                  <SelectItem value="month">Mes actual</SelectItem>
                    <SelectItem value="custom">Rango personalizado</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Inputs de Fecha con Calendario - Siempre visibles */}
              <div className="flex items-center space-x-2">
                <Label htmlFor="dateStart" className="text-sm whitespace-nowrap">Desde:</Label>
                <Popover open={showStartCalendar} onOpenChange={setShowStartCalendar}>
                  <PopoverTrigger asChild>
                    <div className="relative">
                      <Input
                        id="dateStart"
                        type="text"
                        value={dateRangeStart ? format(dateRangeStart, 'yyyy-MM-dd') : ''}
                        onChange={(e) => {
                          const value = e.target.value;
                          if (!value) {
                            setDateRangeStart(null);
                            setDateRangePreset('custom');
                            return;
                          }
                          const parsed = new Date(value);
                          if (!isNaN(parsed.getTime())) {
                            setDateRangeStart(parsed);
                            setDateRangePreset('custom'); // Cambiar a custom si se edita manualmente
                          }
                        }}
                        className="w-[150px] pr-8"
                        placeholder="Seleccionar fecha"
                      />
                      <button
                        type="button"
                        onClick={() => setShowStartCalendar(!showStartCalendar)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 h-4 w-4 text-green-600 cursor-pointer hover:text-green-700"
                      >
                        <CalendarIcon className="h-4 w-4" />
                      </button>
                    </div>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="start">
                    <Calendar
                      mode="single"
                      selected={dateRangeStart || undefined}
                      onSelect={(date) => {
                        setDateRangeStart(date || null);
                        setShowStartCalendar(false);
                        setDateRangePreset('custom'); // Cambiar a custom si se selecciona desde calendario
                      }}
                      initialFocus
                    />
                  </PopoverContent>
                </Popover>
              </div>
              <div className="flex items-center space-x-2">
                <Label htmlFor="dateEnd" className="text-sm whitespace-nowrap">Hasta:</Label>
                <Popover open={showEndCalendar} onOpenChange={setShowEndCalendar}>
                  <PopoverTrigger asChild>
                    <div className="relative">
                      <Input
                        id="dateEnd"
                        type="text"
                        value={dateRangeEnd ? format(dateRangeEnd, 'yyyy-MM-dd') : ''}
                        onChange={(e) => {
                          const value = e.target.value;
                          if (!value) {
                            setDateRangeEnd(null);
                            setDateRangePreset('custom');
                            return;
                          }
                          const parsed = new Date(value);
                          if (!isNaN(parsed.getTime())) {
                            setDateRangeEnd(parsed);
                            setDateRangePreset('custom'); // Cambiar a custom si se edita manualmente
                          }
                        }}
                        className="w-[150px] pr    -8"
                        placeholder="Seleccionar fecha"
                      />
                      <button
                        type="button"
                        onClick={() => setShowEndCalendar(!showEndCalendar)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 h-4 w-4 text-green-600 cursor-pointer hover:text-green-700"
                      >
                        <CalendarIcon className="h-4 w-4" />
                      </button>
                    </div>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="start">
                    <Calendar
                      mode="single"
                      selected={dateRangeEnd || undefined}
                      onSelect={(date) => {
                        setDateRangeEnd(date || null);
                        setShowEndCalendar(false);
                        setDateRangePreset('custom'); // Cambiar a custom si se selecciona desde calendario
                      }}
                      initialFocus
                    />
                  </PopoverContent>
                </Popover>
              </div>

              {/* Botón para limpiar filtros rápidos */}
              {(() => {
                // ✅ CORRECCIÓN: Verificar filtros REALMENTE aplicados
                const hasStoreFilter = (filters.storeId && filters.storeId !== 'all') || (selectedStoreId && selectedStoreId !== 'all');
                const hasCategoryFilter = filters.category && filters.category !== 'all';
                const hasDateFilter = filters.dateFrom || filters.dateTo;
                const hasSearchFilter = Boolean(searchInput.trim() || filters.searchTerm);
                const hasFinancingFilter = financingFilter !== 'all';
                const hasPaymentFilter = paymentMethodFilter !== 'all';
                
                return hasStoreFilter || hasCategoryFilter || hasDateFilter || hasSearchFilter || hasFinancingFilter || hasPaymentFilter;
              })() && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setSelectedStoreId('all');
                    setSelectedCategoryFilter('all');
                    setFinancingFilter('all');
                    setPaymentMethodFilter('all');
                    setSearchInput('');
                    setDateRangePreset('custom');
                    setDateRangeStart(null);
                    setDateRangeEnd(null);
                    // Limpiar también los filtros en useSalesData
                    clearFilters();
                    // Forzar recarga inmediata
                    setTimeout(() => refreshData(), 100);
                  }}
                  className="ml-auto border-yellow-500/50 text-yellow-400 hover:bg-yellow-500/20"
                  title="⚠️ Hay filtros activos que pueden ocultar ventas nuevas. Haz clic para limpiar y ver todas las ventas."
                >
                  <X className="w-4 h-4 mr-1" />
                  Limpiar Filtros
                </Button>
              )}
            </div>
          </div>
        </CardHeader>
        
        {/* 🔥 NUEVO: Cards de Categorías (dentro del mismo contenedor, tamaño reducido) */}
        {data && (
          <div className="px-6 pb-4 border-b">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {/* Tarjeta 1: Teléfonos */}
              <Card className="glass-panel rounded-lg shadow-sm border border-white/10">
                <CardContent className="p-3">
                  <div className="flex items-start justify-between">
                    <div className="flex-1">
                      <div className="flex items-center gap-2 mb-1.5">
                        <div className="p-1.5 bg-purple-500/20 rounded-lg border border-purple-500/30">
                          <Smartphone className="h-4 w-4 text-purple-400 brightness-125" />
                        </div>
                        <p className="text-xs font-medium text-white/90">Teléfonos</p>
                      </div>
                      {/* Unidades primero (más pequeño) */}
                      <p className="text-lg font-bold text-white">
                        {(categoryTotals.phones?.units || 0).toLocaleString()} Unidades
                      </p>
                      {/* USD y BS debajo (más pequeño) */}
                      <p className="text-[10px] text-white/90 mt-0.5">
                        {formatCurrency(categoryTotals.phones?.usd || 0)} • Bs. {(categoryTotals.phones?.bs || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Tarjeta 2: Accesorios */}
              <Card className="glass-panel rounded-lg shadow-sm border border-white/10">
                <CardContent className="p-3">
                  <div className="flex items-start justify-between">
                    <div className="flex-1">
                      <div className="flex items-center gap-2 mb-1.5">
                        <div className="p-1.5 bg-indigo-500/20 rounded-lg border border-indigo-500/30">
                          <Headphones className="h-4 w-4 text-indigo-400 brightness-125" />
                        </div>
                        <p className="text-xs font-medium text-white/90">Accesorios</p>
                      </div>
                      {/* Unidades primero (más pequeño) */}
                      <p className="text-lg font-bold text-white">
                        {(categoryTotals.accessories?.units || 0).toLocaleString()} Unidades
                      </p>
                      {/* USD y BS debajo (más pequeño) */}
                      <p className="text-[10px] text-white/90 mt-0.5">
                        {formatCurrency(categoryTotals.accessories?.usd || 0)} • Bs. {(categoryTotals.accessories?.bs || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Tarjeta 3: Servicio */}
              <Card className="glass-panel rounded-lg shadow-sm border border-white/10">
                <CardContent className="p-3">
                  <div className="flex items-start justify-between">
                    <div className="flex-1">
                      <div className="flex items-center gap-2 mb-1.5">
                        <div className="p-1.5 bg-orange-500/20 rounded-lg border border-orange-500/30">
                          <Wrench className="h-4 w-4 text-orange-400 brightness-125" />
                        </div>
                        <p className="text-xs font-medium text-white/90">Servicio</p>
                      </div>
                      {/* Unidades primero (más pequeño) */}
                      <p className="text-lg font-bold text-white">
                        {(categoryTotals.technical_service?.units || 0).toLocaleString()} Unidades
                      </p>
                      {/* USD y BS debajo (más pequeño) */}
                      <p className="text-[10px] text-white/90 mt-0.5">
                        {formatCurrency(categoryTotals.technical_service?.usd || 0)} • Bs. {(categoryTotals.technical_service?.bs || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>
        )}

        <CardContent>
          {loading && !data ? (
            <div className="rounded-sm shadow-md shadow-green-500/50 overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Factura</TableHead>
                    <TableHead>Fecha</TableHead>
                    <TableHead>Cliente</TableHead>
                    <TableHead>Tienda</TableHead>
                    <TableHead>Total USD</TableHead>
                    <TableHead>Total BS</TableHead>
                    <TableHead>MÉTODO</TableHead>
                    <TableHead>TIPO</TableHead>
                    <TableHead>Productos</TableHead>
                    <TableHead>Detalles</TableHead>
                    <TableHead>Eliminar</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {[1, 2, 3, 4, 5, 6, 7].map((i) => (
                    <TableRow key={i}>
                      <TableCell><Skeleton className="h-4 w-24" /></TableCell>
                      <TableCell><Skeleton className="h-4 w-20" /></TableCell>
                      <TableCell>
                        <Skeleton className="h-4 w-32 mb-1" />
                        <Skeleton className="h-3 w-24" />
                      </TableCell>
                      <TableCell><Skeleton className="h-4 w-20" /></TableCell>
                      <TableCell><Skeleton className="h-4 w-16" /></TableCell>
                      <TableCell><Skeleton className="h-4 w-20" /></TableCell>
                      <TableCell><Skeleton className="h-5 w-16 rounded-full" /></TableCell>
                      <TableCell><Skeleton className="h-5 w-16 rounded-full" /></TableCell>
                      <TableCell><Skeleton className="h-4 w-12" /></TableCell>
                      <TableCell><Skeleton className="h-8 w-8 rounded" /></TableCell>
                      <TableCell><Skeleton className="h-8 w-8 rounded" /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : (
            <>
              <div className="rounded-sm shadow-md shadow-green-500/50 overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Factura</TableHead>
                      <TableHead>Fecha</TableHead>
                      <TableHead>Cliente</TableHead>
                      <TableHead>Tienda</TableHead>
                      <TableHead>Total USD</TableHead>
                      <TableHead>Total BS</TableHead>
                      <TableHead>MÉTODO</TableHead>
                      <TableHead>TIPO</TableHead>
                      <TableHead>Productos</TableHead>
                      <TableHead>Detalles</TableHead>
                      <TableHead>Eliminar</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data?.sales.map((sale) => {
                      const isExpanded = expandedSaleId === sale.id;
                      // Usar items cargados dinámicamente si están disponibles, sino usar sale.items como fallback
                      const itemsToDisplay = expandedSaleItems[sale.id] || sale.items || [];
                      const hasItems = itemsToDisplay.length > 0;
                      const isLoading = loadingItems[sale.id] || false;
                      
                      return (
                        <>
                          <TableRow key={sale.id}>
                            <TableCell className="font-medium">
                              {sale.invoice_number}
                            </TableCell>
                            <TableCell>
                              {sale.created_at_fmt || formatDate(sale.created_at)}
                            </TableCell>
                            <TableCell>
                              {/* ✅ CORRECCIÓN: Usar client_name y client_doc de la RPC */}
                              <div>
                                <div className="font-medium">{sale.client_name || sale.customer_name || 'Sin Cliente'}</div>
                                {(sale.client_doc || sale.customer_id_number) && (
                                  <div className="text-sm text-white/90">
                                    {sale.client_doc || sale.customer_id_number}
                                  </div>
                                )}
                              </div>
                            </TableCell>
                            <TableCell>
                              {/* ✅ CORRECCIÓN: Usar store_name directamente (ya viene de la RPC o se carga por separado) */}
                              {sale.store_name && sale.store_name !== 'Cargando...' ? sale.store_name : 'N/A'}
                            </TableCell>
                            <TableCell className="font-medium">
                              {/* ✅ Mostrar solo USD (negrita) - BS se muestra en columna separada */}
                              <div className="font-bold">{formatCurrency(sale.total_usd)}</div>
                            </TableCell>
                            <TableCell>
                              {/* Mantener columna BS separada para compatibilidad */}
                              <span className="text-sm text-white/90">
                                Bs {sale.total_bs.toLocaleString('es-VE', { minimumFractionDigits: 2 })}
                              </span>
                            </TableCell>
                            <TableCell>
                              {/* ✅ NUEVO: Columna MÉTODO - Muestra el instrumento de pago real (ya viene formateado de la RPC) */}
                              <Badge variant="outline" className={getMethodBadgeColor(sale.payment_method, sale.is_mixed_payment)}>
                                {sale.is_mixed_payment 
                                  ? 'Mixto' 
                                  : formatPaymentMethod(sale.payment_method)}
                              </Badge>
                            </TableCell>
                            <TableCell>
                              {/* ✅ ACTUALIZADO: Columna TIPO - Muestra badges con colores específicos para Cashea/Krece */}
                              {sale.cashea_enabled ? (
                                <Badge variant="outline" className="bg-indigo-100 text-indigo-800 border-indigo-200 font-medium">
                                  CASHEA
                                </Badge>
                              ) : sale.krece_enabled ? (
                                <Badge variant="outline" className="bg-blue-100 text-blue-800 border-blue-200 font-medium">
                                  {sale.financing_label || 'KRECE'}
                                </Badge>
                              ) : (
                                <Badge variant="outline" className="bg-green-100 text-green-800 border-green-200">
                                  CONTADO
                                </Badge>
                              )}
                            </TableCell>
                            <TableCell>
                              <Button
                                size="sm"
                                onClick={() => handleToggleSaleExpand(sale)}
                                className="flex items-center gap-1 bg-green-600 hover:bg-green-700 text-white font-medium shadow-md shadow-green-500/50"
                              >
                                {isExpanded ? (
                                  <>
                                    <ChevronUp className="h-3 w-3" />
                                    Ocultar
                                  </>
                                ) : (
                                  <>
                                    <ChevronDown className="h-3 w-3" />
                                    Ver detalles
                                  </>
                                )}
                              </Button>
                            </TableCell>
                            <TableCell>
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => handleViewSale(sale.id)}
                                className="flex items-center gap-1 border-green-600 text-green-600 hover:bg-green-600 hover:text-white dark:bg-gray-800 dark:text-green-500 dark:border-green-500 shadow-sm"
                              >
                                <Eye className="h-3 w-3" />
                                Ver factura
                              </Button>
                            </TableCell>
                            <TableCell>
                              {/* Visibilidad actual: admin y master_admin. Producción acepta admin y manager
                                  de la misma empresa para ventas completed. Esta fase no cambia permisos. */}
                              {userProfile?.role === 'master_admin' || userProfile?.role === 'admin' ? (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => handleDeleteSale(sale.id, sale.invoice_number)}
                                  className="flex items-center justify-center h-8 w-8 p-0 text-red-400 hover:text-red-300 hover:bg-red-500/20 brightness-125"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              ) : null}
                            </TableCell>
                          </TableRow>
                          {isExpanded && (
                            <TableRow key={`${sale.id}-details`}>
                              <TableCell colSpan={11} className="glass-muted-dark p-0">
                                <div className="p-4 space-y-2">
                                  <div className="flex items-center gap-2 mb-3">
                                    <Package className="h-4 w-4 text-emerald-300 brightness-125" />
                                    <h4 className="font-semibold text-sm text-white">Productos de {sale.invoice_number}</h4>
                                  </div>
                                  {isLoading ? (
                                    <div className="text-center py-4 text-white/90">
                                      <div className="flex items-center justify-center gap-2">
                                        <RefreshCw className="h-4 w-4 animate-spin" />
                                        <p className="text-sm">Cargando productos...</p>
                                      </div>
                                    </div>
                                  ) : hasItems ? (
                                    <div className="overflow-x-auto">
                                      <table className="w-full text-sm">
                                        <thead>
                                          <tr className="border-b border-white/10">
                                            <th className="text-left py-2 px-3 font-medium text-emerald-300">SKU</th>
                                            <th className="text-left py-2 px-3 font-medium text-emerald-300">Producto</th>
                                            <th className="text-left py-2 px-3 font-medium text-emerald-300">Categoría</th>
                                            <th className="text-right py-2 px-3 font-medium text-emerald-300">Cantidad</th>
                                            <th className="text-right py-2 px-3 font-medium text-emerald-300">Precio Unit.</th>
                                            <th className="text-right py-2 px-3 font-medium text-emerald-300">Subtotal</th>
                                          </tr>
                                        </thead>
                                        <tbody>
                                          {itemsToDisplay.map((item) => (
                                            <tr key={item.id} className="border-b border-white/10 last:border-b-0 hover:bg-white/5">
                                              <td className="py-2 px-3 font-mono text-xs text-white/90">
                                                {/* ✅ CORRECCIÓN: Priorizar sku (viene de RPC o de fetchSaleItems corregido) */}
                                                {item.sku || item.product_sku || 'N/A'}
                                              </td>
                                              <td className="py-2 px-3 font-medium">
                                                {/* ✅ NUEVO: Mostrar nombre del producto con IMEI si es teléfono */}
                                                <div>
                                                  {item.name || item.product_name || 'Producto sin nombre'}
                                                  {item.category === 'phones' && item.imei && (
                                                    <span className="ml-2 font-mono text-xs text-emerald-300">
                                                      ({item.imei})
                                                    </span>
                                                  )}
                                                </div>
                                              </td>
                                              <td className="py-2 px-3">
                                                {item.category ? (
                                                  <Badge variant="outline" className="text-xs text-emerald-300 font-semibold border-emerald-400/60 bg-emerald-500/10 brightness-125">
                                                    {PRODUCT_CATEGORIES.find(c => c.value === item.category)?.label || item.category}
                                                  </Badge>
                                                ) : (
                                                  <span className="text-xs text-white/90">Sin categoría</span>
                                                )}
                                              </td>
                                              <td className="py-2 px-3 text-right font-medium text-white">
                                                {/* ✅ NUEVO: Usar qty de la RPC */}
                                                {item.qty || item.quantity || 0}
                                              </td>
                                              <td className="py-2 px-3 text-right text-white/90">
                                                {/* ✅ NUEVO: Usar price de la RPC */}
                                                {formatCurrency(item.price || item.unit_price_usd || 0)}
                                              </td>
                                              <td className="py-2 px-3 text-right font-bold text-emerald-300">
                                                {/* ✅ NUEVO: Usar subtotal de la RPC */}
                                                {formatCurrency(item.subtotal || item.total_price_usd || 0)}
                                              </td>
                                            </tr>
                                          ))}
                                        </tbody>
                                      </table>
                                    </div>
                                  ) : (
                                    <div className="text-center py-4 text-white/90">
                                      <p className="text-sm">No se encontraron productos para esta venta.</p>
                                    </div>
                                  )}
                                </div>
                              </TableCell>
                            </TableRow>
                          )}
                        </>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>

              {/* Pagination */}
              {data && data.totalCount > 0 && (
                <div className="flex flex-col sm:flex-row items-center justify-between gap-3 mt-4 pt-4 border-t border-white/10">
                  <div className="text-sm text-white/90">
                    Mostrando {(data.currentPage - 1) * pageSize + 1}–
                    {Math.min(data.currentPage * pageSize, data.totalCount)} de {data.totalCount} registros
                    {data.totalPages > 1 && (
                      <span> · Página {data.currentPage} de {data.totalPages}</span>
                    )}
                  </div>
                  {data.totalPages > 1 && (
                    <div className="flex space-x-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setPage(page - 1)}
                        disabled={page <= 1}
                      >
                        <ChevronLeft className="w-4 h-4 mr-1" />
                        Anterior
                      </Button>
                      <div className="flex space-x-1">
                        {Array.from({ length: Math.min(5, data.totalPages) }, (_, i) => {
                          const pageNum =
                            Math.max(1, Math.min(data.totalPages - 4, Math.max(1, page - 2))) + i;
                          return (
                            <Button
                              key={pageNum}
                              variant={pageNum === page ? 'default' : 'outline'}
                              size="sm"
                              onClick={() => setPage(pageNum)}
                              className="w-8"
                            >
                              {pageNum}
                            </Button>
                          );
                        })}
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setPage(page + 1)}
                        disabled={page >= data.totalPages}
                      >
                        Siguiente
                        <ChevronRight className="w-4 h-4 ml-1" />
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {/* Sale Detail Modal */}
      <SaleDetailModal
        saleId={selectedSaleId}
        open={showSaleDetail}
        onOpenChange={setShowSaleDetail}
        onSaleDeleted={refreshData}
      />

      {/* Confirm Delete Modal */}
      <ConfirmDeleteModal
        open={showDeleteModal}
        onOpenChange={setShowDeleteModal}
        onConfirm={handleConfirmDelete}
        onCancel={handleCancelDelete}
        saleData={saleToDelete ? {
          id: saleToDelete.id,
          invoice_number: saleToDelete.invoice_number
        } : undefined}
        loading={deletingSale}
      />

      {/* Generate Report Modal */}
      <GenerateReportModal
        open={showPdfDialog}
        onOpenChange={(open) => {
          setShowPdfDialog(open);
          if (!open) {
            setLockPdfStore(false);
          }
        }}
        onGenerate={handleGenerateReport}
        stores={availableStores}
        loading={loading}
        lockStore={lockPdfStore}
        lockedStoreId={lockPdfStore ? pdfStoreId : undefined}
        showCategoryFilter={true}
        title="Generar Reporte de Ventas"
        description="Selecciona los filtros para generar el reporte en PDF."
      />

      {/* PDF Preview Modal */}
      <Dialog
        open={showPdfPreview}
        onOpenChange={(open) => {
          if (!open) {
            closePdfPreview();
          } else {
            setShowPdfPreview(true);
          }
        }}
      >
        <DialogContent className="max-w-5xl">
          <DialogHeader>
            <DialogTitle>Vista previa del reporte</DialogTitle>
            <DialogDescription>
              {pdfPreviewMeta
                ? `${pdfPreviewMeta.count} ventas • ${pdfPreviewMeta.storeName || 'Todas las sucursales'}${pdfPreviewMeta.dateFrom || pdfPreviewMeta.dateTo ? ` • ${pdfPreviewMeta.dateFrom || 'Inicio'} - ${pdfPreviewMeta.dateTo || 'Hoy'}` : ''}`
                : 'Visualiza el contenido del reporte antes de descargar o imprimir.'}
            </DialogDescription>
          </DialogHeader>

          <div className="mt-4 shadow-md shadow-green-500/50 rounded-sm overflow-hidden">
            {pdfPreviewUrl ? (
              <iframe
                src={pdfPreviewUrl}
                title="Vista previa del PDF"
                className="w-full h-[70vh]"
              />
            ) : (
              <div className="h-[70vh] flex items-center justify-center text-sm text-white/90">
                Generando vista previa...
              </div>
            )}
          </div>

          <DialogFooter className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-4">
            <div className="text-xs text-white/90">
              Puedes descargar o imprimir directamente desde esta vista previa.
            </div>
            <div className="flex items-center gap-2 sm:ml-auto">
              <Button variant="outline" onClick={handlePreviewPrint} disabled={!pdfPreviewDocRef.current}>
                Imprimir
              </Button>
              <Button variant="secondary" onClick={handlePreviewDownload} disabled={!pdfPreviewDocRef.current}>
                Descargar PDF
              </Button>
              <Button onClick={closePdfPreview}>
                Cerrar
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
