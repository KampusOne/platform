package app.kampusone.alarms;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import com.facebook.react.bridge.*;
import java.io.*;
import java.util.Locale;
import java.util.ArrayList;
import java.util.Collections;
import java.util.UUID;

public final class KiraStudyModule extends ReactContextBaseJavaModule {
  private final Context app;
  private final Handler main = new Handler(Looper.getMainLooper());
  private TextToSpeech engine;
  private String active;
  private Promise pending;
  private File output;
  private Runnable timeout;
  private static final String NO_VOICE = "Install an offline English voice in Android text-to-speech settings, then try again.";
  KiraStudyModule(ReactApplicationContext context) { super(context); app=context.getApplicationContext(); }
  @Override public String getName() {return "KiraStudy";}

  @ReactMethod public void readOffice(String uri, String ext, Promise promise) {
    new Thread(() -> {
      try {
        Uri parsed=Uri.parse(uri);
        File file=new File(parsed.getPath()).getCanonicalFile();
        if (!"file".equals(parsed.getScheme()) || !file.getPath().startsWith(app.getCacheDir().getCanonicalPath()+File.separator)
            || !("docx".equals(ext)||"xlsx".equals(ext))) throw new IOException();
        promise.resolve(new KiraOfficeReader().read(file,"docx".equals(ext)));
      } catch(Exception e) {
        promise.reject("OFFICE_READ","Could not read this file. Try an unlocked DOCX or XLSX with fewer pages or export it as PDF or CSV.");
      }
    },"kira-office").start();
  }

  private void complete(String id,String error) {
    if (active==null || !active.equals(id)) return;
    active=null;
    if(timeout!=null)main.removeCallbacks(timeout);
    if(engine!=null){engine.stop();engine.shutdown();engine=null;}
    if (error==null && output!=null && output.length()>44) pending.resolve(Uri.fromFile(output).toString());
    else { if(output!=null)output.delete(); pending.reject("KIRA_VOICE", error==null?NO_VOICE:error); }
    output=null;pending=null;
  }
  private static boolean usable(Voice v) {
    return v!=null && v.getLocale()!=null && "en".equals(v.getLocale().getLanguage())
      && !v.isNetworkConnectionRequired()
      && (v.getFeatures()==null || !v.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED));
  }
  @ReactMethod public void installVoice(Promise promise) {
    main.post(()->{
      try {
        Intent open=new Intent(TextToSpeech.Engine.ACTION_INSTALL_TTS_DATA);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        app.startActivity(open);
        promise.resolve(true);
      } catch(RuntimeException unavailable) {
        promise.reject("KIRA_VOICE",NO_VOICE);
      }
    });
  }
  private boolean select(Voice candidate) {
    if (!usable(candidate)) return false;
    try {
      return engine.setVoice(candidate)==TextToSpeech.SUCCESS && usable(engine.getVoice());
    } catch(RuntimeException unavailable) { return false; }
  }
  private void start(String id,String script,int status,boolean alternate) {
    if(!id.equals(active))return;
    try {
      if(status!=TextToSpeech.SUCCESS) {complete(id,NO_VOICE);return;}
      // Android's installed voice list is unordered. Select the same pair each
      // time and never trigger a network voice or an automatic language download.
      ArrayList<Voice> voices=new ArrayList<>();
      try {
        java.util.Set<Voice> installed=engine.getVoices();
        if(installed!=null) for(Voice v:installed) if(usable(v)) voices.add(v);
      } catch(RuntimeException ignored) { /* Some OEMs expose only their current voice. */ }
      // Some engines have a working local English voice before the full
      // catalogue is available. Never synthesize until the voice is verified.
      try {
        Voice current=engine.getVoice(), fallback=engine.getDefaultVoice();
        if(usable(current) && !voices.contains(current))voices.add(current);
        if(usable(fallback) && !voices.contains(fallback))voices.add(fallback);
      } catch(RuntimeException ignored) { /* The installed list may still work. */ }
      Locale region=Locale.getDefault();
      Collections.sort(voices,(a,b)->{
        int locale=Boolean.compare(region.equals(b.getLocale()),region.equals(a.getLocale()));
        if(locale!=0)return locale;
        int quality=Integer.compare(b.getQuality(),a.getQuality());
        return quality!=0?quality:a.getName().compareTo(b.getName());
      });
      Voice first=null;
      for(Voice v:voices) if(select(v)){first=v;break;}
      if(first==null && usable(engine.getVoice())) first=engine.getVoice();
      if(first==null) {
        // Older device engines can populate getVoice() only after an explicit
        // locale selection. Skip missing languages and any network-only voice.
        for(Locale locale:new Locale[]{new Locale("en",region.getCountry()),Locale.UK,Locale.US,Locale.ENGLISH}){
          try {
            if(engine.isLanguageAvailable(locale)<TextToSpeech.LANG_AVAILABLE)continue;
            if(engine.setLanguage(locale)>=TextToSpeech.LANG_AVAILABLE && usable(engine.getVoice())){
              first=engine.getVoice();break;
            }
          } catch(RuntimeException ignored) { /* Try the next installed locale. */ }
        }
      }
      if(first==null){complete(id,NO_VOICE);return;}
      boolean distinct=false;
      if(alternate) {
        for(Voice v:voices) {
          if(!v.getName().equals(first.getName()) && select(v)) {
            distinct=true;break;
          }
        }
        if(!distinct) {
          if(!usable(engine.getVoice()) && !select(first)){complete(id,NO_VOICE);return;}
          engine.setPitch(0.88f);
        }
      }
      if(!usable(engine.getVoice())){complete(id,NO_VOICE);return;}
      engine.setSpeechRate(alternate ? 1.01f : 0.96f);
      engine.setOnUtteranceProgressListener(new UtteranceProgressListener(){
        public void onStart(String key) {}
        public void onDone(String key){main.post(()->complete(key,null));}
        public void onError(String key){main.post(()->complete(key,NO_VOICE));}
      });
      output=new File(app.getCacheDir(),"kira-"+id+".wav");
      if(engine.synthesizeToFile(script,null,output,id)!=TextToSpeech.SUCCESS)complete(id,NO_VOICE);
    } catch(Exception e){complete(id,NO_VOICE);}
  }
  @ReactMethod public void narrate(String script,Promise promise){narratePart(script,false,promise);}
  @ReactMethod public void narratePart(String script,boolean alternate,Promise promise){
    main.post(()->{
      if(active!=null)complete(active,"Narration stopped.");
      String id=UUID.randomUUID().toString();active=id;pending=promise;
      if(script.trim().isEmpty() || script.length()>TextToSpeech.getMaxSpeechInputLength()){complete(id,"Choose a shorter passage.");return;}
      timeout=()->complete(id,"Audio took too long. Try again.");
      main.postDelayed(timeout,90000);
      try{engine=new TextToSpeech(app,status->main.post(()->start(id,script,status,alternate)));}
      catch(Exception e){complete(id,NO_VOICE);}
    });
  }
  @ReactMethod public void cancelNarration(){main.post(()->complete(active,"Narration stopped."));}
  @Override public void invalidate(){cancelNarration();super.invalidate();}
}
