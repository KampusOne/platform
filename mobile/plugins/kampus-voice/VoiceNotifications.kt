package app.kampusone.voice

import android.app.*
import android.content.*
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.*
import android.view.Gravity
import android.view.WindowManager
import android.widget.*
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService
import java.util.concurrent.atomic.AtomicReference
import org.json.JSONObject
import java.net.URL
import javax.net.ssl.HttpsURLConnection

internal object CallEvents {
    val pending = AtomicReference<String?>(null)
    @Volatile var listener: ((String) -> Unit)? = null
    fun emit(kind: String) { listener?.invoke(kind) }
    fun account(context: Context) = context.getSharedPreferences("voice", Context.MODE_PRIVATE)
    fun set(context: Context, action: String, room: String, thread: String, user: String) {
        if (account(context).getString("user", "") != user) return
        pending.set(JSONObject().put("action",action).put("room",room).put("thread",thread).put("recipient",user).toString())
        emit("pending")
    }
}

internal object VoiceNotifications {
    const val ACTIVE = 8462
    const val ONGOING_CHANNEL = "kampus-voice-ongoing-v1"
    const val RING_CHANNEL = "kampus-voice-ring-v1"
    fun create(context: Context) {
        if (Build.VERSION.SDK_INT >= 26) {
            val manager=context.getSystemService(NotificationManager::class.java)
            manager.createNotificationChannel(NotificationChannel(ONGOING_CHANNEL, "Ongoing voice calls", NotificationManager.IMPORTANCE_DEFAULT).apply {
                setSound(null,null)
                enableVibration(false)
            })
            manager.createNotificationChannel(NotificationChannel(RING_CHANNEL, "Incoming voice calls", NotificationManager.IMPORTANCE_HIGH).apply {
                setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE), AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).build())
                enableVibration(true)
                vibrationPattern=longArrayOf(0,500,700,500,700)
            })
        }
    }
    fun button(context: Context, action: String, room: String, thread: String, user: String, caller: String="", expires: Long=0): PendingIntent {
        val intent=Intent(context,IncomingActivity::class.java).setAction(action).putExtra("room",room)
            .putExtra("thread",thread).putExtra("recipient",user).putExtra("caller",caller).putExtra("expires",expires)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        return PendingIntent.getActivity(context,room.hashCode(),intent,PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }
    fun dismiss(context: Context, room: String) {
        context.getSystemService(NotificationManager::class.java).cancel(room,8461)
        context.getSharedPreferences("voice", Context.MODE_PRIVATE).edit().putString("stop",room).apply()
    }
    fun incoming(context: Context, room: String, thread: String, user: String, caller: String, expires: Long):Boolean {
        val ttl=(expires-System.currentTimeMillis()).coerceAtMost(40000)
        if (ttl<=0 || CallEvents.account(context).getString("stop",null)==room) return false
        create(context)
        val person=Person.Builder().setName(caller).setImportant(true).build()
        fun command(action: String)=button(context,action,room,thread,user,caller,expires)
        val full=command("show")
        val notification=NotificationCompat.Builder(context,RING_CHANNEL)
            .setSmallIcon(android.R.drawable.sym_call_incoming).setContentIntent(full)
            .setContentTitle(caller).setContentText("Incoming KampusOne voice call")
            .setStyle(NotificationCompat.CallStyle.forIncomingCall(person,command("decline"),command("accept")))
            .setCategory(NotificationCompat.CATEGORY_CALL).setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).setTimeoutAfter(ttl)
            .setOngoing(true).setOnlyAlertOnce(true).setFullScreenIntent(full,true)
            .setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE))
            .setVibrate(longArrayOf(0,500,700,500,700)).build()
        notification.flags=notification.flags or Notification.FLAG_INSISTENT
        val manager=context.getSystemService(NotificationManager::class.java)
        if(!manager.areNotificationsEnabled()) return false
        if(Build.VERSION.SDK_INT>=26 && manager.getNotificationChannel(RING_CHANNEL)?.importance==NotificationManager.IMPORTANCE_NONE) return false
        try { manager.notify(room,8461,notification) }
        catch (_: SecurityException) { return false }
        Handler(Looper.getMainLooper()).postDelayed({ dismiss(context,room) },ttl)
        return true
    }
}

class VoiceMessaging : ExpoFirebaseMessagingService() {
    override fun onMessageReceived(remoteMessage: RemoteMessage) {
        val data=remoteMessage.data
        if (data["kind"]!="voice-incoming" && data["kind"]!="voice-stop") {
            super.onMessageReceived(remoteMessage)
            return
        }
        val user=data["recipient"] ?: return
        if (CallEvents.account(this).getString("user",null)!=user) return
        val room=data["room"] ?: return
        val thread=data["thread"] ?: return
        if(data["kind"]=="voice-stop"){
            VoiceNotifications.dismiss(this,room)
            CallEvents.emit("reconcile")
            return
        }
        val expires=data["expires"]?.toLongOrNull() ?: return
        val shown=VoiceNotifications.incoming(this,room,thread,user,data["caller"] ?: "KampusOne",expires)
        CallEvents.emit("reconcile")
        val receipt=data["receipt"] ?: return
        val origin=data["origin"]?.trimEnd('/') ?: return
        if(!shown || origin !in setOf("https://platformp.divine-haze-54eb.workers.dev","https://mobile.kampusone.app/api")) return
        // This runs on the FCM service thread. No user credentials are needed or stored.
        runCatching {
            val conn=URL("$origin/v1/voice/displayed").openConnection() as HttpsURLConnection
            try {
                conn.instanceFollowRedirects=false
                conn.connectTimeout=1600; conn.readTimeout=1600
                conn.requestMethod="POST"; conn.doOutput=true
                conn.setRequestProperty("Content-Type","application/json")
                conn.outputStream.use{it.write(JSONObject().put("room",room).put("receipt",receipt).toString().toByteArray())}
                conn.responseCode
            }finally{conn.disconnect()}
        }
    }
}

// Only explicit immutable PendingIntents can request an answer. Never accept calls via an exported link.
class IncomingActivity : Activity() {
    private val handler = Handler(Looper.getMainLooper())
    private val room get()=intent.getStringExtra("room").orEmpty()
    private val user get()=intent.getStringExtra("recipient").orEmpty()
    private val expiry get()=intent.getLongExtra("expires",0L)
    private val watch = object: Runnable {
        override fun run(){
            if (expired()) finish() else handler.postDelayed(this,500)
        }
    }
    private fun expired() = System.currentTimeMillis()>=expiry || CallEvents.account(this).getString("stop",null)==room ||
        CallEvents.account(this).getString("user",null)!=user

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        val action=intent.action
        if (room.isBlank() || user.isBlank()) { finish(); return }
        if (action=="return" || action=="leave") { forward(action); return }
        if (expired()) { finish(); return }
        if (action=="accept" || action=="decline") { forward(action); return }
        if (Build.VERSION.SDK_INT>=27) {setShowWhenLocked(true);setTurnScreenOn(true)}
        else window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
        val screen=LinearLayout(this).apply {
            orientation=LinearLayout.VERTICAL
            gravity=Gravity.CENTER
            setPadding(48,40,48,40)
            background=GradientDrawable(GradientDrawable.Orientation.TL_BR,intArrayOf(Color.rgb(116,59,41),Color.rgb(48,29,25),Color.rgb(129,58,32)))
        }
        fun label(value:String,size:Float) = TextView(this).apply {
            text=value; textSize=size; gravity=Gravity.CENTER; setTextColor(Color.WHITE); setPadding(8,24,8,24)
        }
        screen.addView(label("KampusOne  ·  Voice call",17f))
        screen.addView(label(intent.getStringExtra("caller") ?: "Incoming call",32f))
        val options=LinearLayout(this).apply { gravity=Gravity.CENTER;setPadding(0,120,0,0) }
        fun option(title:String,act:String,tint:Int){
            options.addView(Button(this).apply {
                text=title; isAllCaps=false; textSize=17f; setTextColor(Color.WHITE)
                setPadding(54,24,54,24)
                background=GradientDrawable().apply { setColor(tint); cornerRadius=96f }
                setOnClickListener { if(!expired())forward(act) else finish() }
            },LinearLayout.LayoutParams(-2,-2).apply{setMargins(14,0,14,0)})
        }
        option("Decline","decline",Color.rgb(180,48,41));option("Accept","accept",Color.rgb(33,118,82))
        screen.addView(options)
        setContentView(screen)
        handler.post(watch)
    }
    private fun forward(action:String) {
        if (CallEvents.account(this).getString("user",null)==user) {
            if (action=="decline" || action=="accept") VoiceNotifications.dismiss(this,room)
            if (action=="leave") VoiceService.current?.takeIf {it.id==room}?.stopSelf()
            CallEvents.set(this,action,room,intent.getStringExtra("thread").orEmpty(),user)
            packageManager.getLaunchIntentForPackage(packageName)?.let {
                startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP))
            }
        }
        finish()
    }
    override fun onDestroy(){handler.removeCallbacksAndMessages(null);super.onDestroy()}
}
