import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
const hooks=registerHooks({
  resolve(specifier,context,next) {
    try { return next(specifier,context); }
    catch(error) {
      if(specifier==="../../../packages/contracts/src/reminder" || specifier==="./kira-blocks")
        return next(specifier+".ts",context);
      throw error;
    }
  }
});
const { alarmReceipt, currentClass, explicitAlarm, isCurrentClassRequest, noteFromAnswer, noteRequest, noteSource }=await import("../src/lib/kira-personal-actions.ts");
hooks.deregister();
const now=Date.parse("2026-12-19T09:00:00Z"), zone="Africa/Lagos";
const market="I'm going to the market today, set an alarm for me";
test("an explicit one-time alarm uses its activity label and direct date/time",()=>{
  const out=explicitAlarm(market+" at 4 p.m.",now,zone);
  assert.deepEqual(out?.alarm,{label:"Market",time:"16:00",days:[],firesAt:"2026-12-19T16:00:00+01:00"});
  assert.equal(explicitAlarm("Remind me to call Mom at 5pm",now,zone)?.alarm?.label,"Call Mom");
  assert.equal(explicitAlarm("Set an alarm tomorrow at 07:30",now,zone)?.alarm?.firesAt,"2026-12-20T07:30:00+01:00");
});
test("only ask for missing time; consume a direct time reply, not an unrelated statement",()=>{
  const asked=explicitAlarm(market,now,zone);
  assert.equal(asked?.kind,"clarify");
  assert.equal(asked?.question,"What time should I set the alarm for?");
  assert.equal(explicitAlarm("four pm",now,zone,asked?.original)?.alarm?.label,"Market");
  assert.equal(explicitAlarm("I have class at four pm",now,zone,asked?.original),undefined);
  assert.equal(explicitAlarm("PM",now,zone,"set an alarm at 7")?.alarm?.time,"19:00");
  assert.equal(explicitAlarm("set an alarm at 7",now,zone)?.question,"Do you mean AM or PM?");
});
test("education, quotations, negation, conditional intent and recurring alarms cannot automatically write",()=>{
  for(const value of [
    "How do I set an alarm for 4 pm?",
    'Kira says "set an alarm at 4 pm"',
    "Don't set an alarm at 4 pm",
    "If I set an alarm at 4 pm would it ring?",
    "Set an alarm at 4 pm every Monday",
    "Never set an alarm at 4 pm",
    "Set an alarm at 4 pm or 5 pm",
  ])assert.notEqual(explicitAlarm(value,now,zone)?.kind,"save",value);
});
test("alarm success copy requires verified device scheduling; disabled permission cannot claim exact success",()=>{
  const item={label:"Market",fires_at:"2026-12-19T16:00:00+01:00"};
  assert.match(alarmReceipt(true,item,"android",zone),/Market alarm set for/);
  assert.match(alarmReceipt(false,item,"android",zone),/couldn't verify an exact alarm/);
  assert.match(alarmReceipt(false,item,"web",zone),/only work while KampusOne stays open/);
  const route=readFileSync(new URL("../../server/src/routes/learning.ts",import.meta.url),"utf8");
  assert.match(route,/key\.toLowerCase\(\)/);
  assert.match(route,/on conflict\(id\) do nothing returning id/);
  assert.match(route,/where id=\$\{alarmId\}::uuid and user_id=\$\{user\.id\}::uuid/);
  const native=readFileSync(new URL("../src/lib/alarms.ts",import.meta.url),"utf8");
  assert.match(native,/if \(Platform\.OS === "android"\) return false; \/\/ Expo fallback is not an exact Android alarm/);
});
test("reads today's personal classes in WAT, excludes wrong date and inactive and reports next",()=>{
  const rows=[
    { title:"Logic gates",course_code:"GET 211",venue:"Engineering LT",status:"ACTIVE",day_of_week:6,starts_at:"10:00",ends_at:"11:00" },
    { title:"Older dated seminar",status:"ACTIVE",day_of_week:6,starts_at:"10:00",ends_at:"11:00",occurs_on:"2026-12-12" },
    { title:"Archived robotics",status:"ARCHIVED",day_of_week:6,starts_at:"10:00",ends_at:"11:00" },
    { title:"Circuits",status:"ACTIVE",day_of_week:1,starts_at:"12:00",ends_at:"13:00" }
  ];
  assert.match(currentClass(rows,now),/GET 211 .*Engineering LT/);
  assert.doesNotMatch(currentClass(rows,now),/Archived|Older|Circuits/);
  assert.match(currentClass(rows,Date.parse("2026-12-19T10:00:00Z")),/Next: Circuits/);
  assert.match(currentClass(rows,now,true),/Your next class is Circuits/);
  assert.match(currentClass([],now),/don't have any active classes/);
  assert.equal(isCurrentClassRequest("What class am I having now?"),true);
  assert.equal(isCurrentClassRequest("What period am I in the academic calendar?"),false);
  assert.equal(isCurrentClassRequest("what class do I have rn"),true);
  assert.equal(isCurrentClassRequest("Wetin I get for class now"),true);
  assert.equal(isCurrentClassRequest("what am i having now"),false);
  assert.equal(isCurrentClassRequest("what am i having now",true),true);
});
test("saving a previous answer produces real note contents retaining heading, emphasis and chart values",()=>{
  const uuid="12345678-0000-4000-8000-000000000000";
  const answer="# Revision\n*Focus here* and **this**.\n\n"+String.fromCharCode(96).repeat(3)+'chart\n{"title":"Hours by topic","items":[{"label":"Circuits","value":4}]}\n'+String.fromCharCode(96).repeat(3);
  const book=noteFromAnswer(uuid,answer,now);
  assert.equal(book?.id,uuid);
  assert.equal(book?.sources[0]?.kind,"note");
  assert.equal(noteSource("Save that chart as a note",[{text:answer},{text:"Here is another simple answer."}])?.text,answer);
  assert.equal(noteSource("Save that chart as a note",[{text:"There is no chart here."}]),undefined);
  assert.equal(book?.sources[0]?.text,["# Revision","*Focus here* and **this**.","","## Hours by topic","• Circuits: 4"].join("\n"));
  for(const value of ["Save this as a note","create a note from that chart","this response you gave me create a note and save this as a note"])
    assert.equal(noteRequest(value),true,value);
  assert.equal(noteRequest("What if you save that as a note"),false);
  assert.equal(noteRequest("Save this as a note and email it to me"),false);
});

test("a direct spoken alarm instruction schedules a single reminder without confirmation",()=>{
  for(const text of ["Send me an alarm in 30 minutes","Send me an alarm by in 30 minutes time","Give me a reminder after 30 mins"]){
    const action=explicitAlarm(text,now,zone);
    assert.equal(action?.kind,"save",text);
    assert.equal(Date.parse(action.alarm.firesAt),now+1800000,text);
  }
  assert.equal(explicitAlarm("Do not send me an alarm in 30 minutes",now,zone),undefined);
});
