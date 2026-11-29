'use server';

import { HttpTypes } from '@medusajs/types';

import { SellerDTO } from '@mercurjs/types';

import { sdk } from '../client';
import medusaError from '../helpers/medusa-error';
import { getAuthHeaders, getCacheOptions } from './cookies';

// Legacy returns endpoints remain on the existing authorized SDK route.
export type StorefrontOrderGroup = {
  id: string;
  display_id: number;
  created_at: string;
  orders: Array<HttpTypes.StoreOrder & { seller?: SellerDTO }>;
  total?: number | null;
  currency_code?: string | null;
};

export type ReturnableStoreOrder = HttpTypes.StoreOrder & {
  seller: SellerDTO;
  order_group: { id: string };
};

// Current return-request view contract of the existing Mercur store endpoint.
// This is a declared response shape, not runtime acceptance evidence.
export type StorefrontReturnRequest = {
  id: string;
  status: string;
  line_items: Array<{
    line_item_id: string;
    reason_id?: string | null;
    created_at: string;
  }>;
  order: HttpTypes.StoreOrder & {
    seller: SellerDTO;
    items: HttpTypes.StoreOrderLineItem[];
  };
};

// #178 (IR-20): The `returnRequest` and `shippingOptions.return` store endpoints are
// implemented by Mercur Core but are not yet represented in the generated TypeScript
// route declarations (packages/api/.mercur/routes.d.ts). The types below are intentionally
// narrow — they describe only the exact call shapes used in this file, not a generic escape hatch.
//
// When Mercur adds official typings for these routes, replace StoreReturnRequestRoute and
// StoreShippingOptionsReturnRoute with the generated route types and remove these declarations.
//
// Runtime authorization: all calls include `getAuthHeaders()` — backend enforces JWT auth.

/** Narrow type for the untyped Mercur `store.returnRequest` endpoint. */
type StoreReturnRequestRoute = {
  query: <T>(params: { fields?: string; fetchOptions?: RequestInit & { cache?: RequestCache } }) => Promise<T>;
  mutate: <T>(body: Record<string, unknown> & { fetchOptions?: RequestInit }) => Promise<T>;
};

/** Narrow type for the untyped Mercur `store.shippingOptions.return` endpoint. */
type StoreShippingOptionsReturnRoute = {
  query: <T>(params: { order_id: string; fetchOptions?: RequestInit & { cache?: RequestCache } }) => Promise<T>;
};

const storeReturnRequest = (sdk.store as unknown as { returnRequest: StoreReturnRequestRoute }).returnRequest;
const storeShippingOptionsReturn = (sdk.store as unknown as { shippingOptions: { return: StoreShippingOptionsReturnRoute } }).shippingOptions.return;

export const retrieveOrderGroup = async (id: string) => {
  // The Mercur SDK `$id.query` builder requires a path-parameter object that TypeScript
  // cannot infer from the generic `query` overload — `as never` is a SDK builder pattern,
  // not a runtime type bypass. The response shape is narrowed by the explicit return cast.
  return (
    sdk.store.orderGroups.$id.query({
      $id: id,
      fetchOptions: {
        headers: { ...(await getAuthHeaders()) },
        cache: 'no-cache'
      }
    } as never) as unknown as Promise<{ order_group: StorefrontOrderGroup }>
  )
    .then(({ order_group }) => order_group)
    .catch(err => medusaError(err));
};

export const retrieveOrder = async (
  id: string,
  options?: {
    /**
     * B-03 (OWASP #377): Set true to bypass Next.js cache and always fetch fresh data.
     * Use on the order confirmation page so payment status is current immediately after checkout.
     */
    noCache?: boolean
  }
) => {
  const next = {
    ...(await getCacheOptions('orders'))
  };

  // Same SDK builder `as never` pattern as retrieveOrderGroup — not a runtime type bypass.
  return (
    sdk.store.orders.$id.query({
      $id: id,
      fields:
        '*payment_collections.payments,*items,*items.metadata,*items.variant,*items.product,*seller,*order_group',
      fetchOptions: {
        headers: { ...(await getAuthHeaders()) },
        next,
        cache: options?.noCache ? 'no-cache' : 'force-cache'
      }
    } as never) as unknown as Promise<{
      order: ReturnableStoreOrder
    }>
  )
    .then(({ order }) => order)
    .catch(err => medusaError(err));
};

export const createReturnRequest = async (data: Record<string, unknown>) => {
  const response = await storeReturnRequest
    .mutate<{ order_return_request: { id: string } }>({
      ...data,
      fetchOptions: { headers: { ...(await getAuthHeaders()) } }
    })
    .catch(err => medusaError(err));

  return response;
};

export const getReturns = async () => {
  return storeReturnRequest
    .query<{
      order_return_requests: StorefrontReturnRequest[];
    }>({
      fields: '*line_items.reason_id',
      fetchOptions: {
        headers: { ...(await getAuthHeaders()) },
        cache: 'force-cache'
      }
    })
    .then(res => res)
    .catch(err => medusaError(err));
};

export const retriveReturnMethods = async (order_id: string) => {
  return storeShippingOptionsReturn
    .query<{ shipping_options: Array<Record<string, unknown>> }>({
      order_id,
      fetchOptions: {
        headers: { ...(await getAuthHeaders()) },
        cache: 'no-cache'
      }
    })
    .then(({ shipping_options }) => shipping_options)
    .catch(() => []);
};

/** Storefront order list item with Mercur seller and order-group fields. */
export type StorefrontListOrder = HttpTypes.StoreOrder & {
  seller: { id: string; name: string };
  order_group: { id: string; created_at: string; display_id: number };
};

export const listOrders = async (
  limit: number = 10,
  offset: number = 0,
  filters?: Record<string, unknown>
): Promise<StorefrontListOrder[]> => {
  const next = {
    ...(await getCacheOptions('orders'))
  };

  // The Mercur SDK `orders.query` builder requires `as never` for the extended
  // fields parameter — SDK builder pattern, not a runtime type bypass.
  // Explicit Promise return type above ensures callers receive a typed array.
  const result = await (
    sdk.store.orders.query({
      limit,
      offset,
      order: '-created_at',
      fields:
        '*items,+items.metadata,*items.variant,*items.product,*seller,*order_group,shipping_total,total,created_at',
      ...filters,
      fetchOptions: {
        headers: { ...(await getAuthHeaders()) },
        next,
        cache: 'no-cache'
      }
    } as never) as unknown as Promise<{
      orders: StorefrontListOrder[];
    }>
  ).catch(err => medusaError(err));

  return (result as { orders: StorefrontListOrder[] }).orders.filter(order => order.order_group);
};

export const createTransferRequest = async (
  state: {
    success: boolean;
    error: string | null;
    order: HttpTypes.StoreOrder | null;
  },
  formData: FormData
): Promise<{
  success: boolean;
  error: string | null;
  order: HttpTypes.StoreOrder | null;
}> => {
  const id = formData.get('order_id') as string;

  if (!id) {
    return { success: false, error: 'Order ID is required', order: null };
  }

  const headers = { ...(await getAuthHeaders()) };

  return await (
    sdk.store.orders.$id.transfer.request.mutate({
      $id: id,
      fetchOptions: { headers }
    } as never) as unknown as Promise<{ order: HttpTypes.StoreOrder }>
  )
    .then(({ order }) => ({ success: true, error: null, order }))
    .catch(err => ({ success: false, error: err.message, order: null }));
};

export const acceptTransferRequest = async (id: string, token: string) => {
  const headers = { ...(await getAuthHeaders()) };

  return await (
    sdk.store.orders.$id.transfer.accept.mutate({
      $id: id,
      token,
      fetchOptions: { headers }
    } as never) as unknown as Promise<{ order: HttpTypes.StoreOrder }>
  )
    .then(({ order }) => ({ success: true, error: null, order }))
    .catch(err => ({ success: false, error: err.message, order: null }));
};

export const declineTransferRequest = async (id: string, token: string) => {
  const headers = { ...(await getAuthHeaders()) };

  return await (
    sdk.store.orders.$id.transfer.decline.mutate({
      $id: id,
      token,
      fetchOptions: { headers }
    } as never) as unknown as Promise<{ order: HttpTypes.StoreOrder }>
  )
    .then(({ order }) => ({ success: true, error: null, order }))
    .catch(err => ({ success: false, error: err.message, order: null }));
};

export const retrieveReturnReasons = async () => {
  return (
    sdk.store.returnReasons.query({
      fetchOptions: {
        headers: { ...(await getAuthHeaders()) },
        cache: 'force-cache'
      }
    } as never) as unknown as Promise<{
      return_reasons: Array<HttpTypes.StoreReturnReason>;
    }>
  )
    .then(({ return_reasons }) => return_reasons)
    .catch(err => medusaError(err));
};
