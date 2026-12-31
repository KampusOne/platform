package app.kampusone.alarms;
import android.app.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.media.*;
import android.net.Uri;
import android.os.*;
import org.json.JSONObject;
import java.io.File;
public class KampusAlarmService extends Service {
  static final String CHANNEL="kampusone-ringing-v1",MISSED="kampusone-missed-v1";
  private static final String QUIET="kampusone-vibrate-v1";
  static boolean fullScreenAllowed(Context context) {
    if(Build.VERSION.SDK_INT<34) return true;
    try {return context.getSystemService(NotificationManager.class).canUseFullScreenIntent();}
    catch(RuntimeException ignored){return false;}
  }
  static boolean vibrationOnly(JSONObject alarm) {
    return "silent".equals(alarm.optString("sound")) && alarm.optBoolean("vibration",false);
  }
  static boolean canDeliver(Context c,JSONObject alarm) {
    NotificationManager manager=c.getSystemService(NotificationManager.class);
    if(Build.VERSION.SDK_INT>=24 && !manager.areNotificationsEnabled())return false;
    boolean quiet=vibrationOnly(alarm);
    if(quiet) {
      Vibrator vibrator=(Vibrator)c.getSystemService(VIBRATOR_SERVICE);
      if(vibrator==null || !vibrator.hasVibrator())return false;
    }
    if(Build.VERSION.SDK_INT<26)return true;
    if(quiet){
      NotificationChannel channel=new NotificationChannel(QUIET,"Vibration-only alarms",NotificationManager.IMPORTANCE_HIGH);
      channel.setSound(null,null);
      channel.setVibrationPattern(new long[]{0,600,400,600,1000,600,400,600,1000,600,400,600});
      channel.enableVibration(true);
      manager.createNotificationChannel(channel);
    }
    NotificationChannel channel=manager.getNotificationChannel(quiet?QUIET:CHANNEL);
    // A user may have changed the channel to play a tone. Never ring on that channel.
    return channel==null ? !quiet : channel.getImportance()!=NotificationManager.IMPORTANCE_NONE &&
      (!quiet || (channel.getSound()==null && channel.shouldVibrate() && channel.getImportance()>=NotificationManager.IMPORTANCE_DEFAULT));
  }
  static final int NOTIFICATION_ID=73410;
  final Handler handler=new Handler(Looper.getMainLooper());
  MediaPlayer player; Vibrator vibrator; PowerManager.WakeLock wakeLock; JSONObject alarm;long firedAt;
  public static void command(Context c,String action,String id) { command(c,action,id,0); }
  public static void command(Context c,String action,String id,int snoozeMinutes) { Intent intent=new Intent(c,KampusAlarmService.class).setAction(action).putExtra("alarmId",id);if(snoozeMinutes>0)intent.putExtra("snoozeMinutes",Math.max(1,Math.min(30,snoozeMinutes)));try{c.startService(intent);}catch(Exception e){android.util.Log.w("KampusAlarms","Alarm action unavailable",e);} }
  @Override public IBinder onBind(Intent intent){return null;}
  PendingIntent action(String command){Intent intent=new Intent(this,KampusAlarmService.class).setAction(command).putExtra("alarmId",alarm.optString("id"));return PendingIntent.getService(this,command.hashCode(),intent,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);}
  static boolean isClassReminder(JSONObject alarm) {
    if (hasText(alarm, "timetable_entry_id")) return true;
    return !hasText(alarm, "exam_id") && (hasText(alarm, "class_starts_at") || hasText(alarm, "course_code"));
  }
  // Resolve at delivery, including after reboot. A dated class may displace a weekly one for just one day.
  static boolean classRingsToday(JSONObject alarm) {
    JSONObject plan = alarm.optJSONObject("classSounds");
    if (plan == null) return false;
    java.text.SimpleDateFormat clock = new java.text.SimpleDateFormat("yyyy-MM-ddEEE", java.util.Locale.US);
    clock.setTimeZone(java.util.TimeZone.getTimeZone("Africa/Lagos"));
    String today = clock.format(new java.util.Date());
    return plan.optBoolean(today.substring(0, 10), plan.optBoolean(today.substring(10), false));
  }
  private static boolean hasText(JSONObject alarm, String field) {
    String value = alarm.optString(field, "").trim();
    return !value.isEmpty() && !"null".equalsIgnoreCase(value) && !"undefined".equalsIgnoreCase(value);
  }
  void channels(){if(Build.VERSION.SDK_INT>=26){NotificationManager manager=getSystemService(NotificationManager.class);NotificationChannel ring=new NotificationChannel(CHANNEL,"Ringing alarms",NotificationManager.IMPORTANCE_HIGH);ring.setDescription("Dismiss or snooze your KampusOne alarm");ring.setSound(null,null);ring.enableVibration(false);manager.createNotificationChannel(ring);manager.createNotificationChannel(new NotificationChannel(MISSED,"Missed alarms",NotificationManager.IMPORTANCE_DEFAULT));}}
  Notification.Builder builder(String channel){return Build.VERSION.SDK_INT>=26?new Notification.Builder(this,channel):new Notification.Builder(this);}
  @Override public int onStartCommand(Intent intent,int flags,int startId){
    if(intent==null){stopSelf();return START_NOT_STICKY;}
    String action=intent.getAction();
    if("dismiss".equals(action)||"snooze".equals(action)){
      if(alarm!=null&&alarm.optString("id").equals(intent.getStringExtra("alarmId"))){
        if("snooze".equals(action)){int minutes=Math.max(1,Math.min(30,intent.getIntExtra("snoozeMinutes",alarm.optInt("snooze_minutes",5))));long at=System.currentTimeMillis()+minutes*60000L;KampusAlarmScheduler.prefs(this).edit().putString("snoozeId",alarm.optString("id")).putLong("snoozeAt",at).apply();KampusAlarmScheduler.schedule(this,alarm.optString("id")+"~snooze",at);}
        finish(action);
      } else if(alarm==null)stopSelf();
      return START_NOT_STICKY;
    }
    try {
      JSONObject incoming=new JSONObject(intent.getStringExtra("alarm"));
      if(alarm!=null){KampusAlarmScheduler.record(this,alarm,"missed",firedAt);stopAudio();handler.removeCallbacksAndMessages(null);}
      alarm=incoming;firedAt=System.currentTimeMillis();channels();
      boolean classAlarm=isClassReminder(alarm);
      String label=alarm.optString("label","KampusOne alarm");
      String courseCode=alarm.optString("course_code","").trim();
      String title=classAlarm&&!courseCode.isEmpty()?courseCode:label;
      String detail;
      if(classAlarm){
        int lead=Math.max(1,alarm.optInt("reminder_minutes",15));
        String starts=alarm.optString("class_starts_at","").trim(),venue=alarm.optString("venue","").trim();
        StringBuilder summary=new StringBuilder("Class in ").append(lead).append(" minutes");
        if(!starts.isEmpty())summary.append(" · ").append(starts);
        if(!venue.isEmpty())summary.append(" · ").append(venue);
        detail=summary.toString();
      }else detail="Time for your reminder · tap to open";
      Intent screen = new Intent(this,KampusAlarmActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_CLEAR_TOP);
      PendingIntent ringScreen = PendingIntent.getActivity(this,73411,screen,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
      boolean quiet=vibrationOnly(alarm);
      if(quiet && !canDeliver(this,alarm)){
        KampusAlarmScheduler.record(this,alarm,"missed",firedAt);
        alarm=null;
        stopSelf();
        return START_NOT_STICKY;
      }
      Notification.Builder alert=builder(quiet?QUIET:CHANNEL).setSmallIcon(android.R.drawable.ic_lock_idle_alarm).setContentTitle(title).setContentText(detail).setCategory(Notification.CATEGORY_ALARM).setOngoing(true).setVisibility(Notification.VISIBILITY_PUBLIC).setContentIntent(ringScreen);
      if(fullScreenAllowed(this))alert.setFullScreenIntent(ringScreen,true);
      if(quiet) {
        alert.setSound(null);
        if(Build.VERSION.SDK_INT<26)alert.setVibrate(new long[]{0,600,400,600,1000,600,400,600});
      }
      // Present the alarm controls with the start of audio, including when the activity is paused.
      if (Build.VERSION.SDK_INT >= 31) alert.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
      else if (Build.VERSION.SDK_INT < 26) alert.setPriority(Notification.PRIORITY_MAX);
      if (!classAlarm) alert.addAction(new Notification.Action.Builder(null, "Snooze", action("snooze")).build());
      Notification notification=alert.addAction(new Notification.Action.Builder(null, classAlarm ? "Got it" : "Dismiss", action("dismiss")).build()).build();
      try {
        startAlarmForeground(notification);
      } catch (SecurityException denied) {
        if (notification.fullScreenIntent==null) throw denied;
        // Permission changed between the check and posting. Keep the alarm
        // controls in the shade even when the lock-screen launch was denied.
        notification.fullScreenIntent=null;
        startAlarmForeground(notification);
      }
      JSONObject active=new JSONObject(alarm.toString()).put("firedAt",firedAt).put("endsAt",firedAt+180000);KampusAlarmScheduler.prefs(this).edit().putString("active",active.toString()).apply();
      KampusAlarmScheduler.record(this,alarm,"ringing",firedAt);
      sendBroadcast(new Intent(KampusAlarmModule.CHANGE_ACTION).setPackage(getPackageName()));
      wakeLock=((PowerManager)getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"KampusOne:alarm");wakeLock.acquire(185000);
      if((!classAlarm || classRingsToday(alarm)) && !alarm.optString("sound","default").equals("silent"))play();
      if(!quiet && alarm.optBoolean("vibration",true)){try{vibrator=(Vibrator)getSystemService(VIBRATOR_SERVICE);if(vibrator!=null){long[] pattern=new long[]{0,600,400,600,1000};if(Build.VERSION.SDK_INT>=26)vibrator.vibrate(VibrationEffect.createWaveform(pattern,0));else vibrator.vibrate(pattern,0);}}catch(RuntimeException unavailable){android.util.Log.w("KampusAlarms","Vibration unavailable",unavailable);}}
      handler.postDelayed(()->finish("missed"),180000);
    }catch(Exception e){android.util.Log.e("KampusAlarms","Unable to ring",e);finish("missed");}
    return START_NOT_STICKY;
  }
  private void startAlarmForeground(Notification notification){
    if(Build.VERSION.SDK_INT>=29)startForeground(NOTIFICATION_ID,notification,ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
    else startForeground(NOTIFICATION_ID,notification);
  }
  void play(){
    String selected=alarm==null?"default":alarm.optString("sound","default");
    File custom=selected.startsWith("media:")&&alarm!=null?KampusAlarmScheduler.alarmSoundFile(this,alarm.optString("id")):null;
    Uri defaultUri=RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
    if(defaultUri==null)defaultUri=RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
    if(defaultUri==null)defaultUri=RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
    try {
      player=new MediaPlayer();
      player.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
      if(custom!=null&&custom.exists()&&custom.length()>0)player.setDataSource(custom.getAbsolutePath());
      else {
        if(defaultUri==null)throw new IllegalStateException("This device has no alarm, notification, or ringtone sound");
        player.setDataSource(this,defaultUri);
      }
      player.setLooping(true);
      player.setVolume(1f,1f);
      player.setOnErrorListener((mp,what,extra)->{android.util.Log.w("KampusAlarms","Alarm audio error "+what+"/"+extra);return false;});
      player.prepare();
      player.start();
      if(!player.isPlaying())android.util.Log.w("KampusAlarms","Alarm audio did not enter playing state");
    }catch(Exception e){
      android.util.Log.e("KampusAlarms","Selected alarm sound failed; using device default",e);
      try{
        if(player!=null){player.release();player=null;}
        Uri fallback=RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
        if(fallback==null)fallback=RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
        if(fallback==null)fallback=RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
        player=MediaPlayer.create(this,fallback);
        if(player!=null){player.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());player.setLooping(true);player.setVolume(1f,1f);player.start();}
      }catch(Exception fallbackError){android.util.Log.e("KampusAlarms","Alarm audio fallback failed",fallbackError);}
    }
  }
  void finish(String outcome){
    handler.removeCallbacksAndMessages(null);stopAudio();
    if(alarm!=null){KampusAlarmScheduler.record(this,alarm,outcome,firedAt);if("missed".equals(outcome) && !vibrationOnly(alarm)){channels();Notification notice=builder(isClassReminder(alarm)?CHANNEL:MISSED).setSmallIcon(android.R.drawable.ic_lock_idle_alarm).setContentTitle("Missed alarm: "+alarm.optString("label","Reminder")).setContentText("Your alarm rang for three minutes. Check your timetable for what is next.").setAutoCancel(true).setContentIntent(KampusAlarmScheduler.open(this,alarm.optString("id"))).build();getSystemService(NotificationManager.class).notify(alarm.optString("id").hashCode(),notice);}}
    alarm=null;KampusAlarmScheduler.prefs(this).edit().remove("active").apply();sendBroadcast(new Intent(KampusAlarmModule.CHANGE_ACTION).setPackage(getPackageName()));stopForeground(STOP_FOREGROUND_REMOVE);stopSelf();
  }
  void stopAudio(){if(player!=null){try{player.stop();}catch(Exception ignored){}player.release();player=null;}if(vibrator!=null)vibrator.cancel();if(wakeLock!=null&&wakeLock.isHeld())wakeLock.release();}
  @Override public void onDestroy(){handler.removeCallbacksAndMessages(null);stopAudio();KampusAlarmScheduler.prefs(this).edit().remove("active").apply();super.onDestroy();}
}
