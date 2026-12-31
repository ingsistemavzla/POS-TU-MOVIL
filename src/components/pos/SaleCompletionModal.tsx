import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Printer, CheckCircle, Loader2, Download, LogOut, ShoppingCart } from 'lucide-react';
import { useSystemSettings } from '@/hooks/useSystemSettings';
import { useToast } from '@/hooks/use-toast';
import { EmailService } from '@/services/emailService';
import { generateInvoicePDF } from '@/utils/invoicePdfGenerator';
import { createSaleAutoPrintScheduler } from '@/utils/saleAutoPrintScheduler';

interface SaleData {
  invoice_number: string;
  customer: string;
  customer_id: string | null;
  items: Array<{
    id: string;
    name: string;
    sku: string;
    price: number;
    quantity: number;
  }>;
  subtotal_usd: number;
  tax_amount_usd: number;
  total_usd: number;
  total_bs: number;
  bcv_rate: number;
  payment_method: string;
  sale_date: string;
  store_info?: {
    name: string;
    business_name: string | null;
    tax_id: string | null;
    fiscal_address: string | null;
    phone_fiscal: string | null;
    email_fiscal: string | null;
  };
  cashier_name?: string;
  // KRece financing information
  krece_enabled?: boolean;
  krece_initial_amount?: number;
  krece_financed_amount?: number;
  krece_initial_percentage?: number;
  krece_initial_payment_method?: string;
  krece_payment_notes?: string;
  // Invoice totals (for Krece, this is the full amount)
  invoice_total_usd?: number;
  invoice_total_bs?: number;
}

interface SaleCompletionModalProps {
  isOpen: boolean;
  onClose: () => void;
  saleData: SaleData;
  onPrintInvoice: () => void;
  onNewSale?: () => void;
  onExitPOS?: () => void; // Nueva prop para salir del POS
  receiptCopySaveFailed?: boolean;
  onRetryReceiptCopy?: () => void;
}

export const SaleCompletionModal: React.FC<SaleCompletionModalProps> = ({
  isOpen,
  onClose,
  saleData,
  onPrintInvoice,
  onNewSale,
  onExitPOS,
  receiptCopySaveFailed,
  onRetryReceiptCopy
}) => {
  const navigate = useNavigate();
  const { getTaxRate, getReceiptFooter } = useSystemSettings();
  const { toast } = useToast();
  const [isSendingEmail, setIsSendingEmail] = useState(false);
  const [isGeneratingPDF, setIsGeneratingPDF] = useState(false);
  const [isPrinting, setIsPrinting] = useState(false);
  /** true = intento automático de impresión finalizado (no confirma impresión física). */
  const [printCompleted, setPrintCompleted] = useState(false);
  const [showActionButtons, setShowActionButtons] = useState(false);

  const onPrintInvoiceRef = useRef(onPrintInvoice);
  useEffect(() => {
    onPrintInvoiceRef.current = onPrintInvoice;
  }, [onPrintInvoice]);

  const invoiceNumber = saleData?.invoice_number ?? null;

  const schedulerRef = useRef(
    createSaleAutoPrintScheduler({
      delayMs: 2000,
      attemptPrint: () => {
        console.log('🖨️ SaleCompletionModal - Ejecutando impresión automática...');
        onPrintInvoiceRef.current();
      },
      onSchedule: (invoice) => {
        console.log('🎉 SaleCompletionModal - Auto-print programado para:', invoice);
        setPrintCompleted(false);
        setShowActionButtons(false);
        setIsPrinting(true);
      },
      onAttemptFinished: () => {
        // Liberación UI garantizada aunque printInvoice lance (venta ya persistida).
        setIsPrinting(false);
        setPrintCompleted(true);
        setShowActionButtons(true);
      },
    })
  );

  // Auto-print ligado a factura / apertura del modal — NO a identidad de onPrintInvoice.
  useEffect(() => {
    const scheduler = schedulerRef.current;

    if (!isOpen) {
      scheduler.reset();
      setPrintCompleted(false);
      setIsPrinting(false);
      setShowActionButtons(false);
      return;
    }

    if (!invoiceNumber) return;

    // Si el intento ya terminó para esta factura (p.ej. Strict Mode remount), asegurar UI liberada.
    if (scheduler.getCompletedInvoice() === invoiceNumber) {
      setIsPrinting(false);
      setPrintCompleted(true);
      setShowActionButtons(true);
      return;
    }

    scheduler.schedule(invoiceNumber);

    return () => {
      // Cancela pendiente sin marcar completed → se puede reprogramar al re-montar.
      // No deja isPrinting=true de forma permanente: el siguiente schedule/onOpen rearma o libera.
      scheduler.cancelPending();
    };
  }, [isOpen, invoiceNumber]);

  useEffect(() => {
    return () => {
      schedulerRef.current.dispose();
    };
  }, []);

  // Función para salir del POS y redirigir a Dashboard
  const handleExitPOS = () => {
    if (onExitPOS) {
      onExitPOS();
    }
    // Siempre redirigir a /dashboard para romper el ciclo
    navigate('/dashboard');
  };

  // No renderizar si el modal no está abierto o no hay datos válidos
  console.log('🔍 SaleCompletionModal render - isOpen:', isOpen, 'saleData:', saleData?.invoice_number);
  
  if (!isOpen || !saleData || !saleData.invoice_number) {
    console.log('❌ SaleCompletionModal - No renderizando, condiciones no cumplidas');
    return null;
  }
  
  console.log('✅ SaleCompletionModal - Renderizando modal');

  // Log the current tax rate for debugging
  const currentTaxRate = getTaxRate();
  console.log('SaleCompletionModal - Current tax rate:', currentTaxRate);

  const formatCurrency = (amount: number, currency: 'USD' | 'BS') => {
    return new Intl.NumberFormat('es-VE', {
      style: 'currency',
      currency: currency === 'USD' ? 'USD' : 'VES',
      minimumFractionDigits: 2
    }).format(amount);
  };

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleString('es-VE', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    });
  };

  const handleSendInvoiceEmail = async () => {
    setIsSendingEmail(true);
    try {
      // Transform saleData to match EmailInvoiceData interface
      const emailData = {
        invoice_number: saleData.invoice_number,
        customer_name: saleData.customer,
        customer_email: undefined, // TODO: Add customer email field
        sale_date: saleData.sale_date,
        items: saleData.items.map(item => ({
          name: item.name,
          quantity: item.quantity,
          price: item.price,
          subtotal: item.price * item.quantity,
          imei: item.imei
        })),
        subtotal_usd: saleData.subtotal_usd,
        tax_amount_usd: saleData.tax_amount_usd,
        total_usd: saleData.total_usd,
        total_bs: saleData.total_bs,
        bcv_rate: saleData.bcv_rate,
        payment_method: saleData.payment_method,
        store_info: saleData.store_info,
        krece_enabled: saleData.krece_enabled,
        krece_initial_amount: saleData.krece_initial_amount,
        krece_financed_amount: saleData.krece_financed_amount,
        krece_initial_percentage: saleData.krece_initial_percentage,
        krece_initial_payment_method: saleData.krece_initial_payment_method,
        receipt_footer: getReceiptFooter()
      };

      await EmailService.sendInvoice(emailData);
      toast({
        title: 'Factura enviada por correo',
        description: `La factura #${saleData.invoice_number} ha sido enviada a ${saleData.customer}.`,
      });
      onClose();
    } catch (error) {
      toast({
        title: 'Error al enviar factura por correo',
        description: 'No se pudo enviar la factura por correo electrónico.',
        variant: 'destructive',
      });
    } finally {
      setIsSendingEmail(false);
    }
  };

  const handleDownloadPDF = async () => {
    setIsGeneratingPDF(true);
    try {
      // Transform saleData to match InvoiceData interface
      const pdfData = {
        id: saleData.invoice_number,
        invoice_number: saleData.invoice_number,
        customer_name: saleData.customer,
        customer_id_number: saleData.customer_id,
        store_name: saleData.store_info?.name || 'Tienda N/A',
        cashier_name: saleData.cashier_name || 'Cajero N/A',
        total_usd: saleData.total_usd,
        total_bs: saleData.total_bs,
        bcv_rate_used: saleData.bcv_rate,
        payment_method: saleData.payment_method,
        created_at: saleData.sale_date,
        items: saleData.items.map(item => ({
          id: item.id,
          product_name: item.name,
          qty: item.quantity,
          price_usd: item.price,
          subtotal_usd: item.price * item.quantity,
          imei: item.imei
        })),
        store_info: saleData.store_info,
        receipt_footer: getReceiptFooter()
      };

      generateInvoicePDF(pdfData);
      
      toast({
        title: "PDF generado",
        description: "La factura se ha descargado correctamente",
      });
    } catch (error) {
      console.error('Error generating PDF:', error);
      toast({
        title: "Error al generar PDF",
        description: "No se pudo generar el PDF de la factura",
        variant: "destructive",
      });
    } finally {
      setIsGeneratingPDF(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black bg-opacity-70 flex items-center justify-center z-[100] p-4">
      <div className="glass-panel rounded-lg shadow-xl max-w-md w-full border border-green-500/30 text-white">
        {/* Header - Mensaje Prominente de Éxito */}
        <div className="flex flex-col items-center justify-center p-8 border-b glass-green-dark border-green-500/30">
          <div className="flex items-center justify-center mb-4">
            <CheckCircle className="h-20 w-20 text-green-600 animate-in zoom-in duration-300" />
          </div>
          <h2 className="text-3xl font-bold text-emerald-300 mb-2 text-center animate-in fade-in duration-500">
            ✅ Venta Concretada con Éxito
          </h2>
          <p className="text-lg font-semibold text-emerald-400 mb-4">
            Factura #{saleData.invoice_number}
          </p>
          
          {/* Mensaje de impresión secuencial */}
          {isPrinting && (
            <div className="flex items-center gap-2 mt-4 px-4 py-2 glass-green-dark border border-emerald-500/40 rounded-lg animate-in slide-in-from-top duration-300 shadow-lg shadow-emerald-500/30">
              <Loader2 className="h-5 w-5 animate-spin text-emerald-300 brightness-125" />
              <p className="text-base text-emerald-300 font-medium brightness-125">🖨️ Imprimiendo Factura...</p>
            </div>
          )}
          {printCompleted && !isPrinting && (
            <div className="flex items-center gap-2 mt-4 px-4 py-2 glass-green-dark border border-emerald-500/40 rounded-lg animate-in slide-in-from-top duration-300 shadow-lg shadow-emerald-500/30">
              <CheckCircle className="h-5 w-5 text-emerald-300 brightness-125" />
              <p className="text-base text-emerald-300 font-medium brightness-125">✅ Factura Impresa</p>
            </div>
          )}
        </div>

        {receiptCopySaveFailed && (
          <div className="mx-6 mt-4 p-3 rounded-lg border border-amber-400/70 bg-amber-500/15">
            <p className="text-sm font-semibold text-amber-100">
              Venta registrada. No se pudo guardar la copia del ticket
            </p>
            {onRetryReceiptCopy && (
              <button
                type="button"
                onClick={onRetryReceiptCopy}
                className="mt-3 flex items-center justify-center space-x-2 glass-input text-white border border-white/20 px-4 py-2 rounded-lg hover:bg-amber-500/20 transition-colors font-medium text-sm"
              >
                Reintentar guardar copia
              </button>
            )}
          </div>
        )}

        {/* Resumen Compacto */}
        <div className="p-6 space-y-4">
          {/* Información Principal */}
          <div className="glass-green-dark p-4 rounded-lg border border-green-500/30">
            <div className="space-y-2">
              <div className="flex justify-between items-center">
                <span className="text-white/80">Cliente:</span>
                <span className="font-semibold text-white">{saleData.customer}</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-white/80">Total USD:</span>
                <span className="text-2xl font-bold text-emerald-400">{formatCurrency(saleData.total_usd, 'USD')}</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-white/80">Total BS:</span>
                <span className="text-xl font-bold text-emerald-400">{formatCurrency(saleData.total_bs, 'BS')}</span>
              </div>
            </div>
          </div>

          {/* Detalles Opcionales (Colapsables) */}
          <details className="border rounded-lg">
            <summary className="px-4 py-3 cursor-pointer font-medium text-white hover:bg-white/10 rounded-lg">
              Ver Detalles Completos
            </summary>
            <div className="p-4 space-y-4 border-t border-white/10">
          {/* Customer & Date Info */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="glass-green-dark p-4 rounded-lg border border-green-500/30">
              <h3 className="font-semibold text-white mb-2">Cliente</h3>
              {saleData.customer_id && (
                <p className="text-sm text-white/80 mb-1">Cédula: {saleData.customer_id}</p>
              )}
              <p className="text-white">{saleData.customer}</p>
            </div>
            <div className="glass-green-dark p-4 rounded-lg border border-green-500/30">
              <h3 className="font-semibold text-white mb-2">Información de Venta</h3>
              <p className="text-white">{formatDate(saleData.sale_date)}</p>
              <p className="text-sm text-white/80">Método: {saleData.payment_method}</p>
              {saleData.cashier_name && (
                <p className="text-sm text-white/80">Cajero: {saleData.cashier_name}</p>
              )}
            </div>
          </div>

          {/* Store Information */}
          {saleData.store_info && Object.keys(saleData.store_info).length > 0 && (
            <div className="glass-green-dark p-4 rounded-lg border border-green-500/30">
              <h3 className="font-semibold text-emerald-300 mb-2">Información de la Tienda</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <p className="text-white font-medium">{saleData.store_info.name}</p>
                  {saleData.store_info.business_name && (
                    <p className="text-sm text-white/80">Razón Social: {saleData.store_info.business_name}</p>
                  )}
                  {saleData.store_info.tax_id && (
                    <p className="text-sm text-white/80">RIF: {saleData.store_info.tax_id}</p>
                  )}
                </div>
                <div>
                  {saleData.store_info.fiscal_address && (
                    <p className="text-sm text-white/80">Dirección Fiscal: {saleData.store_info.fiscal_address}</p>
                  )}
                  {saleData.store_info.phone_fiscal && (
                    <p className="text-sm text-white/80">Tel: {saleData.store_info.phone_fiscal}</p>
                  )}
                  {saleData.store_info.email_fiscal && (
                    <p className="text-sm text-white/80">Email: {saleData.store_info.email_fiscal}</p>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Items Table */}
          <div>
            <h3 className="font-semibold text-white mb-3">Productos</h3>
            <div className="border border-white/10 rounded-lg overflow-hidden glass-panel">
              <table className="w-full">
                <thead className="bg-white/5">
                  <tr>
                    <th className="px-4 py-3 text-left text-sm font-medium text-emerald-300">Producto</th>
                    <th className="px-4 py-3 text-center text-sm font-medium text-emerald-300">Cant.</th>
                    <th className="px-4 py-3 text-right text-sm font-medium text-emerald-300">Precio</th>
                    <th className="px-4 py-3 text-right text-sm font-medium text-emerald-300">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {saleData.items.map((item, index) => (
                    <tr key={index} className="hover:bg-white/5">
                      <td className="px-4 py-3">
                        <div>
                          <p className="font-medium text-white">{item.name}</p>
                          <p className="text-sm text-white/70">SKU: {item.sku}</p>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-center text-white">{item.quantity}</td>
                      <td className="px-4 py-3 text-right text-white">
                        {formatCurrency(item.price, 'USD')}
                      </td>
                      <td className="px-4 py-3 text-right font-medium text-emerald-300">
                        {formatCurrency(item.price * item.quantity, 'USD')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Totals */}
          <div className="glass-green-dark p-4 rounded-lg border border-green-500/30">
            <div className="space-y-2">
              <div className="flex justify-between text-white/80">
                <span>Subtotal:</span>
                <span className="text-white">{formatCurrency(saleData.subtotal_usd, 'USD')}</span>
              </div>
              {/* IVA eliminado - no se muestra */}
              <div className="flex justify-between text-lg font-semibold text-white border-t border-white/10 pt-2">
                <span>Total USD:</span>
                <span className="text-emerald-300">{formatCurrency(saleData.total_usd, 'USD')}</span>
              </div>
              <div className="flex justify-between items-center text-lg font-bold text-emerald-400 bg-emerald-500/20 p-2 rounded border border-emerald-500/30">
                <span>Total BS:</span>
                <div className="text-right">
                  <div>{formatCurrency(saleData.total_bs, 'BS')}</div>
                  <div className="text-sm font-normal text-emerald-300">
                    Tasa BCV: {saleData.bcv_rate.toFixed(4)}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* KRece Financing Information */}
          {saleData.krece_enabled && (
            <div className="glass-green-dark p-4 rounded-lg border border-blue-500/30">
              <div className="flex items-center space-x-2 mb-3">
                <div className="w-3 h-3 bg-blue-400 rounded-full"></div>
                <h3 className="font-semibold text-blue-300">Krece Financiamiento</h3>
              </div>
              <div className="space-y-2">
                <div className="flex justify-between text-white/90">
                  <span>Monto Inicial:</span>
                  <span className="font-semibold text-blue-300">{formatCurrency(saleData.krece_initial_amount || 0, 'USD')}</span>
                </div>
                <div className="flex justify-between text-white/90">
                  <span>Porcentaje Inicial:</span>
                  <span className="font-semibold text-blue-300">{(saleData.krece_initial_percentage || 0).toFixed(1)}%</span>
                </div>
                <div className="flex justify-between text-white/90">
                  <span>Total a Financiar:</span>
                  <span className="font-semibold text-blue-300">{formatCurrency(saleData.krece_financed_amount || 0, 'USD')}</span>
                </div>
                <div className="mt-3 pt-2 border-t border-white/10">
                  <p className="text-sm text-white/80">
                    El cliente pagará la inicial con el método seleccionado y el resto será financiado por Krece.
                  </p>
                </div>
              </div>
            </div>
          )}
            </div>
          </details>
        </div>

        {/* Actions - Botones Dinámicos según el estado */}
        <div className="flex flex-col gap-3 p-4 border-t border-white/10 glass-panel">
          {printCompleted ? (
            <>
              {/* Fila 1: Opciones secundarias (Imprimir de nuevo, PDF) */}
              <div className="flex gap-2">
                <button
                  onClick={onPrintInvoice}
                  className="flex-1 flex items-center justify-center space-x-2 glass-input text-white border border-white/20 px-4 py-2 rounded-lg hover:bg-emerald-500/20 hover:border-emerald-500/40 transition-colors font-medium text-sm"
                >
                  <Printer className="h-4 w-4" />
                  <span>Reimprimir</span>
                </button>
                <button
                  onClick={handleDownloadPDF}
                  className="flex-1 flex items-center justify-center space-x-2 glass-input text-white border border-white/20 px-4 py-2 rounded-lg hover:bg-purple-500/20 hover:border-purple-500/40 transition-colors font-medium text-sm"
                  disabled={isGeneratingPDF}
                >
                  {isGeneratingPDF ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Download className="h-4 w-4" />
                  )}
                  <span>{isGeneratingPDF ? 'Generando...' : 'Descargar PDF'}</span>
                </button>
              </div>
              
              {/* Fila 2: Botones principales de cierre */}
              <div className="flex gap-2 animate-in slide-in-from-bottom duration-300">
                {/* Botón Nueva Venta - Mantiene tienda y cliente */}
                {onNewSale && (
                  <button
                    onClick={onNewSale}
                    className="flex-1 flex items-center justify-center space-x-2 bg-primary-dark hover:bg-primary-dark-hover text-white px-4 py-3 rounded-lg transition-colors font-semibold text-base shadow-lg shadow-emerald-500/30"
                  >
                    <ShoppingCart className="h-5 w-5" />
                    <span>Nueva Venta</span>
                  </button>
                )}
                
                {/* Botón Salir del POS - Redirige a Dashboard */}
                <button
                  onClick={handleExitPOS}
                  className="flex-1 flex items-center justify-center space-x-2 glass-input text-white border border-white/20 px-4 py-3 rounded-lg hover:bg-white/10 transition-colors font-semibold text-base"
                >
                  <LogOut className="h-5 w-5" />
                  <span>Salir del POS</span>
                </button>
              </div>
            </>
          ) : (
            <>
              {/* Mientras imprime, mostrar mensaje de estado grande y visible */}
              <div className="flex flex-col items-center justify-center gap-3 py-6">
                <Loader2 className="h-8 w-8 animate-spin text-emerald-300 brightness-125" />
                <span className="text-base text-white font-medium">🖨️ Imprimiendo factura, por favor espere...</span>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
