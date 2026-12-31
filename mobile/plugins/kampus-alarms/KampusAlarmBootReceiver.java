package app.kampusone.alarms;
import android.content.*;
public class KampusAlarmBootReceiver extends BroadcastReceiver {
  @Override public void onReceive(Context context,Intent intent) {
    final Context app=context.getApplicationContext();
    final PendingResult pending=goAsync();
    new Thread(() -> {
      try {
        if (android.os.Build.VERSION.SDK_INT>=31 &&
            android.app.AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED.equals(intent.getAction())
            && !KampusAlarmScheduler.canSchedule(app)) return;
        KampusAlarmScheduler.restore(app);
      } catch(Exception error) {
        android.util.Log.e("KampusAlarms","Alarm restore failed",error);
      } finally {pending.finish();}
    },"kampus-alarm-restore").start();
  }
}
