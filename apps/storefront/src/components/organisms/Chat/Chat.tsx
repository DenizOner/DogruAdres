'use client';

import { HttpTypes } from '@medusajs/types';
import { SellerDTO } from '@mercurjs/types';

/**
 * External TalkJS chat is disabled by Product Owner decision (#161, #211).
 */
export const Chat = (_props: {
  user: HttpTypes.StoreCustomer | null;
  seller: SellerDTO;
  buttonClassNames?: string;
  icon?: boolean;
  product?: HttpTypes.StoreProduct;
  subject?: string;
  order_id?: string;
  variant?: 'tonal' | 'filled';
  buttonSize?: 'small' | 'large';
}): null => {
  return null;
};
