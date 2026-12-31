/**
 * Ticket térmico 88mm. La generación del HTML queda separada de la impresión.
 * El logo va embebido para que la copia no dependa de /logo_factura.png.
 */

import { RECEIPT_LOGO_DATA_URI } from './receiptLogoDataUri';
import {
  RECEIPT_COPY_CSP,
  escapeHtml,
  sanitizeReceiptHtml,
} from './receiptHtml';

export interface InvoiceSaleItem {
  id: string;
  name: string;
  sku?: string;
  price: number;
  quantity: number;
  imei?: string;
}

export interface InvoiceSaleData {
  invoice_number: string;
  customer: string;
  customer_id: string | null;
  items: InvoiceSaleItem[];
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
}

export interface BuildInvoiceHtmlOptions {
  logoDataUri?: string;
}

const formatBs = (amount: number): string => amount.toFixed(2);

export const buildInvoiceHtml = (
  saleData: InvoiceSaleData,
  _taxRate?: number,
  receiptFooter?: string,
  options?: BuildInvoiceHtmlOptions
): string => {
  const logoSrc = options?.logoDataUri || RECEIPT_LOGO_DATA_URI;
  const footer = escapeHtml(receiptFooter || '¡Gracias por su compra!');
  const saleDate = new Date(saleData.sale_date);
  const dateText = Number.isNaN(saleDate.getTime())
    ? ''
    : saleDate.toLocaleDateString('es-VE');
  const timeText = Number.isNaN(saleDate.getTime())
    ? ''
    : saleDate.toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit' });

  const itemsHtml = saleData.items
    .map((item) => {
      const unitBs = formatBs(item.price * saleData.bcv_rate);
      const lineBs = formatBs(item.price * item.quantity * saleData.bcv_rate);
      const imeiHtml = item.imei
        ? `<div class="item-imei" style="font-size: 12px; color: #666; margin: 2px 0;">IMEI: ${escapeHtml(item.imei)}</div>`
        : '';
      return `
          <div class="item">
            <div class="item-name">${escapeHtml(item.name)}</div>
            ${imeiHtml}
            <div class="item-line">
              <span>${escapeHtml(item.quantity)} x Bs ${unitBs}</span>
              <span>Bs ${lineBs}</span>
            </div>
          </div>`;
    })
    .join('');

  return `<!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <meta http-equiv="Content-Security-Policy" content="${RECEIPT_COPY_CSP}">
      <title>Factura ${escapeHtml(saleData.invoice_number)}</title>
      <style>
        @media print {
          @page {
            size: 88mm auto;
            margin: 3mm;
          }
          body {
            margin: 0;
            padding: 0;
            background: white;
            color: black;
          }
          * {
            color: black !important;
            background: transparent !important;
          }
        }
        
        body {
          font-family: 'Lucida Console', 'Consolas', 'Monaco', 'Courier New', monospace;
          font-size: 16px;
          font-weight: normal;
          line-height: 1.1;
          width: 88mm;
          margin: 0;
          padding: 0.5mm;
          background: white;
          color: black;
        }
        
        * {
          color: black !important;
          font-weight: normal !important;
        }
        
        .header {
          text-align: center;
          border-bottom: 1px dashed #000;
          padding-bottom: 0.5mm;
          margin-bottom: 0.5mm;
        }
        
        .logo {
          width: 35mm;
          height: auto;
          margin-bottom: 0.5mm;
          display: block;
          margin-left: auto;
          margin-right: auto;
        }
        
        .tax-id {
          font-size: 12px;
          font-weight: normal;
          margin-bottom: 0.3mm;
          color: #333;
        }
        
        .company-name {
          font-size: 12px;
          font-weight: normal;
          margin-bottom: 0.3mm;
          color: #000;
        }
        
        .store-name {
          font-size: 14px;
          font-weight: normal;
          margin-bottom: 1mm;
          text-align: center;
          color: #666;
        }
        
        .fiscal-address {
          font-size: 12px;
          font-weight: normal;
          margin-bottom: 0.3mm;
          text-align: center;
          color: #333;
        }
        
        .fiscal-phone {
          font-size: 12px;
          font-weight: normal;
          margin-bottom: 0.3mm;
          text-align: center;
          color: #333;
        }
        
        .fiscal-email {
          font-size: 12px;
          font-weight: normal;
          margin-bottom: 0.5mm;
          text-align: center;
          color: #333;
        }
        
        .invoice-number {
          font-size: 14px;
          font-weight: normal;
          margin-bottom: 0.5mm;
          text-align: center;
        }
        
        .separator {
          border-top: 1px dashed #000;
          margin: 1.5mm 0;
        }
        
        .header-details {
          display: flex;
          justify-content: space-between;
          font-size: 14px;
          font-weight: normal;
          margin-bottom: 1mm;
        }
        
        .customer-info {
          text-align: left;
          color: black;
        }
        
        .invoice-info {
          text-align: right;
          color: black;
        }
        
        .items {
          margin: 2mm 0;
        }
        
        .item {
          margin: 1mm 0;
          padding: 0.5mm 0;
          border-bottom: 1px dotted #ccc;
        }
        
        .item-name {
          font-weight: normal;
          font-size: 14px;
          margin-bottom: 0.8mm;
        }
        
        .item-details {
          font-size: 14px;
          font-weight: normal;
          color: black;
          margin-bottom: 1.5mm;
        }
        
        .item-line {
          display: flex;
          justify-content: space-between;
          font-size: 14px;
          font-weight: normal;
          margin: 0.8mm 0;
        }
        
        .totals {
          margin: 2mm 0;
          padding: 1mm 0;
          border-top: 1px dashed #000;
        }
        
        .total-line {
          display: flex;
          justify-content: space-between;
          font-size: 14px;
          font-weight: normal;
          margin: 1mm 0;
        }
        
        .total-final {
          font-weight: normal;
          font-size: 14px;
          border-top: 1px solid #000;
          padding-top: 1mm;
          margin-top: 1.5mm;
        }
        
        .footer {
          text-align: center;
          margin-top: 2mm;
          padding-top: 1mm;
          border-top: 1px dashed #000;
          font-size: 14px;
          font-weight: normal;
          white-space: pre-line;
        }
        
        .warranty-text {
          font-size: 9px;
          line-height: 1.3;
          text-align: left;
          margin-top: 2mm;
          padding-top: 1mm;
          border-top: 1px dotted #ccc;
          color: #333;
        }
        
        .warranty-title {
          font-weight: normal;
          font-size: 10px;
          margin-bottom: 0.5mm;
          text-align: center;
        }
        
        .warranty-item {
          margin: 0.3mm 0;
          padding-left: 2mm;
        }
      </style>
    </head>
    <body>
      <div class="header">
        <img src="${logoSrc}" alt="Logo" class="logo" />
        
        ${saleData.store_info?.tax_id ? `<div class="tax-id">RIF: ${escapeHtml(saleData.store_info.tax_id)}</div>` : ''}
        <div class="company-name">${escapeHtml(saleData.store_info?.business_name || 'PUNTO DE ENTREGA')}</div>
        ${saleData.store_info?.fiscal_address ? `<div class="fiscal-address">${escapeHtml(saleData.store_info.fiscal_address)}</div>` : ''}
        ${saleData.store_info?.phone_fiscal ? `<div class="fiscal-phone">Tel: ${escapeHtml(saleData.store_info.phone_fiscal)}</div>` : ''}
        ${saleData.store_info?.email_fiscal ? `<div class="fiscal-email">Email: ${escapeHtml(saleData.store_info.email_fiscal)}</div>` : ''}
        
        <div class="separator"></div>
        
        <div class="invoice-number">NOTA DE ENTREGA </div>
        
        <div class="header-details">
          <div class="customer-info">
          <div>${escapeHtml(saleData.invoice_number)}</div>
            ${saleData.customer_id ? `<div>Cédula: ${escapeHtml(saleData.customer_id)}</div>` : ''}
            <div>Cliente: ${escapeHtml(saleData.customer)}</div>
          </div>
          <div class="invoice-info">
            <div>Fecha: ${escapeHtml(dateText)}</div>
            <div>Hora: ${escapeHtml(timeText)}</div>
            <div>Cajero: ${escapeHtml(saleData.cashier_name || 'Sistema')}</div>
          </div>
        </div>
      </div>
      
      <div class="items">
        ${itemsHtml}
      </div>
      
      <div class="totals">
        <div class="total-line">
          <span>Subtotal:</span>
          <span>Bs ${formatBs(saleData.subtotal_usd * saleData.bcv_rate)}</span>
        </div>
        <div class="total-line total-final">
          <span>TOTAL:</span>
          <span>Bs ${formatBs(saleData.total_bs)}</span>
        </div>
      </div>
      
      <div class="footer">
        <div>${footer}</div>
      </div>
      
      <div class="warranty-text">
        <div class="warranty-title">Garantía</div>
        <div class="warranty-item">- Duración: 1 año (solo por defectos de fábrica).</div>
        <div class="warranty-item">- Cambio inmediato: Aplica solo durante los primeros 7 días, previa revisión técnica.</div>
        <div class="warranty-item">- Servicio técnico (Reparación): Aplica después de los 7 días (ya no hay cambio inmediato).</div>
        <div class="warranty-item">- Tiempo de diagnóstico: Máximo 15 días hábiles.</div>
        <div class="warranty-item">- Exclusiones (No cubre): Pantalla, batería, cámara, pin de carga y accesorios.</div>
      </div>
    </body>
    </html>`;
};

export const printInvoiceHtml = (html: string): void => {
  const safeHtml = sanitizeReceiptHtml(html);
  const printFrame = document.createElement('iframe');
  printFrame.setAttribute('sandbox', 'allow-same-origin allow-modals');
  printFrame.style.position = 'absolute';
  printFrame.style.left = '-9999px';
  printFrame.style.top = '-9999px';
  printFrame.style.width = '88mm';
  printFrame.style.height = 'auto';
  printFrame.style.border = 'none';

  document.body.appendChild(printFrame);

  printFrame.contentDocument?.write(safeHtml);
  printFrame.contentDocument?.close();

  printFrame.onload = () => {
    setTimeout(() => {
      try {
        printFrame.contentWindow?.print();
        setTimeout(() => {
          document.body.removeChild(printFrame);
        }, 1000);
      } catch (error) {
        console.error('Error al imprimir:', error);
        const printWindow = window.open('', '_blank', 'width=400,height=800');
        if (printWindow) {
          printWindow.document.write(safeHtml);
          printWindow.document.close();
          printWindow.onload = () => {
            setTimeout(() => {
              printWindow.print();
              printWindow.close();
            }, 250);
          };
        }
        document.body.removeChild(printFrame);
      }
    }, 250);
  };
};

export const printInvoice = (
  saleData: InvoiceSaleData,
  taxRate?: number,
  receiptFooter?: string
) => {
  console.log('🖨️ printInvoice - Iniciando impresión de factura:', saleData.invoice_number);
  printInvoiceHtml(buildInvoiceHtml(saleData, taxRate, receiptFooter));
};
