// Exercise a production portal locally. No staff credentials or live writes.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const {chromium}=createRequire(import.meta.url)("playwright");
const root="http://127.0.0.1:"+Number(process.env.DESK_PORT||3389);
const browser=await chromium.launch({executablePath:process.env.DESK_CHROMIUM,args:["--no-sandbox"]});
const period={start:"2026-12-29T23:00:00Z",end:"2026-12-30T14:30:00Z",key:"today",bucket:"hour",label:"Today"};
const timeline=[2,1,0,0,0,0,3,5,4,7,4,10,8,6,12,8].map((n,h)=>({
  at:"2026-12-30T"+String(h).padStart(2,"0")+":00",joined:n,people:2*n,visitors:n*6,views:n*11,gross:n*125000,sales:n,active:n,
}));
const queues={jobs:2,payouts:3,support:8,reports:4};
const data={period,generatedAt:new Date().toISOString(),queues,
  money:{sales:70,gross:8750000,service:87500,delivery:150000,sellers:8512500,kinds:[{name:"Marketplace",gross:5200000},{name:"Kira plans",gross:3100000},{name:"Tutorials",gross:450000}],timeline,previous:{gross:1500000,sales:50,service:25000},topSellers:[],topBuyers:[],topItems:[],schools:[]},
  people:{total:1200,joined:70,joinedBefore:60,timeline,schools:[]},
  activity:{signedIn:123,signInTimeline:timeline,active:308,sessions:450,views:770,timeline,screens:[],platforms:[]},
  website:{visitors:336,recentVisitors:16,views:760,timeline,pages:[],sources:[]},
  kira:{failed:3,likes:8,dislikes:2,modes:[]}};
const errors=[];
try {
  const page=await browser.newPage({viewport:{width:1440,height:1040}});
  page.on("pageerror",e=>errors.push(e.message));
  page.setDefaultTimeout(12500);
  let owner=true, saved=null;
  const members=[{name:"Gideon",id:"gideon",photo:"gideon",published:true}];
  await page.route("**/*",async route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname;
    if(!path.includes("/v1/"))return url.origin===root?route.continue():route.abort();
    const send=body=>route.fulfill({json:body,headers:{"Access-Control-Allow-Origin":root,"Access-Control-Allow-Credentials":"true","Access-Control-Allow-Methods":"GET,POST,PUT,DELETE,OPTIONS","Access-Control-Allow-Headers":"Content-Type,Authorization,Cache-Control,X-Device-Label"}});
    if(req.method()==="OPTIONS")return send({});
    if(path.endsWith("/auth/refresh"))return send({accessToken:"access",refreshToken:"refresh",expiresIn:3600,user:{id:"user",email:"test@example.invalid",roles:["STUDENT"],operatorRoles:owner?["PLATFORM_ADMIN"]:[],universityId:null}});
    if(path.endsWith("/admin/access"))return send({permissions:owner?["*"]:["overview.view","support.view"],allUniversities:true,universities:[],universityIds:[]});
    if(path.endsWith("/admin/queues"))return send({queues});
    if(path.endsWith("/admin/insights"))return send(owner?data:{...data,activity:null,money:null,website:null});
    if(path.endsWith("/noah/alerts"))return send({alerts:[{id:1,title:"New support request",kind:"SUPPORT",created_at:data.generatedAt,body:"A student needs help with course registration."}]});
    if(path.endsWith("/reports/daily"))return send({ready:true,report:{day:"2026-12-30",generatedAt:data.generatedAt,counts:{signups:70,signed_in_users:123,active_users:190,resumed_users:50,posts_created:14},finance:null}});
    if(path.endsWith("/milestones/progress"))return send({metrics:[{key:"users",label:"Accounts",value:1200,progress:{next:2500,remaining:1300,progress:.13},reached:[]}]});
    if(path.endsWith("/admin/team")){
      if(req.method()==="PUT"){const author=req.postDataJSON();assert.equal(author.bylineOnly,true);assert.ok(author.jpeg.startsWith("/9j/"));members.push(author);return send({saved:true})}
      return send({members,revision:"abc"});
    }
    if(path.endsWith("/admin/articles")){
      if(req.method()==="PUT"){saved=req.postDataJSON();return send({article:{id:"demo",revision:1}})}
      return send({articles:[]});
    }
    return send({});
  });
  const check=async tag=>{
    for(const width of [1440,390,320,800,1160,2560]){
      await page.setViewportSize({width,height:width<600?850:1000});await page.waitForTimeout(210);
      const over=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
      assert.ok(over<=1,tag+" overflow by "+over+" at "+width);
      if(process.env.DESK_SHOTS && [390,1440].includes(width))await page.screenshot({path:process.env.DESK_SHOTS+"/"+tag+width+".jpg",quality:82});
    }
  };
  const btn=name=>page.getByRole("button",{name,exact:true});
  await page.goto(root+"/admin");
  await page.getByText("16 in the last 5 min").waitFor();
  await page.waitForTimeout(400);await check("today");
  await page.getByRole("button",{name:/Sign ins 123/}).click();
  await page.getByText("Sign ins by hour").waitFor();
  await page.locator(".d-chart__plot svg").first().press("ArrowRight");
  await page.locator(".d-tip").waitFor();
  await page.getByRole("button",{name:/Website visitors 336/}).click();
  await page.getByText("Website visitors by hour").waitFor();
  await page.goto(root+"/admin/reports");
  await btn("Download CSV").waitFor();await check("reports");
  const download=page.waitForEvent("download");await btn("Download CSV").click();assert.match((await download).suggestedFilename(),/KampusOne-.*csv/);
  await btn("Milestones").click();await page.getByText(/1,300 to go/).waitFor();
  await page.goto(root+"/admin/growth/sales");await page.getByText("Average sale",{exact:true}).waitFor();await check("sales");
  await page.goto(root+"/admin/content/blog");await btn("Write an article").click();
  await page.getByLabel("Title",{exact:true}).fill("The new student guide");
  await page.getByLabel("Article",{exact:true}).fill("A guide to your first week on campus.");
  await page.getByLabel("Written by").selectOption("Gideon");
  await check("editor");
  await page.setViewportSize({width:390,height:844});
  await btn("New author").click();await page.getByLabel("Author name",{exact:true}).fill("Test Writer");
  const image=await page.evaluate(()=>{const canvas=document.createElement("canvas");canvas.width=300;canvas.height=400;return canvas.toDataURL().split(",")[1]});
  await page.locator("dialog input[type=file]").setInputFiles({name:"writer.png",mimeType:"image/png",buffer:Buffer.from(image,"base64")});
  await btn("Save and select").click();
  await page.waitForFunction(()=>document.querySelector(".d-byline select").value==="Test Writer");
  await btn("Save").click();await page.waitForFunction(()=>document.body.innerText.includes("Saved. Draft"));
  assert.equal(saved.authorName,"Test Writer");
  owner=false;await page.goto(root+"/admin");await page.getByText("Verified accounts",{exact:true}).waitFor();
  assert.equal(await page.locator(".d-measures button").count(),1);
  assert.equal(await page.getByText("Reports & milestones").count(),0);
  assert.deepEqual(errors,[]);console.log("Overview, charts, role visibility, reports, sales and blog profiles passed.");
} finally {await browser.close()}
