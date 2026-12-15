'use client';

import { SellerDTO } from '@mercurjs/types';

/**
 * External TalkJS chat is disabled by Product Owner decision (#161, #211).
 * Props remain for call-site compatibility; the component renders nothing.
 */
type ChatProps = {
  user: import('@medusajs/types').HttpTypes.StoreCustomer | null;
  seller: SellerDTO;
  buttonClassNames?: string;
  icon?: boolean;
  product?: import('@medusajs/types').HttpTypes.StoreProduct;
  subject?: string;
  order_id?: string;
  variant?: 'tonal' | 'filled';
  buttonSize?: 'small' | 'large';
};

export const Chat = (_props: ChatProps): null => {
  void _props;
  return null;
};
