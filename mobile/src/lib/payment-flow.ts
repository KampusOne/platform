export {validPaymentReference} from '../../../packages/contracts/src/payment-links';
export function paymentContinuation(payment: {resource_type:string;resource_id:string;material_id?:string}) {
  if(payment.resource_type==='STORE_ORDER')return {pathname:'/order-detail' as const,params:{id:payment.resource_id}};
  if(payment.resource_type==='TUTORIAL_PURCHASE' && payment.material_id)
    return {pathname:'/learning-viewer' as const,params:{id:payment.material_id}};
  if(payment.resource_type==='TUTORIAL_PURCHASE')return '/learning-library' as const;
  if(payment.resource_type==='KIRA_SUBSCRIPTION')return '/ai-subscription' as const;
  if(payment.resource_type==='RIDER_COMMISSION')return '/earnings' as const;
  return '/(tabs)/purchases' as const;
}

/** Map only the server-returned, confirmed and accessible purchase to its material. */
export function confirmedPurchaseMaterial(purchaseId:string, purchases: {id:string;status:string;resource_id:string;can_access_resource:boolean}[]) {
  const material=purchases.find(p=>p.id===purchaseId&&p.status==='PAID'&&p.can_access_resource===true);
  return material&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(material.resource_id)?material.resource_id:null;
}
