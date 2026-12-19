// Read-only public surface checks. No credentials, student records or payment requests.
import { strict as assert } from "node:assert";

const host = process.env.SHARE_HOST ?? "links.kampusone.app";
assert.ok(["kampusone.app","links.kampusone.app"].includes(host), "Unsupported share domain");
const root = "https://" + host;
const api = "https://mobile.kampusone.app/api/v1";
const expected = process.env.ANDROID_RELEASE_SHA256?.toUpperCase().split(",").map(v=>v.trim());
const id = "33333333-3333-4333-8333-333333333333";
const failures = [];
async function check(url, inspect) {
  try {
    const response = await fetch(url, {redirect:"manual", signal:AbortSignal.timeout(12000)});
    await inspect(response);
    console.log("Passed",url);
  } catch (error) {
    console.error("Failed",url,String(error.message).slice(0,180));
    failures.push(url);
  }
}
await check(root+"/.well-known/assetlinks.json",async response=>{
  assert.equal(response.status,200);
  assert.match(response.headers.get("content-type")||"",/^application\/json/i);
  const statements=await response.json();
  const fingerprints=statements.filter(entry=>
    entry.relation?.includes("delegate_permission/common.handle_all_urls") &&
    entry.target?.namespace==="android_app" && entry.target.package_name==="app.kampusone.mobile"
  ).flatMap(entry=>entry.target.sha256_cert_fingerprints??[]).map(s=>s.toUpperCase());
  assert.ok(expected?.length, "Set ANDROID_RELEASE_SHA256 to the actual signing certificate fingerprint(s)");
  for (const digest of expected) {
    assert.match(digest,/^(?:[A-F\d]{2}:){31}[A-F\d]{2}$/);
    assert.ok(fingerprints.includes(digest),"The app signer is not associated with this host");
  }
});
for(const suffix of ["contribute/"+id,"circle/"+id,"event/"+id,"post/"+id,"ai/kira"]){
  await check(root+"/s/"+suffix,async response=>{
    assert.equal(response.status,200);
    assert.ok((await response.text()).includes('href="kampusone:///s/'+suffix+'"'),"Missing in-app destination");
  });
}
for(const endpoint of ["/campus/rooms","/campus/collections","/campus/circles","/events","/stories","/learning/grade-plans","/writing-review/status"]){
  await check(api+endpoint,async response=>{
    assert.equal(response.status,401,"An anonymous request should reach the login guard");
  });
}
if(failures.length)process.exitCode=1;
