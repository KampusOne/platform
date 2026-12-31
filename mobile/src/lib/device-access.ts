export function backgroundAdvice(manufacturer:string) {
  const normalized=manufacturer.toLowerCase();
  if (/xiaomi|redmi|poco/.test(normalized))
    return "On Xiaomi or Redmi, look for Background autostart and allow KampusOne. If reminders arrive late, review the app’s battery restrictions.";
  if (/itel|tecno|infinix|transsion/.test(normalized))
    return "On this phone, check Auto-start and background activity in the phone manager. Keep KampusOne out of app freezing or deep sleep.";
  if (/samsung/.test(normalized))
    return "If reminders arrive late, check Background usage limits and remove KampusOne from sleeping apps.";
  return "If reminders arrive late, review battery restrictions and allow background activity for KampusOne. Open the app again after a force stop.";
}

export function channelIssues(channel:{sound:string|null;enableVibrate:boolean;importance:number},high:number) {
  const issues:string[]=[];
  if (!channel.sound) issues.push("sound");
  if (!channel.enableVibrate) issues.push("vibration");
  if (channel.importance<high) issues.push("banners");
  return issues;
}

/** Older builds combine exact and full-screen checks into one boolean.
 * If the lock-screen gate is closed, timing cannot be inferred from it. */
export function legacyTiming(api:number,combined?:boolean,full?:boolean) {
  if(api<31 || combined===true) return true;
  return api<34 || full===true ? combined : undefined;
}
