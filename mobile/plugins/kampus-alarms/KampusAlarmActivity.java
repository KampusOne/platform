package app.kampusone.alarms;

import android.app.Activity;
import android.content.Intent;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.content.res.ColorStateList;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.widget.*;
import java.util.Calendar;
import java.util.Locale;
import java.util.TimeZone;
import org.json.JSONObject;

/** The lock screen also runs when the React Native app is not running. */
public class KampusAlarmActivity extends Activity {
  private static final int CREAM = 0xFFFFF6EF, PEACH = 0xFFF6BA91, TERRACOTTA = 0xFFB44B2D;
  private final Handler handler = new Handler(Looper.getMainLooper());
  private TextView title, caption, dismiss, snooze;
  private Clock clock;
  private String alarmId;
  private boolean exam;
  private int snoozeMinutes, waiting;
  private boolean closing;

  private final Runnable refresh = new Runnable() {
    @Override public void run() {
      if (closing) return;
      try {
        String value = KampusAlarmScheduler.prefs(KampusAlarmActivity.this).getString("active", null);
        if (value == null) {
          if (alarmId == null && waiting++ < 8) handler.postDelayed(this, 100);
          else finish();
          return;
        }
        JSONObject active = new JSONObject(value);
        if (active.optLong("endsAt") <= System.currentTimeMillis()) { finish(); return; }
        if (!active.getString("id").equals(alarmId)) bind(active);
        clock.invalidate();
        handler.postDelayed(this, 1000);
      } catch (Exception invalidAlarm) { finish(); }
    }
  };

  private static String clean(JSONObject alarm, String key) {
    String s = alarm.optString(key, "").trim();
    return s.equalsIgnoreCase("null") || s.equalsIgnoreCase("undefined") ? "" : s;
  }
  private void bind(JSONObject active) throws Exception {
    alarmId = active.getString("id");
    boolean academic = KampusAlarmService.isClassReminder(active);
    exam = !academic && !clean(active, "exam_id").isEmpty();
    String name = clean(active, "label");
    if (academic) {
      String code = clean(active, "course_code");
      String subject = clean(active, "course_title");
      if (!code.isEmpty()) name = code;
      else if (!subject.isEmpty()) name = subject;
    }
    title.setText(name.isEmpty() ? (academic ? "Your class" : "Your reminder") : name);
    caption.setText(academic || exam ? "Coming up next" : "One step ahead");
    dismiss.setText(academic ? "Got it" : "Dismiss");
    snoozeMinutes = Math.max(1, Math.min(30, active.optInt("snooze_minutes", 5)));
    snooze.setContentDescription("Snooze for " + snoozeMinutes + (snoozeMinutes == 1 ? " minute" : " minutes"));
    snooze.setVisibility(academic ? View.GONE : View.VISIBLE);
    dismiss.setEnabled(true);
    if (Build.VERSION.SDK_INT < 26 || android.animation.ValueAnimator.areAnimatorsEnabled()) {
      caption.setAlpha(0f);
      caption.setTranslationY(dp(10));
      caption.animate().alpha(1f).translationY(0f).setDuration(340).start();
    }
  }
  private void complete(boolean later) {
    if (alarmId == null || closing) return;
    closing = true;
    if (later) KampusAlarmService.command(this, "snooze", alarmId, snoozeMinutes);
    else {
      KampusAlarmService.command(this, "dismiss", alarmId);
    }
    finish();
  }

  private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }
  private Typeface font(String name) {
    try { return Typeface.createFromAsset(getAssets(), "fonts/" + name + ".ttf"); }
    catch (RuntimeException missing) { return Typeface.DEFAULT_BOLD; }
  }
  private TextView text(int size, int color, String face) {
    TextView v = new TextView(this);
    v.setTextSize(size); v.setTextColor(color); v.setTypeface(font(face)); v.setGravity(Gravity.CENTER);
    return v;
  }
  private TextView button(boolean later) {
    TextView v = text(17, Color.WHITE, "inter-semibold");
    v.setText(later ? "Snooze" : "");
    v.setMinHeight(dp(58)); v.setPadding(dp(8), dp(12), dp(8), dp(12));
    GradientDrawable shape = new GradientDrawable();
    shape.setColor(later ? 0x23FFFFFF : TERRACOTTA);
    shape.setCornerRadius(dp(20));
    v.setBackground(new RippleDrawable(ColorStateList.valueOf(0x33FFFFFF), shape, null));
    v.setFocusable(true);
    v.setOnClickListener(view -> complete(later));
    v.setAccessibilityDelegate(new View.AccessibilityDelegate() {
      @Override public void onInitializeAccessibilityNodeInfo(View host, android.view.accessibility.AccessibilityNodeInfo info) {
        super.onInitializeAccessibilityNodeInfo(host, info); info.setClassName(Button.class.getName());
      }
    });
    return v;
  }

  private final class Clock extends View {
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Calendar time = Calendar.getInstance(TimeZone.getTimeZone("Africa/Lagos"));
    private final Typeface digits = font("lato-black");
    Clock() { super(KampusAlarmActivity.this); }
    @Override protected void onDraw(Canvas c) {
      super.onDraw(c);
      time.setTimeInMillis(System.currentTimeMillis());
      int hour = time.get(Calendar.HOUR_OF_DAY), minute = time.get(Calendar.MINUTE);
      String hh = String.format(Locale.US, "%02d", hour), mm = String.format(Locale.US, "%02d", minute);
      setContentDescription(hh + ":" + mm);
      float scale = Math.min(getWidth()/306f, getHeight()/166f);
      c.save(); c.translate(getWidth()/2f, getHeight()/2f); c.scale(scale, scale);
      paint.setTextAlign(Paint.Align.CENTER); paint.setTypeface(digits); paint.setTextSize(88);
      paint.setColor(PEACH); c.drawText(hh, 86, -6, paint);
      paint.setColor(0xFFCE8D70); c.drawText(mm, 86, 70, paint);
      c.translate(-77, 0);
      paint.setStrokeCap(Paint.Cap.ROUND);
      for (int i = 0; i < 60; i++) {
        paint.setStrokeWidth(i % 5 == 0 ? 3 : 1.5f);
        paint.setColor(i % 15 == 0 ? PEACH : i % 5 == 0 ? 0xAAE9B18E : 0x4DE9B18E);
        c.drawLine(0, -70, 0, i % 5 == 0 ? -61 : -67, paint); c.rotate(6);
      }
      paint.setColor(CREAM); paint.setStrokeWidth(5);
      c.save(); c.rotate((hour%12)*30 + minute*.5f); c.drawLine(0,0,0,-36,paint); c.restore();
      paint.setColor(PEACH); paint.setStrokeWidth(4);
      c.rotate(minute*6); c.drawLine(0,0,0,-52,paint); c.drawCircle(0,0,6,paint);
      c.restore();
    }
  }

  @Override public void onCreate(Bundle state) {
    super.onCreate(state);
    if (Build.VERSION.SDK_INT >= 27) { setShowWhenLocked(true); setTurnScreenOn(true); }
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    getWindow().setStatusBarColor(0xFF49251D);
    getWindow().setNavigationBarColor(0xFF191312);
    getWindow().getDecorView().setSystemUiVisibility(0);
    LinearLayout root = new LinearLayout(this);
    root.setFitsSystemWindows(true);
    root.setOrientation(LinearLayout.VERTICAL);
    root.setBackground(new GradientDrawable(GradientDrawable.Orientation.TR_BL,
      new int[]{0xFF603023, 0xFF2C1C18, 0xFF191312, 0xFF211713}));
    LinearLayout body = new LinearLayout(this);
    body.setOrientation(LinearLayout.VERTICAL);
    body.setPadding(dp(24), dp(12), dp(24), dp(26));
    root.addView(body,-1,-1);
    ScrollView scroll = new ScrollView(this);
    scroll.setFillViewport(true); scroll.setVerticalScrollBarEnabled(false);
    LinearLayout hero = new LinearLayout(this);
    hero.setGravity(Gravity.CENTER); hero.setOrientation(LinearLayout.VERTICAL);
    boolean compact = getResources().getConfiguration().screenHeightDp < 630;
    title = text(compact ? 34 : 41, CREAM, "lato-black");
    hero.addView(title, -1, -2);
    caption = text(29, PEACH, "caveat-600");
    caption.setPadding(0, dp(3), 0, dp(compact ? 25 : 58));
    hero.addView(caption, -1, -2);
    clock = new Clock();
    hero.addView(clock, -1, dp(compact ? 137 : 180));
    scroll.addView(hero, -1, -2);
    body.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
    LinearLayout actions = new LinearLayout(this);
    actions.setGravity(Gravity.CENTER);
    dismiss = button(false); dismiss.setEnabled(false);
    snooze = button(true); snooze.setVisibility(View.GONE);
    actions.addView(dismiss, new LinearLayout.LayoutParams(0, -2, 1));
    LinearLayout.LayoutParams right = new LinearLayout.LayoutParams(0, -2, 1);
    right.setMarginStart(dp(12)); actions.addView(snooze, right);
    body.addView(actions, -1, -2);
    setContentView(root);
  }
  @Override protected void onResume() { super.onResume(); handler.removeCallbacks(refresh); handler.post(refresh); }
  @Override protected void onPause() { handler.removeCallbacks(refresh); super.onPause(); }
  @Override protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent); setIntent(intent); alarmId = null; waiting = 0;
  }
}
