import {routeProgress} from './route-progress';
import type {CampusRouteResponse} from './map-response';
type Point=[number,number];

export type WalkSample={
  routes:CampusRouteResponse[];
  origin:Point;
  destinationId:string;
  furthest:number[];
  hits:number[];
  done:boolean;
};

/** Match a walk to a known alternate route on-device. Count forward movement
 * unique to that variant. Shared sections and repeated GPS fixes don't count. */
export function observeWalk(sample:WalkSample,live:Point,accuracy:number){
  if(sample.done||accuracy>20)return;
  const positions=sample.routes.map(route=>routeProgress(route,live));
  const near=positions.findIndex(p=>p.offPathMetres<=16);
  if(near>0&&positions.every((p,i)=>i===near||p.offPathMetres>=25)&&
      positions[near]!.progressMetres>=(sample.furthest[near]??0)+20){
    sample.furthest[near]=positions[near]!.progressMetres;
    sample.hits[near]=(sample.hits[near]??0)+1;
  }
  const finish=positions.findIndex(p=>p.offPathMetres<=20&&p.route&&p.route.distanceMetres<30);
  if(finish<0)return;
  sample.done=true;
  const confirmed=sample.routes.filter((r,i)=>r.voteKey&&(sample.hits[i]??0)>=2);
  if(confirmed.length===1)return confirmed[0]?.voteKey;
}
