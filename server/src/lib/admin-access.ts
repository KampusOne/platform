import { sql } from 'drizzle-orm';
import { database, firstRow } from './database';
import { AppError } from './errors';
import type { AuthenticatedUser, Bindings } from '../types';
export const ADMIN_PERMISSIONS = [
 'overview.view','universities.view','universities.manage','users.view','users.verify','users.manage',
 'staff.manage','agents.view','agents.review','agents.verify','marketplace.view','marketplace.manage',
 'content.capabilities','content.view','content.create','content.manage','content.delete','academic.view','academic.manage',
 'ai.view','finance.view','finance.review','payouts.approve','analytics.view','audit.view','support.view',
 'support.manage','system.view','product.manage','calendar.view','calendar.manage','calendar.publish','broadcasts.view','broadcasts.manage','broadcasts.send','notifications.test','notifications.manage','documents.view','documents.manage',
] as const;
const legacy: Record<string,readonly string[]> = {
 PLATFORM_ADMIN:ADMIN_PERMISSIONS,
 INSTITUTION_ADMIN:['overview.view','universities.view','users.view','academic.view','academic.manage','calendar.view','calendar.manage','agents.view','marketplace.view','marketplace.manage','content.view','content.create','content.manage','content.delete','analytics.view'],
 CONTENT_EDITOR:['content.view','content.create','content.manage','content.delete','universities.view'],
 VERIFICATION_REVIEWER:['agents.view','agents.review','agents.verify'],
 SUPPORT:['users.view','support.view','support.manage'],
 FINANCE_REVIEWER:['finance.view','finance.review','payouts.approve','analytics.view'],
};
export type AdminUser = AuthenticatedUser & { adminPermission?: string };
type Grant = {permissions:string[];university_id:string|null};
export type AdminAccess={permissions:string[];universityIds:string[];allUniversities:boolean;grants:Grant[]};
type AccessRow={custom:{permissions:string[];university_ids:string[];all_universities:boolean;status:string}|null;roles:{role:string;university_id:string|null}[]};
// One request checks its permission in the router and again in the handler. The
// signed-in user object belongs to that request alone, so its answer is shared.
const known=new WeakMap<AuthenticatedUser,Promise<AdminAccess>>();
export function adminAccess(env:Bindings,user:AuthenticatedUser):Promise<AdminAccess>{
 const existing=known.get(user);
 if(existing)return existing;
 const pending=readAdminAccess(env,user).catch(error=>{known.delete(user);throw error;});
 known.set(user,pending);
 return pending;
}
async function readAdminAccess(env:Bindings,user:AuthenticatedUser):Promise<AdminAccess>{
 const row=firstRow(await database(env).execute<AccessRow>(sql`select
  (select jsonb_build_object('permissions',s.permissions,'university_ids',s.university_ids,'all_universities',s.all_universities,'status',s.status)
   from app_private.staff_access s where s.user_id=${user.id}::uuid) as custom,
  (select coalesce(jsonb_agg(jsonb_build_object('role',r.role,'university_id',r.university_id)),'[]'::jsonb)
   from public.operator_roles r where r.user_id=${user.id}::uuid and (r.expires_at is null or r.expires_at>now())) as roles`));
 const custom=row?.custom;
 let grants:Grant[]=[];
 if(custom){
  // A staff record replaces the older roles, including when it is suspended.
  if(custom.status==='ACTIVE') grants=custom.all_universities?[{permissions:custom.permissions,university_id:null}]:custom.university_ids.map(university_id=>({permissions:custom.permissions,university_id}));
 } else {
  grants=(row?.roles??[]).filter(r=>r.university_id!==null||r.role==='PLATFORM_ADMIN').map(r=>({permissions:[...(legacy[r.role]??[])],university_id:r.university_id}));
 }
 return {permissions:[...new Set(grants.flatMap(g=>g.permissions))],universityIds:[...new Set(grants.flatMap(g=>g.university_id?[g.university_id]:[]))],allUniversities:grants.some(g=>g.university_id===null),grants};
}
export async function assertPermission(env:Bindings,user:AuthenticatedUser,permission:string){
 const access=await adminAccess(env,user);
 if(!access.permissions.includes(permission))throw new AppError(403,'FORBIDDEN','Your staff permissions do not allow this action.');
 return access;
}
export async function resolveAdminScope(env:Bindings,user:AdminUser,requested?:string,permission=user.adminPermission??'overview.view'){
 const requestedScope=requested?.trim()||undefined;
 if(requestedScope&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestedScope))throw new AppError(400,'BAD_REQUEST','Select a valid university.');
 const access=await assertPermission(env,user,permission);
 const grants=access.grants.filter(g=>g.permissions.includes(permission));
 if(grants.some(g=>g.university_id===null))return requestedScope??null;
 if(requestedScope&&grants.some(g=>g.university_id===requestedScope))return requestedScope;
 if(requestedScope)throw new AppError(403,'FORBIDDEN',"You cannot access another university's records.");
 // Legacy routes accept one scope; never interpret a missing filter as unrestricted access.
 const first=grants.find(g=>g.university_id)?.university_id;
 if(!first)throw new AppError(403,'FORBIDDEN','No university scope is assigned to this account.');
 return first;
}
/** The owner of KampusOne. Money totals, wallets of everyone together and deleted accounts are for this person alone. */
export const isOwner=(user:Pick<AuthenticatedUser,'operatorRoles'>)=>user.operatorRoles.includes('PLATFORM_ADMIN');
/** Pages that add up what came in. Finance staff still work with single orders, payouts and refunds. */
export const ownerRoute=(path:string)=>/^\/(?:finance\/reporting(?:\/|$)|desk\/(?:payments|subscribers)$|workspaces\/finance(?:\/|$))/.test(path);
export function permissionForAdminRoute(path:string,method:string):string|null{
 const read=method==='GET'||method==='HEAD';
 if(path==='/access')return 'access';
 if(path==='/newsletter'||path.startsWith('/newsletter/')||path==='/feed-control'||path.startsWith('/feed-control/'))return 'content.manage';
 if(path==='/attention'||path==='/insights'||path==='/queues')return 'overview.view';
 if(path.startsWith('/desk/people')||path==='/desk/tags')return read?'users.view':'users.manage';
 if(path==='/desk/posted')return 'content.view';
 if(path==='/desk/groups'||path.startsWith('/desk/groups/')||path==='/desk/open'||path==='/desk/open/decide')return read?'content.view':'content.manage';
 if(/^\/desk\/(products|stores|categories)$/.test(path))return 'marketplace.view';
 if(/^\/desk\/(disputes|payments|payment-events|subscribers)$/.test(path))return 'finance.view';
 if(path==='/desk/audit')return 'audit.view';
 if(path==='/desk/system')return 'overview.view';
 if(path==='/desk/kira'||path==='/desk/kira/sample')return 'ai.view';
 // Noah answers inside the person's own permissions. Each lookup and change checks its own.
 if(path==='/noah'||path.startsWith('/noah/'))return 'overview.view';
 if(path==='/moderation'||path.startsWith('/moderation/'))return 'content.manage';
 if(path==='/notices')return 'notifications.manage';
 if(path==='/map-editors'||path.startsWith('/map-editors/'))return read?'universities.view':'universities.manage';
 if(path==='/songs'||path.startsWith('/songs/'))return read?'content.view':'content.manage';
 if(path.startsWith('/settings/'))return 'system.view';
 // Publishing and restoring the official calendar are separate from preparing a draft.
 if(path==='/calendar'||path.startsWith('/calendar/'))return read?'calendar.view':/\/(publish|restore)$/.test(path)?'calendar.publish':'calendar.manage';
 if(path.startsWith('/broadcasts'))return read?'broadcasts.view':/(send|test|schedule)$/.test(path)?'broadcasts.send':'broadcasts.manage';
 if(path.startsWith('/staff'))return 'staff.manage';
 if(path.startsWith('/documents'))return read?'documents.view':'documents.manage';
 if(path.startsWith('/blocklists'))return 'users.view';
 if(path.startsWith('/managed-publishers'))return 'notifications.manage';
 if(path==='/reports/google-analytics')return 'analytics.view';
 if(path==='/reports/daily'||path==='/reports/workspace'||path.startsWith('/reports/milestones'))return 'analytics.view';
 if(path.startsWith('/finance/'))return read?'finance.view':'finance.review';
 if(path.startsWith('/workspaces/'))return ({universities:'universities.view',users:'users.view',agents:'agents.view','academic-submissions':'academic.view',content:'content.view',analytics:'analytics.view',finance:'finance.view',audit:'audit.view',ai:'ai.view',support:'support.view'} as Record<string,string>)[path.split('/')[2]??'']??null;
 if(path==='/reports/engagement')return 'analytics.view';
 if(path==='/reports/ai')return 'ai.view';
 if(path==='/dashboard')return 'overview.view';
 if(path.endsWith('/publishing-capabilities'))return 'content.capabilities';
 if(path.startsWith('/users'))return path.endsWith('/verification')?'users.verify':read||path.endsWith('/export')?'users.view':'users.manage';
 if(/^\/applications\/[^/]+\/checks$/.test(path))return 'agents.verify';
 if(path.startsWith('/applications'))return read?'agents.view':path.endsWith('/verification')?'agents.verify':'agents.review';
 if(path.startsWith('/academic/'))return read?'academic.view':'academic.manage';
 if(path.startsWith('/academic-submissions'))return read?'academic.view':'academic.manage';
 if(path.startsWith('/operations/payouts')&&path.endsWith('/check'))return 'finance.view';
 if(path.startsWith('/operations/payouts')||path==='/operations/release-eligible-earnings')return read?'finance.view':'payouts.approve';
 if(/^\/operations\/(payment-events|disputes)/.test(path))return read?'finance.view':'finance.review';
 if(path.startsWith('/operations'))return read?'marketplace.view':'marketplace.manage';
 if(/^\/(content|tutorials|campus-places)/.test(path))return read?'content.view':method==='DELETE'?'content.delete':path.endsWith('/review')||path.endsWith('/verify')?'content.manage':'content.create';
 if(path==='/audit')return 'audit.view';
 if(path==='/release-phases')return 'system.view';
 return null;
}
