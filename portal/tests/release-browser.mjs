// Playwright against a local production build. The administrator, API and
// student activity are fixtures. No requests may leave this test machine.
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const o='http://127.0.0.1:'+Number(process.env.PORTAL_PORT||3000);
const session={accessToken:'placeholder',refreshToken:'placeholder',expiresIn:600,user:{id:'11111111-1111-4111-8111-111111111111',email:'test@example.invalid',universityId:null,roles:['STUDENT'],operatorRoles:['PLATFORM_ADMIN']}};
const now=new Date(),period={key:'today',start:new Date(now-3600000*7).toISOString(),end:now.toISOString(),bucket:'hour',label:'Today'};
const queues={reports:0,reviews:0,support:0,payouts:0,disputes:0,applications:0,products:0,materials:0,jobs:0};
const insights={period,generatedAt:now.toISOString(),people:{total:20,joined:3,timeline:[]},money:{gross:100000,sales:2,kinds:[{name:'Study',gross:100000}],timeline:[],mrr:95000,arr:1140000,paidSubscribers:2,service:12000},activity:{active:6,views:10,signedIn:5,signInTimeline:[],notes:{created:10,books:2,totalCreated:80,totalBooks:12,creators:7}},website:{visitors:2,views:4,timeline:[]},kira:{failed:0,likes:1,dislikes:0},queues};
const api={
 '/v1/auth/refresh':session,
 '/v1/admin/access':{permissions:['*'],allUniversities:true,universityIds:[],universities:[]},
 '/v1/website/admin/articles':{articles:[]},
 '/v1/website/admin/team':{members:[],revision:'initial'},
 '/v1/admin/queues':{queues},
 '/v1/admin/insights':insights,
 '/v1/admin/noah/threads':{threads:[],name:'Test'},
 '/v1/admin/noah/alerts':{alerts:[],unread:0},
 '/v1/admin/desk/tags':{tags:[]},
 '/v1/admin/desk/people':{rows:[],total:0,page:1,size:20},
 '/v1/admin/notices':{people:1,phones:0},
 '/v1/media':{id:'22222222-2222-4222-8222-222222222222',url:'https://api.example.invalid/v1/media/22222222-2222-4222-8222-222222222222'},
};
(async()=>{
const b=await chromium.launch({executablePath:process.env.PORTAL_CHROMIUM,args:['--no-sandbox','--disable-gpu']});
const page=await b.newPage({viewport:{width:1366,height:900},reducedMotion:'reduce'});page.setDefaultTimeout(12000);
const submits=[],notices=[],people=[],errors=[];
page.on('pageerror',e=>{console.log('pageerror',e.message);errors.push(e.message)});
try{
await page.route('**/*',r=>{
 const req=r.request(),url=new URL(req.url());let path=url.pathname;
 if(url.origin===o&&!path.startsWith('/api/'))return r.continue();
 if(!['127.0.0.1','localhost'].includes(url.hostname))return r.abort();
 path=path.replace(/^\/api\//,'/');
 const headers={'access-control-allow-origin':o,'access-control-allow-credentials':'true','access-control-allow-headers':req.headers()['access-control-request-headers']||'Content-Type, Authorization','access-control-allow-methods':'GET, POST, PUT, OPTIONS'};
 if(req.method()==='OPTIONS')return r.fulfill({status:200,headers,body:''});
 if(path==='/v1/website/admin/articles'&&req.method()==='PUT'){
  submits.push(req.postDataJSON());
  return r.fulfill({status:200,headers,json:{article:{revision:submits.length,id:'22222222-2222-4222-8222-222222222222'}}});
 }
 if(path==='/v1/admin/notices')notices.push(req.postDataJSON());
 if(path==='/v1/admin/desk/people')people.push(url.search);
 if(!api[path])console.log('unhandled',path,req.method());
 return r.fulfill({status:200,headers,json:api[path]||{}});
});
const button=name=>page.getByRole('button',{name,exact:true});
const goto=path=>page.goto(o+path,{waitUntil:'domcontentloaded'});
await goto('/admin/content/blog');
await button("Write an article").click();
const title=page.getByRole('textbox',{name:'Title',exact:true}),article=page.getByRole('textbox',{name:'Article',exact:true});
await title.fill("A student's first week");
await article.fill("Important dates this term");
await article.selectText();
await button('Bold').click();
assert.equal(await article.inputValue(),'**Important dates this term**');
assert.equal(await page.locator('.d-copy b').textContent(),'Important dates this term');
await button('Video').click();
await page.getByPlaceholder('https://youtu.be/…').last().fill('https://youtu.be/AbCdEf12345');
await button('Add it to the article').click();
await button('Remove video 1').click();
assert(!((await article.inputValue()).includes('::video')));
await page.locator('input[type=file][multiple]').first().setInputFiles(fileURLToPath(new URL('../public/kampusone-horizontal-ink.png',import.meta.url)));
await button('Remove picture 1').click();
assert(!((await article.inputValue()).includes('![')));
await button('Save').click();
await page.getByText('Saved. Draft',{exact:true}).waitFor();

await button('Publish').click();
await button('Publish now').click();
await page.getByText('Saved. Published',{exact:true}).waitFor();
assert.equal(submits.length,2);
assert.equal(submits[0].status,'DRAFT');assert.equal(submits[1].status,'PUBLISHED');
assert.equal(submits[1].revision,1);assert.equal(submits[1].body,'**Important dates this term**');
console.log('Editor passed');
await goto('/admin');
await page.getByText('MRR',{exact:true}).waitFor();

await page.setViewportSize({width:390,height:844});

await page.waitForFunction(()=>document.documentElement.scrollWidth<=innerWidth+1);
await page.getByRole('link',{name:/Signed in today/}).click();
await page.waitForURL('**/admin/people?kind=today');
await page.getByText('Nobody matches').waitFor();
assert(people[0].includes('kind=today'));assert(people[0].includes('sort=seen'));
console.log('Admin metrics and sign-ins passed');
await page.setViewportSize({width:1366,height:900});
await page.getByRole('link',{name:'Ask Noah',exact:true}).first().click();
await page.getByRole('textbox',{name:'Ask Noah'}).waitFor();
assert.equal(await page.getByRole('link',{name:'Noah connections'}).getAttribute("href"),"/admin/controls/noah");
console.log('Noah chat passed');
await goto('/admin');
await button('Send notice').click();
const sheet=page.getByRole('dialog');
await sheet.getByLabel('Template').selectOption('support');
await sheet.getByLabel('Button destination').selectOption('school');
await sheet.getByLabel('Button text').fill('Choose school');
await sheet.getByLabel(/^Title/).fill('Set up your profile');
await sheet.getByLabel(/^Message/).fill('Choose your campus to finish setup.');
await button('Check and send').click();
await button('Send to everyone on KampusOne').click();
await sheet.waitFor({state:'hidden'});
assert.equal(notices.length,1);assert.equal(notices[0].template,'support');assert.equal(notices[0].opens,'school');
assert.equal(notices[0].button,'Choose school');assert(notices[0].push);
console.log('System notice composer passed');
assert.deepEqual(errors,[]);
} catch(e){console.log((await page.locator("body").innerText()).slice(0,1500));throw e;}finally{await b.close()}
})();
