import type { NdrRecordDto, ShipmentDto } from '@shared/types/fulfilment';

type Item = ShipmentDto['items'][number];
type Event = ShipmentDto['events'][number];

/**
 * A shipment as the admin shipment routes send it. At the pinned backend they answer
 * `shipmentService.toDto`, not the shared `ShipmentDto`: the package is flat (`weightGrams`,
 * `packageCount`, `packagingType`), the courier is `courierName`, and there is no order number, nor
 * ids on items and events. The fake API answers the shared shape. Both are read here (backend ask:
 * answer `ShipmentDto`), so a screen never meets an undefined package.
 */
type ShipmentWire = Omit<Partial<ShipmentDto>, 'items' | 'events'> &
  Pick<ShipmentDto, 'shipmentNumber'> & {
    courierName?: string | null;
    weightGrams?: number | null;
    packageCount?: number | null;
    packagingType?: ShipmentDto['package']['packagingType'] | null;
    items?: (Omit<Item, 'id'> & { id?: string })[];
    events?: (Omit<Event, 'id'> & { id?: string })[];
  };

/** One shipment in the shared shape; `orderNumber` fills in what the backend leaves out. */
export function readShipment(raw: unknown, orderNumber?: string): ShipmentDto {
  const wire = raw as ShipmentWire;
  const flat = {
    weightGrams: wire.weightGrams ?? 0,
    lengthMm: 0,
    widthMm: 0,
    heightMm: 0,
    packageCount: wire.packageCount ?? 1,
    packagingType: wire.packagingType ?? 'BOX',
    declaredValuePaise: 0,
  } satisfies ShipmentDto['package'];
  return {
    ...(wire as ShipmentDto),
    orderNumber: wire.orderNumber ?? orderNumber ?? '',
    providerCourierName: wire.providerCourierName ?? wire.courierName ?? null,
    package: wire.package ?? flat,
    items: (wire.items ?? []).map((item) => ({
      ...item,
      id: item.id ?? `${wire.shipmentNumber}:${item.orderItemId}`,
    })),
    events: (wire.events ?? []).map((event, index) => ({
      ...event,
      id: event.id ?? `${wire.shipmentNumber}:${index}`,
    })),
  };
}

/** A delivery problem as the screens read it: the order by number when known, else by id. */
export interface NdrRow extends Omit<NdrRecordDto, 'orderNumber' | 'orderId'> {
  orderNumber: string | null;
  orderId: string | null;
}

/**
 * A delivery problem as `GET /admin/ndr` sends it. At the pinned backend the row nests its parcel
 * (`shipment: { shipmentNumber, awbNumber, orderId }`) and carries no order number, unlike the
 * shared `NdrRecordDto` (backend ask: answer `NdrRecordDto`). Both are read here.
 */
type NdrWire = Omit<NdrRecordDto, 'shipmentNumber' | 'orderNumber' | 'awbNumber'> & {
  shipmentNumber?: string;
  orderNumber?: string | null;
  awbNumber?: string | null;
  shipment?: { shipmentNumber: string; awbNumber: string | null; orderId: string } | null;
};

export function readNdr(raw: unknown): NdrRow {
  const { shipment, ...wire } = raw as NdrWire;
  return {
    ...wire,
    shipmentNumber: wire.shipmentNumber ?? shipment?.shipmentNumber ?? '',
    awbNumber: wire.awbNumber ?? shipment?.awbNumber ?? null,
    orderNumber: wire.orderNumber ?? null,
    orderId: shipment?.orderId ?? null,
  };
}
