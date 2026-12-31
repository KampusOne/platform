import {Platform} from "react-native";
import * as Notifications from "expo-notifications";
import {isDeviceCacheOwner} from "./device-cache";
const reminders=[
  {identifier:"k1.setup.school",hour:9,title:"Choose your university",body:"Find your school to see updates for your campus.",path:"/profile-settings?section=school"},
  {identifier:"k1.setup.classes",hour:16,title:"Add your timetable",body:"Import your timetable to get reminders before class.",path:"/timetable-import"}
];
let queue=Promise.resolve();
export function updateSetupNotices(owner:string|null,schoolMissing=false,classesMissing:boolean | null=false){
  if(Platform.OS==="web")return;
  queue=queue.then(async()=>{
    const matches=()=>!owner||isDeviceCacheOwner(owner);
    if(!matches())return;
    const schedules=await Notifications.getAllScheduledNotificationsAsync();
    const allowed=owner&&(await Notifications.getPermissionsAsync()).granted;
    for(const [i,r] of reminders.entries()){
      if(!matches())return;
      if (i===1 && classesMissing===null && allowed) continue;
      const needs=allowed&&(i===0?schoolMissing:classesMissing);
      const old=schedules.find(n=>n.identifier===r.identifier);
      if(old&&!needs)await Notifications.cancelScheduledNotificationAsync(r.identifier);
      if(!old&&needs)await Notifications.scheduleNotificationAsync({
        identifier:r.identifier,content:{title:r.title,body:r.body,data:{path:r.path},sound:"default"},
        trigger:{type:Notifications.SchedulableTriggerInputTypes.DAILY,hour:r.hour,minute:0},
      });
    }
  }).catch(()=>undefined);
}
