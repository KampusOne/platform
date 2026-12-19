package app.kampusone.voice

import android.app.*
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.TrafficStats
import android.os.*
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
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
    private fun traffic():Long {
        val uid=android.os.Process.myUid()
        return (TrafficStats.getUidRxBytes(uid)+TrafficStats.getUidTxBytes(uid)).coerceAtLeast(0L)
    }
    // App UID deltas are an upper-bound estimate, never invoice units.
    fun bytes()=(traffic()-baseline).coerceAtLeast(0L)
    fun confirm() { confirmedAt=SystemClock.elapsedRealtime() }
    private fun show(){
        val person=Person.Builder().setName(title).setImportant(true).build()
        val builder=NotificationCompat.Builder(this,VoiceNotifications.ONGOING_CHANNEL)
            .setSmallIcon(android.R.drawable.sym_call_outgoing)
            .setContentIntent(VoiceNotifications.button(this,"return",id,thread,user))
            .setOngoing(true).setOnlyAlertOnce(true).setSilent(true)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setStyle(NotificationCompat.CallStyle.forOngoingCall(person,VoiceNotifications.button(this,"leave",id,thread,user)))
            .setContentTitle(title).setContentText(if (connected) "Ongoing voice call" else "Calling…")
        if(connected)builder.setUsesChronometer(true).setWhen(System.currentTimeMillis())
        if(Build.VERSION.SDK_INT>=30) startForeground(VoiceNotifications.ACTIVE,builder.build(),ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
        else startForeground(VoiceNotifications.ACTIVE,builder.build())
    }
    override fun onBind(intent:Intent?):IBinder?=null
    override fun onStartCommand(intent:Intent?, flags:Int, startId:Int):Int {
        if(intent==null || id.isNotBlank())return START_NOT_STICKY
        id=intent.getStringExtra("room").orEmpty()
        user=intent.getStringExtra("user").orEmpty()
        thread=intent.getStringExtra("thread").orEmpty()
        title=intent.getStringExtra("title")?.takeIf{it.isNotBlank()} ?: "Voice call"
        if (id.isEmpty() || CallEvents.account(this).getString("user",null)!=user) { stopSelf();return START_NOT_STICKY }
        try {
            VoiceNotifications.create(this)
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
                    if (offlineAt==0L){ offlineAt=now; CallEvents.emit("reconnecting") }
                    if (now-offlineAt>21000 || state==Room.State.DISCONNECTED){
                        CallEvents.emit("lost"); close(); break
                    }
                } else if(connected && offlineAt!=0L) {
                    offlineAt=0L; CallEvents.emit("connected")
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
        connected=true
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
