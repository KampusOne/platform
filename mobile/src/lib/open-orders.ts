type BuyerOrder = {
  id: string;
  status: string;
  fulfilment_mode: string;
  total_kobo: number;
  vendor_name: string;
  created_at: string;
  updated_at?: string;
};
export type OrderPage = { orders: BuyerOrder[]; hasMore: boolean };

const active = new Set(['PENDING_PAYMENT', 'PAID', 'ACCEPTED', 'READY', 'IN_DELIVERY']);

// The original purchases endpoint includes delivery codes. Never copy those into a
// badge, cache, or list. Order detail fetches the authorized code only when opened.
export function purchasePage(payload: unknown, page = 1) {
  if (!payload || typeof payload !== 'object' || !('orders' in payload) || !Array.isArray(payload.orders))
    throw Error('Order tracking is unavailable.');
  const orders: BuyerOrder[] = [];
  for (const row of payload.orders) {
    if (!row || typeof row.status !== 'string' || typeof row.id !== 'string')
      throw Error('Order tracking is unavailable.');
    if (!active.has(row.status)) continue;
    if (!Number.isSafeInteger(Number(row.total_kobo)) || row.total_kobo == null)
      throw Error('The order amount could not be verified.');
    orders.push({ id: row.id, status: row.status, total_kobo: Number(row.total_kobo),
      vendor_name: row.vendor_name ?? 'Store', created_at: row.created_at, fulfilment_mode: row.fulfilment_mode ?? 'RIDER' });
  }
  orders.sort((a,b) => Number(a.status === 'PENDING_PAYMENT') - Number(b.status === 'PENDING_PAYMENT'));
  return { count: orders.length, orders: orders.slice(20 * (page - 1), 20 * page), hasMore: orders.length > 20 * page };
}
