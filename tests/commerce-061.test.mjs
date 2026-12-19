import assert from 'node:assert/strict';
import test from 'node:test';
import {purchasePage} from '../mobile/src/lib/open-orders.ts';

const order = (id,status) => ({id:String(id),status,total_kobo:'10000',created_at:'2026-12-19',vendor_name:'Ada',delivery_code:'private',pickup_code:'private'});
test('the legacy purchases endpoint distinguishes empty, completed and invalid data',()=>{
  assert.deepEqual(purchasePage({orders:[]}),{orders:[],count:0,hasMore:false});
  assert.equal(purchasePage({orders:['DELIVERED','REFUNDED','FAILED','CANCELLED'].map((status,i)=>order(i,status))}).count,0);
  for(const invalid of [null,{}, {orders:null},{orders:[null]},{orders:[{id:'a',status:'PAID'}]}]) assert.throws(()=>purchasePage(invalid));
});
test('order fallback keeps the badge and page in sync without leaking delivery codes',()=>{
  const orders=[order(0,'PENDING_PAYMENT'),...Array.from({length:20},(_,i)=>order(i+1,['PAID','ACCEPTED','READY','IN_DELIVERY'][i%4])),order(22,'DELIVERED')];
  const first=purchasePage({orders});
  assert.equal(first.count,21);
  assert.equal(first.orders.length,20);
  assert.equal(first.hasMore,true);
  assert.doesNotMatch(JSON.stringify(first),/private/);
  assert.equal(first.orders[0].total_kobo,10000);
  const second=purchasePage({orders},2);
  assert.equal(second.orders[0].id,'0');
  assert.equal(second.orders.length,1);
  assert.equal(second.hasMore,false);
});
