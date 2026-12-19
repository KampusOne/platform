package app.kampusone.voice

import android.app.*
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.TrafficStats
import android.os.*
import androidx.core.app.NotificationCompat
import android.graphics.Bitmap
import com.twilio.audioswitch.AudioDevice
import io.livekit.android.LiveKit
import io.livekit.android.audio.AudioSwitchHandler
import io.livekit.android.room.Room
import kotlinx.coroutines.*

/** One microphone foreground service, started only after an explicit action and foreground permission grant. */
class VoiceService : Service() {
    companion object { @Volatile var current: VoiceService?=null }
    private val scope=CoroutineScope(SupervisorJob()+Dispatchers.Main.immediate)
    var id=""
        private set
    private var thread=""
    private var title=""
    private var user=""
    private var room:Room?=null
    private var startedAt=0L
    private var confirmedAt=0L
    private var offlineAt=0L
    private var baseline=0L
    private var connected=false
    private var ended=false
    private var phase="calling"
    private var since=0L
    private var muted=false
    private var imageRef=""
    private var photo:Bitmap?=null
    private var hasDisplayedPicture=false
    private fun traffic():Long {
        val uid=android.os.Process.myUid()
        return (TrafficStats.getUidRxBytes(uid)+TrafficStats.getUidTxBytes(uid)).coerceAtLeast(0L)
    }
    // App UID deltas are an upper-bound estimate, never invoice units.
    fun bytes()=(traffic()-baseline).coerceAtLeast(0L)
    fun confirm() { confirmedAt=SystemClock.elapsedRealtime() }
    // Keep the native chronometer and React surface on the same clock, including
    // late group joins and route changes. Never restart a timer on an audio toggle.
    fun present(state:String,silent:Boolean,origin:Long,avatar:String) {
        if(ended) return
        var refresh=state!=phase || silent!=muted || (connected && origin!=since)
        phase=state
        muted=silent
        if(connected) since=origin.coerceAtMost(System.currentTimeMillis())
        if(avatar!=imageRef) {
            imageRef=avatar
            hasDisplayedPicture=false
            photo=CallArtwork.portrait(this,title,avatar)
            refresh=true
        }
        if(!hasDisplayedPicture) CallArtwork.displayed(avatar)?.let {
            photo=it
            hasDisplayedPicture=true
            refresh=true
        }
        if(refresh) runCatching { show() }
    }

    private fun control(action:String):PendingIntent {
        val intent=Intent(this,VoiceService::class.java).setAction(action)
            .putExtra("room",id).putExtra("recipient",user)
        return PendingIntent.getService(this,id.hashCode(),intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    private fun show(){
        val person=CallArtwork.person(title,photo)
        val status=when {
            offlineAt!=0L || phase=="reconnecting" -> "Reconnecting…"
            connected && muted -> "Microphone muted"
            connected -> "Ongoing voice call"
            phase=="ringing" -> "Ringing…"
            phase=="connecting" -> "Connecting…"
            else -> "Calling…"
        }
        val builder=NotificationCompat.Builder(this,VoiceNotifications.ONGOING_CHANNEL)
            .setSmallIcon(android.R.drawable.sym_call_outgoing)
            .setContentIntent(VoiceNotifications.button(this,"return",id,thread,user))
            .setOngoing(true).setOnlyAlertOnce(true).setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setStyle(NotificationCompat.CallStyle.forOngoingCall(person,control("leave")))
            .setContentTitle(title).setContentText(status).setSubText(status)
            .setShowWhen(connected)
        if(connected) {
            builder.setUsesChronometer(true).setWhen(since)
            builder.addAction(android.R.drawable.ic_btn_speak_now,if(muted) "Unmute" else "Mute",
                control(if(muted) "unmute" else "mute"))
        }
        if(Build.VERSION.SDK_INT>=30) startForeground(VoiceNotifications.ACTIVE,builder.build(),ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
        else startForeground(VoiceNotifications.ACTIVE,builder.build())
    }
    override fun onBind(intent:Intent?):IBinder?=null
    override fun onStartCommand(intent:Intent?, flags:Int, startId:Int):Int {
        if(intent==null)return START_NOT_STICKY
        val action=intent.action
        if(action!=null) {
            // Notification-only controls never open the app, access a different
            // account or restart a call whose service was already destroyed.
            if(id.isEmpty()) stopSelf(startId)
            else if(!ended && intent.getStringExtra("room")==id && intent.getStringExtra("recipient")==user &&
                CallEvents.account(this).getString("user",null)==user && action in setOf("leave","mute","unmute")) {
                CallEvents.emit("control:$action:$id")
                // Native audio still ends promptly if the React runtime is suspended.
                if(action=="leave") scope.launch { delay(500); if(!ended) close() }
            }
            return START_NOT_STICKY
        }
        if(id.isNotBlank())return START_NOT_STICKY
        id=intent.getStringExtra("room").orEmpty()
        user=intent.getStringExtra("user").orEmpty()
        thread=intent.getStringExtra("thread").orEmpty()
        title=intent.getStringExtra("title")?.takeIf{it.isNotBlank()} ?: "Voice call"
        if (id.isEmpty() || CallEvents.account(this).getString("user",null)!=user) { stopSelf();return START_NOT_STICKY }
        try {
            VoiceNotifications.create(this)
            photo=CallArtwork.portrait(this,title,"")
            show()
        } catch (_: Exception) { CallEvents.emit("failed");stopSelf();return START_NOT_STICKY }
        current=this
        baseline=traffic()
        startedAt=SystemClock.elapsedRealtime()
        confirm()
        scope.launch {
            while(isActive){
                delay(2000)
                val now=SystemClock.elapsedRealtime()
                if (now-confirmedAt>31000 || now-startedAt>45*60*1000 || CallEvents.account(this@VoiceService).getString("user",null)!=user) {
                    CallEvents.emit("lost"); close(); break
                }
                val state=room?.state
                if(connected && state!=Room.State.CONNECTED){
                    if (offlineAt==0L){ offlineAt=now; runCatching { show() }; CallEvents.emit("reconnecting") }
                    if (now-offlineAt>21000 || state==Room.State.DISCONNECTED){
                        CallEvents.emit("lost"); close(); break
                    }
                } else if(connected && offlineAt!=0L) {
                    offlineAt=0L; runCatching { show() }; CallEvents.emit("connected")
                }
                // RN timers pause in the background. Native pulses keep the authenticated
                // control lease alive without persisting access tokens or recording audio.
                CallEvents.emit("pulse")
            }
        }
        return START_NOT_STICKY
    }
    suspend fun connect(url:String,token:String) {
        check(room==null && !ended)
        val fresh=LiveKit.create(appContext=applicationContext)
        room=fresh
        withTimeout(20000){
            fresh.connect(url,token)
            check(!ended && fresh.localParticipant.setMicrophoneEnabled(true))
        }
        check(!ended)
        connected=true
        since=System.currentTimeMillis()
        val audio=fresh.audioHandler as? AudioSwitchHandler
        if(audio?.selectedAudioDevice is AudioDevice.Speakerphone) {
            audio.availableAudioDevices.firstOrNull { it is AudioDevice.Earpiece }?.let{audio.selectDevice(it)}
        }
        show()
    }
    suspend fun mute(on:Boolean) { check(room?.localParticipant?.setMicrophoneEnabled(!on)==true) }
    fun speaker(on:Boolean) {
        val audio=room?.audioHandler as? AudioSwitchHandler ?: error("Audio unavailable")
        val device=audio.availableAudioDevices.firstOrNull { if (on) it is AudioDevice.Speakerphone else it is AudioDevice.Earpiece }
        check(device!=null)
        audio.selectDevice(device)
    }
    private fun release(){
        if(ended)return
        ended=true
        scope.cancel()
        runCatching {room?.disconnect()}
        runCatching {room?.release()}
        room=null
        if(current===this)current=null
    }
    fun close(){ release(); stopSelf() }
    override fun onDestroy(){
        release()
        stopForeground(STOP_FOREGROUND_REMOVE)
        super.onDestroy()
    }
}
