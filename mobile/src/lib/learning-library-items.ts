export type LibraryBookmark = { id: string; title: string; publisher_name?: string|null; resource_type: string };
export type LibraryPurchase = { id: string; resource_id: string; title: string; tutor_name?: string|null; resource_type:string; status:string; can_access_resource:boolean };

/** A bookmark is discovery intent, not an entitlement. Only server-confirmed
 * paid resources belong in the available purchase group. Never duplicate a card. */
export function libraryGroups(bookmarks: LibraryBookmark[], purchases: LibraryPurchase[]) {
  const saved = new Map(bookmarks.map(item=>[item.id,item]));
  const owned = new Map<string, LibraryPurchase & {bookmarked:boolean}>();
  for(const purchase of purchases) {
    if(purchase.status !== 'PAID' || purchase.can_access_resource !== true || !purchase.resource_id || owned.has(purchase.resource_id))continue;
    owned.set(purchase.resource_id, {...purchase,bookmarked:saved.has(purchase.resource_id)});
  }
  return {purchased:[...owned.values()],bookmarked:[...saved.values()].filter(item=>!owned.has(item.id))};
}
