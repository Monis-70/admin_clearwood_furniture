'use client';

import { PermissionNotice } from '@/components/patterns/states';
import { searchRoutes } from '@/lib/api/routes/search';
import { usePermissions } from '@/lib/permissions/use-permissions';

/** Every search screen needs what search insights need: `catalog.product.update`. */
export function SearchGuard({ area, children }: { area: string; children: React.ReactNode }) {
  const { canCall } = usePermissions();
  if (!canCall(searchRoutes.analytics))
    return <PermissionNotice area={area} all={['catalog.product.update']} />;
  return <>{children}</>;
}
