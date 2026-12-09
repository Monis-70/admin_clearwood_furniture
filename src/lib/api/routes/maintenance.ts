import { endpoint, requires } from '../endpoint';

export const maintenanceRoutes = {
  storageReport: endpoint('GET', '/admin/media/gc', {
    access: requires('media.asset.delete'),
    long: true,
  }),
} as const;
