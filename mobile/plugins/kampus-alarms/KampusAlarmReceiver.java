package app.kampusone.alarms;
import android.content.*;
import android.app.*;
import android.media.*;
import android.os.Build;
import org.json.JSONObject;
public class KampusAlarmReceiver extends BroadcastReceiver {
  @Override public void onReceive(Context context,Intent intent) {
    String id=intent.getStringExtra("alarmId");if(id==null)return;
    try { JSONObject alarm=KampusAlarmScheduler.alarm(context,id);if(alarm==null)return;
      if(!id.endsWith("~snooze"))KampusAlarmScheduler.schedule(context,id,KampusAlarmScheduler.next(alarm,System.currentTimeMillis()+1000));
      else KampusAlarmScheduler.prefs(context).edit().remove("snoozeAt").remove("snoozeId").apply();
      // Suppress stale broadcasts and snoozes if the student muted this Lagos day.
      if(KampusAlarmScheduler.mutedForDay(alarm,System.currentTimeMillis()))return;
      Intent service=new Intent(context,KampusAlarmService.class).setAction("ring").putExtra("alarm",alarm.toString());
      try {
        ComponentName launched=Build.VERSION.SDK_INT>=26?context.startForegroundService(service):context.startService(service);
        if(launched==null) notifyOnce(context,alarm);
      } catch (IllegalStateException | SecurityException denied) {
        // Some vendor ROMs block launching services from an inexact alarm.
        // Keep a normal notification when the OS allows it.
        notifyOnce(context,alarm);
      }
    } catch(Exception error) { android.util.Log.e("KampusAlarms","Alarm start failed",error); }
  }

  private static void notifyOnce(Context c,JSONObject alarm) {
    if(!KampusAlarmService.canDeliver(c,alarm))return;
    boolean audible=!"silent".equals(alarm.optString("sound","default")) &&
      (!KampusAlarmService.isClassReminder(alarm) || KampusAlarmService.classRingsToday(alarm));
    boolean vibration=alarm.optBoolean("vibration",true);
    String id=alarm.optString("id");
    String key="k1-"+(audible?"default":"silent")+"-"+vibration;
    NotificationManager manager=c.getSystemService(NotificationManager.class);
    long[] pattern=new long[]{0,350,180,350};
    if(Build.VERSION.SDK_INT>=26) {
      NotificationChannel channel=new NotificationChannel(key,"Campus reminders",NotificationManager.IMPORTANCE_HIGH);
      if(audible) channel.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM),
        new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build());
      else channel.setSound(null,null);
      if(vibration) channel.setVibrationPattern(pattern);
      channel.enableVibration(vibration);
      manager.createNotificationChannel(channel);
      NotificationChannel saved=manager.getNotificationChannel(key);
      if(saved==null || saved.getImportance()==NotificationManager.IMPORTANCE_NONE || (!audible && saved.getSound()!=null)) return;
    }
    Notification.Builder builder=Build.VERSION.SDK_INT>=26?new Notification.Builder(c,key):new Notification.Builder(c);
    if(Build.VERSION.SDK_INT<26){
      if(audible)builder.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM));
      if(vibration)builder.setVibrate(pattern);
      builder.setPriority(Notification.PRIORITY_HIGH);
    }
    manager.notify("reminder:"+id,73412,builder.setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
      .setCategory(Notification.CATEGORY_ALARM).setVisibility(Notification.VISIBILITY_PRIVATE)
      .setContentTitle(alarm.optString("label","KampusOne reminder"))
      .setContentText("Open KampusOne to review your reminder.").setAutoCancel(true)
      .setContentIntent(KampusAlarmScheduler.open(c,id)).build());
  }
}
