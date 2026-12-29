import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFileSync,existsSync,mkdirSync} from 'node:fs';
import {resolve,extname} from 'node:path';
import {pathToFileURL} from 'node:url';
const root=resolve(import.meta.dirname,'..'),webRoot=process.env.MOBILE_WEB_EXPORT||resolve(root,'mobile/dist');
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const evidence=process.env.UI_EVIDENCE_DIR||'/tmp/k1-tutorial-browser';mkdirSync(evidence,{recursive:true});
const clip=Buffer.from(readFileSync(resolve(root,'tests/fixtures/tutorial-playback-20s.b64'),'utf8'),'base64');
const uuid=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const user={id:uuid(1),universityId:uuid(2),roles:['STUDENT'],operatorRoles:[],email:'test@example.invalid'};
const resource={id:uuid(3),title:'Synthetic engineering lesson',description:'Test lesson only',publisher_name:'Fixture tutor',tutor_name:'Fixture tutor',tutor_profile_id:uuid(4),tutor_verified:true,is_saved:false,media_object_id:uuid(5),resource_type:'VIDEO',course_code:'GET',subject:'Engineering',access_model:'FREE',can_access:true,price_kobo:0,parts:[{mediaId:uuid(5),title:'Synthetic engineering lesson'}]};
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.png':'image/png','.ttf':'font/ttf','.json':'application/json'};
const web=createServer((req,res)=>{const path=new URL(req.url,'http://localhost:8100').pathname;
 if(path==='/test.mp4'){const match=/bytes=(\d+)-(\d*)/.exec(req.headers.range||'');const start=match?Number(match[1]):0,end=match&&match[2]?Math.min(Number(match[2]),clip.length-1):clip.length-1;res.setHeader('Content-Type','video/mp4');res.setHeader('Accept-Ranges','bytes');res.setHeader('Content-Length',end-start+1);if(match){res.writeHead(206,{'Content-Range':`bytes ${start}-${end}/${clip.length}`});}res.end(clip.subarray(start,end+1));return;}
 let f=resolve(webRoot,path==='/'?'index.html':'.'+path);if(!extname(f)&&existsSync(f+'.html'))f+='.html';if(!f.startsWith(webRoot+'/')||!existsSync(f)){res.writeHead(404);res.end();return;}res.setHeader('Content-Type',mime[extname(f)]||'application/octet-stream');res.end(readFileSync(f));});
await new Promise(done=>web.listen(8100,'127.0.0.1',done));let browser;
try{browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH});
const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,reducedMotion:'reduce'});const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
await context.addInitScript(()=>{if(window.top!==window)return;localStorage.setItem('k1.appearance','light');localStorage.setItem('k1.install-intro.v2','done');Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>true});});
let engagement={views:0,likes:0,liked:false,saved:false,comment_count:0,comments:[]};
await context.route('**/*',async route=>{const url=new URL(route.request().url()),path=url.pathname.replace(/^\/api(?=\/v1\/)/,'');if(path.startsWith('/v1/')){let body;const headers={'Access-Control-Allow-Origin':'http://localhost:8100','Access-Control-Allow-Credentials':'true','Access-Control-Allow-Headers':'authorization,content-type,x-device-label,cache-control,x-request-id,range','Access-Control-Allow-Methods':'GET,POST,PUT,OPTIONS','Cache-Control':'no-store'};if(route.request().method()==='OPTIONS'){await route.fulfill({status:204,headers});return;}
if(path==='/v1/auth/refresh')body={accessToken:'fixture',refreshToken:'fixture',expiresIn:3600,refreshExpiresIn:86400,user};
else if(path==='/v1/student/me')body={profile:{id:user.id,display_name:'Fixture Student',university_id:user.universityId,university_name:'Fixture campus',onboarding_completed_at:'2026-10-01T00:00:00Z',settings:{}}};
else if(path===`/v1/student/tutorial-resources/${resource.id}`)body={resource};
else if(path===`/v1/tutorial-storage/playback/${uuid(5)}`)body={kind:'file',qualities:[]};
else if(path===`/v1/media/${uuid(5)}/access`)body={url:'http://localhost:8100/test.mp4?access=fixture',expiresIn:90};
else if(path.endsWith('/view')&&path.includes('/tutorial-engagement/')){engagement.views=1;body=engagement;}
else if(path.includes('/tutorial-engagement/'))body=engagement;
else if(path==='/v1/ai/subscription')body={subscription:{currentTier:'standard'}};
else body={notifications:[],messages:[],prompts:[],reviews:[],events:[],alarms:[],count:0,unreadCount:0};
await route.fulfill({status:200,contentType:'application/json',headers,body:JSON.stringify(body)});return;}
if(url.hostname==='localhost'||url.hostname==='127.0.0.1'||url.protocol==='data:')await route.continue();else await route.abort();});
await page.goto(`http://localhost:8100/learning-viewer?id=${resource.id}`);try{await page.getByText(resource.title,{exact:true}).first().waitFor({timeout:45000});}catch(e){console.log(await page.locator('body').innerText(),errors);await page.screenshot({path:resolve(evidence,'not-opened.png')});throw e;}
const video=page.locator('video');try{await video.waitFor({timeout:12000});}catch(e){console.log(await page.locator('body').innerText(),errors);await page.screenshot({path:resolve(evidence,'failed.png')});throw e;}await video.evaluate(v=>v.muted=true);await page.getByRole('button',{name:'Play video',exact:true}).click();
await page.waitForFunction(()=>document.querySelector('video')?.currentTime>1.2);await page.getByRole('button',{name:'Pause video',exact:true}).click();
const slider=page.getByRole('slider',{name:'Video position'});await slider.fill('10');await page.waitForFunction(()=>Math.abs(document.querySelector('video').currentTime-10)<0.2);
await page.getByRole('button',{name:'Forward five seconds'}).click();await page.waitForFunction(()=>Math.abs(document.querySelector('video').currentTime-15)<0.2);
await page.getByRole('button',{name:'Back five seconds'}).click();await page.waitForFunction(()=>Math.abs(document.querySelector('video').currentTime-10)<0.2);
const box=await video.boundingBox();assert.ok(box);
await page.touchscreen.tap(box.x+box.width-25,box.y+box.height/2);await page.touchscreen.tap(box.x+box.width-25,box.y+box.height/2);await page.waitForFunction(()=>Math.abs(document.querySelector('video').currentTime-15)<0.2);
await page.waitForTimeout(620);await page.touchscreen.tap(box.x+25,box.y+box.height/2);await page.touchscreen.tap(box.x+25,box.y+box.height/2);await page.waitForFunction(()=>Math.abs(document.querySelector('video').currentTime-10)<0.2);
await page.getByRole('button',{name:'Portrait full screen'}).click();await page.getByRole('button',{name:'Exit full screen'}).waitFor();assert.ok(Math.abs(await video.evaluate(v=>v.currentTime)-10)<0.3);
await page.getByRole('button',{name:'Exit full screen'}).click();await page.getByRole('tab',{name:'Notes'}).waitFor();assert.equal(engagement.views,1);assert.deepEqual(errors,[]);await page.screenshot({path:resolve(evidence,'tutorial-playback.png')});console.log('PASS real HTML video playhead, scrub, +/-5 second buttons and double taps, fullscreen continuity, qualified view, study tabs. Android gesture/capture acceptance is separate.');
}finally{await browser?.close();web.close();}
