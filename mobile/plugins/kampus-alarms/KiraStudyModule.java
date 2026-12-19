package app.kampusone.alarms;

import android.content.Context;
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
    return v!=null && "en".equals(v.getLocale().getLanguage())
      && !v.isNetworkConnectionRequired()
      && (v.getFeatures()==null || !v.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED));
  }
  private void start(String id,String script,int status,boolean alternate) {
    if(!id.equals(active))return;
    try {
      if(status!=TextToSpeech.SUCCESS) {complete(id,NO_VOICE);return;}
      // Android's installed voice list is unordered. Select the same pair each
      // time and never trigger a network voice or an automatic language download.
      ArrayList<Voice> voices=new ArrayList<>();
      for(Voice v:engine.getVoices()) if(usable(v)) voices.add(v);
      Collections.sort(voices,(a,b)->{
        int locale=Boolean.compare(Locale.US.equals(b.getLocale()),Locale.US.equals(a.getLocale()));
        if(locale!=0)return locale;
        int quality=Integer.compare(b.getQuality(),a.getQuality());
        return quality!=0?quality:a.getName().compareTo(b.getName());
      });
      Voice first=null;
      for(Voice v:voices) if(engine.setVoice(v)==TextToSpeech.SUCCESS){first=v;break;}
      if(first==null){complete(id,NO_VOICE);return;}
      boolean distinct=false;
      if(alternate) {
        for(Voice v:voices) {
          if(!v.getName().equals(first.getName()) && engine.setVoice(v)==TextToSpeech.SUCCESS) {
            distinct=true;break;
          }
        }
        if(!distinct) {
          if(engine.setVoice(first)!=TextToSpeech.SUCCESS){complete(id,NO_VOICE);return;}
          engine.setPitch(0.88f);
        }
      }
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
