package app.kampusone.alarms;

import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import com.facebook.react.bridge.*;
import com.facebook.react.modules.core.DeviceEventManagerModule;
import java.util.ArrayList;

/** Offline first. Online recognition is only started by the student's separate opt-in control. */
public final class KiraDictationModule extends ReactContextBaseJavaModule {
  private final Handler main = new Handler(Looper.getMainLooper());
  private Session session;

  KiraDictationModule(ReactApplicationContext context) { super(context); }
  @Override public String getName() { return "KiraDictation"; }
  @ReactMethod public void addListener(String eventName) {}
  @ReactMethod public void removeListeners(double count) {}

  @ReactMethod public void start(String key, Promise result) { begin(key, false, result); }
  @ReactMethod public void startSystem(String key, Promise result) { begin(key, true, result); }
  private void begin(String key, boolean system, Promise result) {
    main.post(() -> {
      try {
        if (session != null || (system ? !SpeechRecognizer.isRecognitionAvailable(getReactApplicationContext())
            : Build.VERSION.SDK_INT < 31 || !SpeechRecognizer.isOnDeviceRecognitionAvailable(getReactApplicationContext()))) {
          result.resolve(false);
          return;
        }
        session = new Session(key, system ? SpeechRecognizer.createSpeechRecognizer(getReactApplicationContext())
            : SpeechRecognizer.createOnDeviceSpeechRecognizer(getReactApplicationContext()),system);
        session.listen();
        result.resolve(true);
      } catch (RuntimeException ex) {
        if (session != null && session.key.equals(key)) session.release();
        result.resolve(false);
      }
    });
  }
  @ReactMethod public void finish(String key, boolean cancel) {
    main.post(() -> {
      Session target = session;
      if (target == null || !target.key.equals(key)) return;
      if (cancel) { target.release(); return; }
      target.stopping = true;
      main.postDelayed(() -> target.complete(false), 2200);
      try { target.recognizer.stopListening(); }
      catch (RuntimeException ex) { target.complete(false); }
    });
  }
  @Override public void invalidate() {
    main.post(() -> { if (session != null) session.release(); });
    super.invalidate();
  }

  private final class Session implements RecognitionListener {
    private final String key;
    private final SpeechRecognizer recognizer;
    private final StringBuilder committed = new StringBuilder();
    private String partial = "";
    private boolean stopping;
    private long lastLevel;
    private int localeIndex, transientRetries;
    private final ArrayList<String> languages = new ArrayList<>();

    private final boolean useSystem;
    Session(String key, SpeechRecognizer recognizer, boolean system) {
      useSystem=system;
      this.key = key;
      java.util.Locale preferred = java.util.Locale.getDefault();
      if ("en".equals(preferred.getLanguage())) languages.add(preferred.toLanguageTag());
      for(String tag : new String[]{"en-US", "en-GB", "en"}) {
        if(!languages.contains(tag)) languages.add(tag);
      }
      this.recognizer = recognizer;
      recognizer.setRecognitionListener(this);
    }
    void listen() {
      if (session != this || stopping) return;
      Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
      i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
      i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, languages.get(localeIndex));
      i.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS,true);
      i.putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE,!useSystem);
      recognizer.startListening(i);
    }
    void release() {
      if (session != this) return;
      session = null;
      try { recognizer.cancel(); } catch (RuntimeException ignored) {}
      try { recognizer.destroy(); } catch (RuntimeException ignored) {}
    }
    String phrase(Bundle bundle) {
      ArrayList<String> matches = bundle == null ? null : bundle.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
      return matches == null || matches.isEmpty() ? "" : matches.get(0).trim();
    }
    void emit(String kind, float value) {
      if (session != this) return;
      WritableMap event = Arguments.createMap();
      event.putString("id",key);
      event.putString("kind",kind);
      if (!kind.equals("level")) event.putString("text",(committed.toString()+partial).trim());
      event.putDouble("level",value);
      getReactApplicationContext().getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class).emit("kiraDictation",event);
    }
    void complete(boolean error) {
      if (session != this) return;
      try { emit(error ? "error" : "done",0); }
      finally { release(); }
    }
    @Override public void onPartialResults(Bundle data) {
      String value=phrase(data);
      if (!value.isEmpty()) { partial=value; emit("text",0); }
    }
    @Override public void onResults(Bundle data) {
      String value=phrase(data);
      if (!value.isEmpty()) {partial=value;transientRetries=0;}
      if (!partial.isEmpty()) committed.append(partial).append(' ');
      partial="";
      if (stopping) { complete(false); return; }
      emit("text",0);
      main.postDelayed(() -> {
        try { listen(); } catch (RuntimeException ex) { complete(true); }
      }, 140);
    }
    @Override public void onRmsChanged(float rms) {
      long now=android.os.SystemClock.elapsedRealtime();
      if(now-lastLevel>=80 && Float.isFinite(rms)) { lastLevel=now; emit("level",rms); }
    }
    @Override public void onError(int code) {
      if(session!=this)return;
      boolean silence=code==SpeechRecognizer.ERROR_NO_MATCH || code==SpeechRecognizer.ERROR_SPEECH_TIMEOUT;
      boolean language=code==SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED || code==SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE;
      // Try another English locale without changing the selected service. A pause between
      // phrases or a temporary audio focus loss does not disable dictation.
      if(!stopping && ((language && ++localeIndex<languages.size()) ||
           ((silence || code==SpeechRecognizer.ERROR_RECOGNIZER_BUSY) && transientRetries++<2))) {
        if(!partial.isEmpty()){committed.append(partial).append(' ');partial="";}
        main.postDelayed(()->{try{listen();}catch(RuntimeException ex){complete(true);}},language?150:380);
        return;
      }
      complete(!stopping && !silence);
    }
    @Override public void onReadyForSpeech(Bundle params) { emit("level",0); }
    @Override public void onBeginningOfSpeech() {}
    @Override public void onBufferReceived(byte[] audio) {}
    @Override public void onEndOfSpeech() {}
    @Override public void onEvent(int eventType, Bundle params) {}
  }
}
