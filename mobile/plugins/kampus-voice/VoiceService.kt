package app.kampusone.voice

import android.app.*
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioManager
import android.media.ToneGenerator
import android.net.TrafficStats
import android.os.*
import androidx.core.app.NotificationCompat
import android.graphics.Bitmap
import com.twilio.audioswitch.AudioDevice
import io.livekit.android.audio.AudioSwitchHandler
import kotlinx.coroutines.*
import org.json.JSONObject

/** One microphone foreground service, started only after an explicit action and foreground permission grant. */
class VoiceService : Service() {
    companion object { @Volatile var current: VoiceService?=null }
    private val scope=CoroutineScope(SupervisorJob()+Dispatchers.Main.immediate)
    var id=""
        private set
    private var thread=""
    private var title=""
    private var user=""
    private var peer:VoicePeer?=null
    private var audio:AudioSwitchHandler?=null
    private var tone:ToneGenerator?=null
    private var ear:PowerManager.WakeLock?=null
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
                // RN timers pause in the background. Native pulses keep the authenticated
                // control lease alive without persisting access tokens or recording audio.
                CallEvents.emit("pulse")
            }
        }
        return START_NOT_STICKY
    }
    /** Opens the microphone and starts looking for the other phone. */
    suspend fun open(servers:String,starter:Boolean) {
        check(peer==null && !ended)
        // Held to the ear like any call, unless a headset is there.
        audio=AudioSwitchHandler(applicationContext).apply {
            loggingEnabled=false
            preferredDeviceList=listOf(AudioDevice.BluetoothHeadset::class.java,AudioDevice.WiredHeadset::class.java,
                AudioDevice.Earpiece::class.java,AudioDevice.Speakerphone::class.java)
            start()
        }
        val room=id
        val fresh=withContext(Dispatchers.Default) { VoicePeer(applicationContext,servers,starter,scope,object:VoicePeer.Listener {
            override fun send(kind:String,data:JSONObject) { CallEvents.emit("signal|$room|"+JSONObject().put("kind",kind).put("data",data)) }
            override fun quality(level:String) { CallEvents.emit("quality|$room|$level") }
            override fun link(state:String) { linked(state) }
        }) }
        if(ended) { fresh.close(); error("Call has ended") }
        peer=fresh
        if(starter) ringing(true)
        fresh.begin()
    }
    private fun linked(state:String) {
        if(ended) return
        if(state=="connected") {
            ringing(false)
            offlineAt=0L
            if(!connected) { connected=true; since=System.currentTimeMillis(); near(true) }
        } else if(state=="reconnecting" && offlineAt==0L) offlineAt=SystemClock.elapsedRealtime()
        runCatching { show() }
        CallEvents.emit("link|$id|$state")
    }
    fun receive(signals:String) { peer?.receive(signals) }
    fun answered() { ringing(false); peer?.answered() }
    /** The caller hears the other phone ring, in the earpiece. */
    private fun ringing(on:Boolean) {
        if(on && tone==null) tone=runCatching { ToneGenerator(AudioManager.STREAM_VOICE_CALL,55).apply { startTone(ToneGenerator.TONE_SUP_RINGTONE) } }.getOrNull()
        else if(!on) { tone?.let { old -> runCatching { old.stopTone();old.release() } }; tone=null }
    }
    /** Turns the screen off while the phone is held to the ear, so a cheek cannot press a button. */
    private fun near(on:Boolean) {
        if(on && ear==null) {
            val power=getSystemService(PowerManager::class.java)
            if(power.isWakeLockLevelSupported(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK))
                ear=power.newWakeLock(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK,"kampusone:call").apply { setReferenceCounted(false);acquire(46*60*1000L) }
        } else if(!on) { ear?.let { old -> runCatching { if(old.isHeld) old.release(PowerManager.RELEASE_FLAG_WAIT_FOR_NO_PROXIMITY) } }; ear=null }
    }
    fun mute(on:Boolean) { checkNotNull(peer).mute(on) }
    fun speaker(on:Boolean) {
        val switch=checkNotNull(audio)
        val devices=switch.availableAudioDevices
        val device=if(on) devices.firstOrNull { it is AudioDevice.Speakerphone }
            else devices.firstOrNull { it is AudioDevice.BluetoothHeadset } ?: devices.firstOrNull { it is AudioDevice.WiredHeadset } ?: devices.firstOrNull { it is AudioDevice.Earpiece }
        check(device!=null)
        switch.selectDevice(device)
        if(connected) near(!on)
    }
    private fun release(){
        if(ended)return
        ended=true
        ringing(false)
        near(false)
        peer?.close()
        peer=null
        runCatching { audio?.stop() }
        audio=null
        scope.cancel()
        if(current===this)current=null
    }
    fun close(){ release(); stopSelf() }
    override fun onDestroy(){
        release()
        stopForeground(STOP_FOREGROUND_REMOVE)
        super.onDestroy()
    }
}
