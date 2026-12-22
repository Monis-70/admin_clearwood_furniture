import type { CodPayoutMethod, RefundReason } from '@shared/enums';
import type { CodCollectedInput, PaymentSettingsInput } from '@shared/schemas/order';
import type { NotificationLogDto, OrderDocumentDto, ShipmentDto } from '@shared/types/fulfilment';
import type {
  AdminOrderDetailDto,
  AdminOrderRowDto,
  CodCollectionDto,
  LedgerCheckDto,
  PaymentAttentionDto,
  PaymentSettingsDto,
  ReconciliationReportDto,
} from '@shared/types/order';

import { apiDownload, apiPage, apiRequest, type Page } from '@/lib/api/client';
import { registerErrorRules } from '@/lib/api/error-messages';
import { ordersRoutes } from '@/lib/api/routes/orders';
import { paymentsRoutes } from '@/lib/api/routes/payments';
import { refundsRoutes } from '@/lib/api/routes/refunds';
import { shipmentsRoutes } from '@/lib/api/routes/shipments';

import { ORDER_MONEY_ERRORS, ORDER_PART_C_ERRORS, PARCEL_ERRORS } from './error-words';
import { readNdr, readShipment, type NdrRow } from './shipment-wire';

// Every orders screen and dialog reads through this module, so its refusals have words there.
registerErrorRules(ORDER_MONEY_ERRORS);
registerErrorRules(PARCEL_ERRORS);
registerErrorRules(ORDER_PART_C_ERRORS);

export interface OrderListQuery {
  page: number;
  limit: number;
  sort?: string;
  order: 'asc' | 'desc';
  q?: string;
  status?: string;
  paymentStatus?: string;
  customerId?: string;
  from?: string;
  to?: string;
}

export interface ShipmentListQuery {
  page: number;
  limit: number;
  sort?: string;
  order: 'asc' | 'desc';
  q?: string;
  status?: string;
  orderNumber?: string;
}

export interface SimpleQuery {
  page: number;
  limit: number;
  [key: string]: string | number | undefined;
}

/**
 * One line of `remaining` in `GET /admin/orders/{orderNumber}/shipments`. The shared contracts type
 * that body as "any object", so this follows `shipmentService.remainingQuantities()` at the pinned
 * backend: `shipped` counts every parcel that is not cancelled (packed ones too), and `remaining` is
 * what the server will still accept in a new shipment.
 */
export interface ShipmentRemainingLine {
  orderItemId: string;
  sku: string;
  productName: string;
  variantName: string | null;
  ordered: number;
  cancelled: number;
  /** A-078: units a live refund took off the shipping before a parcel held them. */
  withdrawn: number;
  shipped: number;
  remaining: number;
}

export interface OrderShipments {
  shipments: ShipmentDto[];
  remaining: ShipmentRemainingLine[];
}

export interface InvoiceIssued {
  type: string;
  documentNumber: string;
  totalPaise?: number;
  taxPaise?: number;
  issuedAt: string;
}

export interface ReportTotals {
  kind: string;
  rowCount: number;
  totals: Record<string, number>;
}

/** What the admin sends to preview or ask for a refund (`refundRequestSchema`, without Route options). */
export interface RefundRequestBody {
  lines: { orderItemId: string; qty: number }[];
  reason: RefundReason;
  note?: string;
  includeShipping?: boolean;
}

/**
 * `POST /admin/orders/{orderNumber}/refunds/preview`. The shared contracts type its body as any
 * object, so this follows `refundService.preview()` (RefundPreview, refundCalculator.ts) at the
 * pinned backend. Every figure is the API's; the admin shows them as they come.
 */
export interface RefundPreview {
  computation: {
    lines: { orderItemId: string; sku: string; qty: number; amountPaise: number }[];
    goodsPaise: number;
    /** All tax going back: the lines' and the delivery charge's. */
    taxPaise: number;
    /** The delivery charge going back, before its tax. */
    shippingPaise: number;
    shippingCgstPaise: number;
    shippingSgstPaise: number;
    shippingIgstPaise: number;
    roundingPaise: number;
    totalPaise: number;
    isFullRefund: boolean;
  };
  canExecute: boolean;
  blockedReason: string | null;
}

/** The refund as a refund route stores it; the admin reads these fields and re-reads the order. */
export interface RefundRecorded {
  id: string;
  refundNumber: string;
  amountPaise: number;
  status: string;
}

type Body = Record<string, unknown>;

export const orderKeys = {
  all: ['orders'] as const,
  list: (query: OrderListQuery) => [...orderKeys.all, 'list', query] as const,
  detail: (id: string) => [...orderKeys.all, 'detail', id] as const,
  ledger: (id: string) => [...orderKeys.all, 'ledger', id] as const,
  shipmentsFor: (orderNumber: string) => [...orderKeys.all, 'shipments', orderNumber] as const,
  documents: (orderNumber: string) => [...orderKeys.all, 'documents', orderNumber] as const,
  shipments: (query: ShipmentListQuery) => [...orderKeys.all, 'shipment-list', query] as const,
  shipment: (n: string) => [...orderKeys.all, 'shipment', n] as const,
  ndr: (query: SimpleQuery) => [...orderKeys.all, 'ndr', query] as const,
  notifications: (query: SimpleQuery) => [...orderKeys.all, 'notifications', query] as const,
  attention: () => [...orderKeys.all, 'attention'] as const,
  paymentSettings: () => [...orderKeys.all, 'payment-settings'] as const,
  refundPreview: (orderNumber: string, body: RefundRequestBody) =>
    [...orderKeys.all, 'refund-preview', orderNumber, body] as const,
};

export const attentionApi = {
  /** `GET /admin/payments/attention` (BC-40): every entry carries its kind, order and reason. */
  async get(signal?: AbortSignal) {
    return (await apiRequest(paymentsRoutes.attention, { signal })).data as PaymentAttentionDto;
  },
  /** `POST /admin/orders/reconcile`: the worker's sweep, run now; its report as the API sends it. */
  async reconcile() {
    return (await apiRequest(ordersRoutes.reconcile, { body: {} })).data as ReconciliationReportDto;
  },
};

/** `GET`/`PUT /admin/payments/settings` (A-037): every field is in effect at checkout. */
export const paymentSettingsApi = {
  async get(signal?: AbortSignal) {
    return (await apiRequest(paymentsRoutes.settings, { signal })).data as PaymentSettingsDto;
  },
  async update(body: PaymentSettingsInput) {
    return (await apiRequest(paymentsRoutes.updateSettings, { body })).data as PaymentSettingsDto;
  },
};

export const ordersApi = {
  list(query: OrderListQuery, signal?: AbortSignal): Promise<Page<AdminOrderRowDto>> {
    return apiPage<AdminOrderRowDto>(ordersRoutes.list, { query: { ...query }, signal });
  },
  async get(id: string, signal?: AbortSignal) {
    return (await apiRequest(ordersRoutes.get, { params: { id }, signal }))
      .data as AdminOrderDetailDto;
  },
  async ledgerCheck(id: string, signal?: AbortSignal) {
    return (await apiRequest(ordersRoutes.ledgerCheck, { params: { id }, signal }))
      .data as LedgerCheckDto;
  },
  async setStatus(id: string, body: { status: string; note?: string; isCustomerVisible: boolean }) {
    return (await apiRequest(ordersRoutes.setStatus, { params: { id }, body })).data as unknown;
  },
  async cancel(id: string, body: { reason: string; note?: string }) {
    return (await apiRequest(ordersRoutes.cancel, { params: { id }, body })).data as unknown;
  },
  async codCollected(id: string, body: CodCollectedInput, idempotencyKey: string) {
    return (await apiRequest(ordersRoutes.codCollected, { params: { id }, body, idempotencyKey }))
      .data as CodCollectionDto;
  },
  async refundPreview(orderNumber: string, body: RefundRequestBody, signal?: AbortSignal) {
    return (await apiRequest(ordersRoutes.refundPreview, { params: { orderNumber }, body, signal }))
      .data as RefundPreview;
  },
  async requestRefund(orderNumber: string, body: RefundRequestBody, idempotencyKey: string) {
    return (
      await apiRequest(ordersRoutes.requestRefund, {
        params: { orderNumber },
        body,
        idempotencyKey,
      })
    ).data as RefundRecorded;
  },
  async approveRefund(id: string) {
    return (await apiRequest(refundsRoutes.approve, { params: { id }, body: {} }))
      .data as RefundRecorded;
  },
  async payRefund(
    id: string,
    body: { payout: { method: CodPayoutMethod; reference: string }; note?: string },
    idempotencyKey: string,
  ) {
    return (await apiRequest(refundsRoutes.execute, { params: { id }, body, idempotencyKey }))
      .data as RefundRecorded;
  },
  async issueCreditNote(id: string, idempotencyKey: string) {
    return (await apiRequest(refundsRoutes.creditNote, { params: { id }, idempotencyKey }))
      .data as OrderDocumentDto;
  },
  async shipmentsFor(orderNumber: string, signal?: AbortSignal): Promise<OrderShipments> {
    const data = (await apiRequest(ordersRoutes.shipments, { params: { orderNumber }, signal }))
      .data as OrderShipments;
    return {
      ...data,
      shipments: data.shipments.map((shipment) => readShipment(shipment, orderNumber)),
    };
  },
  async createShipment(orderNumber: string, body: Body, idempotencyKey: string) {
    const created = await apiRequest(ordersRoutes.createShipment, {
      params: { orderNumber },
      body,
      idempotencyKey,
    });
    return readShipment(created.data, orderNumber);
  },
  async documents(orderNumber: string, signal?: AbortSignal) {
    return (await apiRequest(ordersRoutes.documents, { params: { orderNumber }, signal }))
      .data as OrderDocumentDto[];
  },
  async issueInvoice(orderNumber: string, idempotencyKey: string) {
    return (
      await apiRequest(ordersRoutes.issueInvoice, { params: { orderNumber }, idempotencyKey })
    ).data as InvoiceIssued;
  },
  download(documentNumber: string) {
    return apiDownload(ordersRoutes.downloadDocument, { params: { documentNumber } });
  },
  notificationLogs(query: SimpleQuery, signal?: AbortSignal): Promise<Page<NotificationLogDto>> {
    return apiPage<NotificationLogDto>(ordersRoutes.notificationLogs, {
      query: { ...query },
      signal,
    });
  },
  reportCsv(query: { kind: string; from: string; to: string }) {
    return apiDownload(ordersRoutes.report, { query: { ...query, format: 'csv' } });
  },
  async reportTotals(query: { kind: string; from: string; to: string }) {
    return (await apiRequest(ordersRoutes.report, { query: { ...query, format: 'json' } }))
      .data as ReportTotals;
  },
};

export const shipmentsApi = {
  async list(query: ShipmentListQuery, signal?: AbortSignal): Promise<Page<ShipmentDto>> {
    const page = await apiPage<unknown>(shipmentsRoutes.list, { query: { ...query }, signal });
    return { ...page, items: page.items.map((shipment) => readShipment(shipment)) };
  },
  async get(shipmentNumber: string, signal?: AbortSignal) {
    return readShipment(
      (await apiRequest(shipmentsRoutes.get, { params: { shipmentNumber }, signal })).data,
    );
  },
  async assignAwb(shipmentNumber: string, body: Body, idempotencyKey: string) {
    return readShipment(
      (
        await apiRequest(shipmentsRoutes.assignAwb, {
          params: { shipmentNumber },
          body,
          idempotencyKey,
        })
      ).data,
    );
  },
  async cancel(shipmentNumber: string, body: { reason: string; force: boolean }) {
    return readShipment(
      (await apiRequest(shipmentsRoutes.cancel, { params: { shipmentNumber }, body })).data,
    );
  },
  async setStatus(shipmentNumber: string, body: Body) {
    return readShipment(
      (await apiRequest(shipmentsRoutes.setStatus, { params: { shipmentNumber }, body })).data,
    );
  },
  async ndr(query: SimpleQuery, signal?: AbortSignal): Promise<Page<NdrRow>> {
    const page = await apiPage<unknown>(shipmentsRoutes.ndr, { query: { ...query }, signal });
    return { ...page, items: page.items.map(readNdr) };
  },
  async ndrAction(id: string, body: Body) {
    return (await apiRequest(shipmentsRoutes.ndrAction, { params: { id }, body })).data as unknown;
  },
};

/** Saves a downloaded file under its server name. */
export async function saveDownload(
  download: Promise<{ blob: Blob; fileName: string | null }>,
  fallback: string,
) {
  const { blob, fileName } = await download;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName ?? fallback;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
