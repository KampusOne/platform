package app.kampusone.voice

import android.content.Intent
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
    override fun initialize(){super.initialize(); CallEvents.listener=send}
    override fun invalidate(){
        if(CallEvents.listener===send)CallEvents.listener=null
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
            scope.launch {VoiceService.current?.close()}
        }
    }
    @ReactMethod fun pending(p:Promise){p.resolve(CallEvents.pending.getAndSet(null))}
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
    @ReactMethod fun connect(id:String,url:String,token:String,p:Promise)=job(p){service(id).connect(url,token);true}
    @ReactMethod fun mute(id:String,on:Boolean,p:Promise)=job(p){service(id).mute(on);true}
    @ReactMethod fun speaker(id:String,on:Boolean,p:Promise)=job(p){service(id).speaker(on);true}
    @ReactMethod fun confirm(id:String,p:Promise)=job(p){service(id).let{ it.confirm();it.bytes().toDouble() }}
    @ReactMethod fun stop(id:String,p:Promise)=job(p){
        VoiceNotifications.dismiss(context,id)
        VoiceService.current?.takeIf{it.id==id}?.let{val bytes=it.bytes();it.close();bytes.toDouble()} ?: 0.0
    }
}
