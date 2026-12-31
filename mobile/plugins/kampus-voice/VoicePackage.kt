package app.kampusone.voice

import android.app.NotificationManager
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import android.os.Build
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.*
import com.facebook.react.uimanager.ViewManager
import kotlinx.coroutines.*

class VoicePackage : ReactPackage {
    override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> = listOf(VoiceModule(reactContext))
    override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*,*>> = emptyList()
}

class VoiceModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    private val scope=CoroutineScope(SupervisorJob()+Dispatchers.Main.immediate)
    override fun getName() = "KampusVoice"
    private val send: (String)->Unit = { action ->
        if(context.hasActiveReactInstance())context.emitDeviceEvent("KampusVoice",action)
    }
    private val visible: ()->Boolean = {context.currentActivity?.hasWindowFocus()==true}
    override fun initialize(){super.initialize(); CallEvents.listener=send; CallEvents.appVisible=visible}
    private fun returnToPreviousApp(id:String) {
        val origin=CallEvents.returnAfter.get()
        if(origin!=id || !CallEvents.returnAfter.compareAndSet(origin,null))return
        scope.launch {
            val activity=context.currentActivity ?: return@launch
            if(!activity.isFinishing && !activity.isDestroyed) activity.moveTaskToBack(true)
        }
    }
    override fun invalidate(){
        if(CallEvents.listener===send)CallEvents.listener=null
        if(CallEvents.appVisible===visible)CallEvents.appVisible=null
        scope.cancel()
        super.invalidate()
    }
    private fun job(p:Promise,block:suspend()->Any?) {
        scope.launch {
            try{p.resolve(block())}
            catch(_:Exception){p.reject("VOICE_FAILED","Voice audio is unavailable. Check microphone access and try again.")}
        }
    }
    private fun service(id:String)=VoiceService.current?.takeIf {it.id==id} ?: error("Call has ended")
    @ReactMethod fun account(user:String) {
        CallEvents.account(context).edit().putString("user",user).apply()
        if(user.isEmpty()) {
            CallEvents.pending.set(null)
            CallEvents.returnAfter.set(null)
            scope.launch {VoiceService.current?.close()}
        }
    }
    @ReactMethod fun fullScreenAlerts(user:String,p:Promise)=job(p) {
        if (user.isBlank() || CallEvents.account(context).getString("user",null)!=user) null
        else {
            VoiceNotifications.create(context)
            Build.VERSION.SDK_INT<34 || context.getSystemService(NotificationManager::class.java).canUseFullScreenIntent()
        }
    }
    @ReactMethod fun openCallAlertSettings(p:Promise)=job(p) {
        check(Build.VERSION.SDK_INT>=34)
        val activity=context.currentActivity ?: error("Activity unavailable")
        activity.startActivity(Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT,
            Uri.parse("package:"+context.packageName)))
        true
    }
    @ReactMethod fun pending(p:Promise){
        val value=CallEvents.pending.getAndSet(null)
        p.resolve(value)
        if(value!=null) {
            val event=org.json.JSONObject(value)
            if(event.optString("action")=="decline") returnToPreviousApp(event.optString("room"))
        }
    }
    @ReactMethod fun dismiss(id:String){VoiceNotifications.dismiss(context,id)}
    @ReactMethod fun prepare(id:String,thread:String,user:String,title:String,p:Promise)=job(p){
        check(context.currentActivity!=null)
        val current=VoiceService.current
        if(current!=null)check(current.id==id)
        else {
            val command=Intent(context,VoiceService::class.java).putExtra("room",id).putExtra("thread",thread).putExtra("user",user).putExtra("title",title)
            if(Build.VERSION.SDK_INT>=26)context.startForegroundService(command) else context.startService(command)
            withTimeout(4500){while(VoiceService.current?.id!=id)delay(60)}
        }
        true
    }
    @ReactMethod fun invite(id:String,thread:String,user:String,caller:String,expires:Double,avatar:String) {
        scope.launch {
            if (CallEvents.account(context).getString("user",null)!=user || VoiceService.current!=null) return@launch
            runCatching { VoiceNotifications.incoming(context,id,thread,user,caller,expires.toLong(),avatar) }
        }
    }
    @ReactMethod fun presentation(id:String,state:String,muted:Boolean,since:Double,avatar:String) {
        scope.launch { VoiceService.current?.takeIf{it.id==id}?.present(state,muted,since.toLong(),avatar) }
    }
    @ReactMethod fun open(id:String,servers:String,starter:Boolean,p:Promise)=job(p){service(id).open(servers,starter);true}
    @ReactMethod fun receive(id:String,signals:String) { scope.launch { runCatching { service(id).receive(signals) } } }
    @ReactMethod fun answered(id:String) { scope.launch { runCatching { service(id).answered() } } }
    @ReactMethod fun mute(id:String,on:Boolean,p:Promise)=job(p){service(id).mute(on);true}
    @ReactMethod fun speaker(id:String,on:Boolean,p:Promise)=job(p){service(id).speaker(on);true}
    @ReactMethod fun confirm(id:String,p:Promise)=job(p){service(id).let{ it.confirm();it.bytes().toDouble() }}
    @ReactMethod fun stop(id:String,p:Promise)=job(p){
        VoiceNotifications.dismiss(context,id)
        val bytes=VoiceService.current?.takeIf{it.id==id}?.let{val used=it.bytes();it.close();used.toDouble()} ?: 0.0
        returnToPreviousApp(id)
        bytes
    }
}
