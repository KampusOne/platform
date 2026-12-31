import { z } from "@kampusone/contracts";

export const noticeTemplates = ["announcement","reminder","promotion","support","urgent"] as const;
export type NoticeTemplate = typeof noticeTemplates[number];
export type NoticeLook = { template?: NoticeTemplate | undefined; imageId?: string | undefined };
export const screens = {
  settings:["/settings","Settings"], profile:["/profile-settings","their profile"],
  school:["/profile-settings?section=school","school selection"], upload:["/timetable-import","timetable import"],
  timetable:["/timetable","their timetable"], results:["/gpa","the CGPA page"], study:["/notebooks","Study with Kira"],
  kira:["/ai","Kira"], feed:["/feed","the feed"], store:["/store","the store"], tutorials:["/tutorials","tutorials"],
  events:["/events","events"], map:["/map","the campus map"], messages:["/messages","messages"],
  calendar:["/academic-calendar","the academic calendar"], support:["/support","support"],
  alerts:["/notification-preferences","notification settings"], plans:["/ai-subscription","plans"],
  appeals:["/feed-appeals","appeals"], agents:["/agent","agent dashboard"],
} as const;
export type Screen = keyof typeof screens;
export const screenNames = Object.keys(screens) as [Screen,...Screen[]];

function parameter(path:string,key:string,value:string){
  const encoded=encodeURIComponent(value).replace(/[!'()*~]/g,s=>"%"+s.charCodeAt(0).toString(16).toUpperCase());
  return path+(path.includes("?")?"&":"?")+key+"="+encoded;
}

export function opening(screen:Screen,button?:string){
  const path=screens[screen][0];
  return button?parameter(path,"button",button.trim()):path;
}

// Keep the action in the original address for old readers. The inbox and push
// expose only the private detail route. No image or private text in the link.
export function noticeAddress(path:string,look:NoticeLook){
  if(look.template && look.template!=="announcement")path=parameter(path,"noticeTemplate",look.template);
  if(look.imageId)path=parameter(path,"noticeImage",look.imageId);
  return path==="/notifications"?null:path;
}

export function readNoticeAddress(path:string|null,origin:string){
  const url=new URL(path||"/notifications","https://kampusone.app");
  const kind=z.enum(noticeTemplates).safeParse(url.searchParams.get("noticeTemplate"));
  const image=z.string().uuid().safeParse(url.searchParams.get("noticeImage"));
  const label=url.searchParams.get("button")?.trim().slice(0,32);
  const current=url.pathname==="/profile-settings"&&url.searchParams.get("section")==="school"?
    screens.school[0]:url.pathname;
  const match=url.origin==="https://kampusone.app" && Object.values(screens).find(([name])=>name===current);
  return {
    template:kind.success?kind.data:"announcement",
    target:match?match[0]:null,
    button:match?(label||"Open"):null,
    imageUrl:image.success?origin.replace(/\/$/,"")+"/v1/media/"+image.data:null,
  };
}
