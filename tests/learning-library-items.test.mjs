import test from 'node:test';
import assert from 'node:assert/strict';
import {libraryGroups} from '../mobile/src/lib/learning-library-items.ts';
const bookmark=(id,type='VIDEO')=>({id,title:id,resource_type:type});
const purchase=(id,resource_id,status='PAID',can_access_resource=true,type='VIDEO')=>({id,resource_id,status,can_access_resource,title:resource_id,resource_type:type});
test('a paid bookmarked material appears once and retains the bookmark status',()=>{
 const groups=libraryGroups([bookmark('one'),bookmark('two','PDF')],[purchase('p1','one'),purchase('p2','one'),purchase('p3','three','PAID',true,'AUDIOBOOK')]);
 assert.deepEqual(groups.purchased.map(p=>p.resource_id),['one','three']);assert.equal(groups.purchased[0].bookmarked,true);assert.deepEqual(groups.bookmarked.map(b=>b.id),['two']);
});
test('pending, disputed and inaccessible older purchases do not unlock a bookmarked item',()=>{
 const groups=libraryGroups([bookmark('one'),bookmark('two'),bookmark('three')],[purchase('p1','one','PENDING_PAYMENT',false),purchase('p2','two','DISPUTED',false),purchase('p3','three','PAID',false)]);
 assert.equal(groups.purchased.length,0);assert.equal(groups.bookmarked.length,3);
});
test('removing a bookmark never removes a purchased resource',()=>{
 const paid=purchase('p1','one');assert.equal(libraryGroups([], [paid]).purchased[0].bookmarked,false);
});
