package app.kampusone.voice

import android.app.*
import android.content.*
import android.graphics.Color
import android.graphics.Typeface
import android.view.View
import android.graphics.drawable.GradientDrawable
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.*
import android.view.Gravity
import android.view.WindowManager
import android.widget.*
import androidx.core.app.NotificationCompat
import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService
import java.util.concurrent.atomic.AtomicReference
import org.json.JSONObject
import java.net.URL
import javax.net.ssl.HttpsURLConnection

internal object CallEvents {
    val pending = AtomicReference<String?>(null)
    val returnAfter = AtomicReference<String?>(null)
    @Volatile var appVisible: (() -> Boolean)? = null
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
    fun button(context: Context, action: String, room: String, thread: String, user: String, caller: String="", expires: Long=0, avatar:String=""): PendingIntent {
        val intent=Intent(context,IncomingActivity::class.java).setAction(action).putExtra("room",room)
            .putExtra("thread",thread).putExtra("recipient",user).putExtra("caller",caller).putExtra("expires",expires).putExtra("avatar",avatar)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        return PendingIntent.getActivity(context,room.hashCode(),intent,PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }
    @Synchronized fun dismiss(context: Context, room: String) {
        context.getSystemService(NotificationManager::class.java).cancel(room,8461)
        context.getSharedPreferences("voice", Context.MODE_PRIVATE).edit().putString("stop",room).apply()
    }
    @Synchronized fun incoming(context: Context, room: String, thread: String, user: String, caller: String, expires: Long, avatar:String):Boolean {
        val ttl=(expires-System.currentTimeMillis()).coerceAtMost(40000)
        if (ttl<=0 || CallEvents.account(context).getString("stop",null)==room) return false
        val manager=context.getSystemService(NotificationManager::class.java)
        if(!manager.areNotificationsEnabled()) return false
        // Never replay the ringtone or launch another activity if the foreground
        // inbox and the data push describe the same authenticated invitation.
        if(manager.activeNotifications.any { it.id==8461 && it.tag==room }) return true
        create(context)
        val person=CallArtwork.person(caller,CallArtwork.portrait(context,caller,avatar))
        fun command(action: String)=button(context,action,room,thread,user,caller,expires,avatar)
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
        val avatar=data["avatar"]?.takeIf { it.matches(Regex("k1:avatar:([1-9]|[12][0-9]|3[01])")) }.orEmpty()
        val caller=data["caller"]?.trim()?.takeIf { it.isNotEmpty() } ?: "KampusOne"
        val shown=VoiceNotifications.incoming(this,room,thread,user,caller,expires,avatar)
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
    private var fromOutside = false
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
        fromOutside=CallEvents.appVisible?.invoke()!=true
        val action=intent.action
        if (room.isBlank() || user.isBlank()) { finish(); return }
        if (action=="return" || action=="leave") { forward(action); return }
        if (expired()) { finish(); return }
        if (action=="accept" || action=="decline") { forward(action); return }
        if (Build.VERSION.SDK_INT>=27) {setShowWhenLocked(true);setTurnScreenOn(true)}
        else window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
        val caller=intent.getStringExtra("caller")?.ifBlank { "Incoming call" } ?: "Incoming call"
        val photo=CallArtwork.portrait(this,caller,intent.getStringExtra("avatar").orEmpty())
        fun dp(value:Int)=(resources.displayMetrics.density*value).toInt()
        val heading=runCatching { Typeface.createFromAsset(assets,"fonts/lato-black.ttf") }.getOrNull()
        val body=runCatching { Typeface.createFromAsset(assets,"fonts/inter-semibold.ttf") }.getOrNull()
        val screen=LinearLayout(this).apply {
            orientation=LinearLayout.VERTICAL
            gravity=Gravity.CENTER_HORIZONTAL
            setPadding(dp(20),dp(48),dp(20),dp(52))
            background=GradientDrawable(GradientDrawable.Orientation.TL_BR,
                intArrayOf(Color.rgb(166,76,40),Color.rgb(152,50,17),Color.rgb(104,34,29)))
        }
        fun label(value:String,size:Float,bold:Boolean=false) = TextView(this).apply {
            text=value; textSize=size; gravity=Gravity.CENTER; setTextColor(Color.WHITE)
            typeface=if(bold) heading else body
            setPadding(0,dp(6),0,dp(6))
            maxLines=2
            ellipsize=android.text.TextUtils.TruncateAt.END
        }
        fun spacer() { screen.addView(View(this),LinearLayout.LayoutParams(1,0,1f)) }
        screen.addView(label("KampusOne",15f))
        spacer()
        if(photo!=null) {
            val side=dp(if(resources.configuration.screenHeightDp<600) 92 else 132)
            screen.addView(ImageView(this).apply {
                setImageBitmap(photo)
                setPadding(dp(5),dp(5),dp(5),dp(5))
                background=GradientDrawable().apply { shape=GradientDrawable.OVAL;setColor(0x40ffffff) }
            },LinearLayout.LayoutParams(side,side).apply{bottomMargin=dp(14)})
        }
        screen.addView(label(caller,30f,true))
        screen.addView(label("Incoming voice call",17f))
        spacer()
        val options=LinearLayout(this).apply { gravity=Gravity.CENTER }
        fun option(title:String,act:String,tint:Int){
            val control=LinearLayout(this).apply {
                gravity=Gravity.CENTER
                orientation=LinearLayout.VERTICAL
                contentDescription=title
                isFocusable=true
                setOnClickListener { if(!expired()) forward(act) else finish() }
            }
            control.addView(ImageView(this).apply {
                setImageResource(android.R.drawable.sym_action_call)
                setColorFilter(Color.WHITE)
                rotation=if(act=="decline") 135f else 0f
                setPadding(dp(19),dp(19),dp(19),dp(19))
                background=GradientDrawable().apply { shape=GradientDrawable.OVAL; setColor(tint) }
            },LinearLayout.LayoutParams(dp(68),dp(68)))
            control.addView(label(title,15f))
            options.addView(control,LinearLayout.LayoutParams(0,-2,1f))
        }
        option("Decline","decline",Color.rgb(220,51,46))
        option("Accept","accept",Color.rgb(22,133,82))
        screen.addView(options,LinearLayout.LayoutParams(-1,-2))
        setContentView(screen)
        handler.post(watch)
    }
    private fun forward(action:String) {
        if (CallEvents.account(this).getString("user",null)==user) {
            if (action=="decline" || action=="accept") VoiceNotifications.dismiss(this,room)
            if (action=="leave") VoiceService.current?.takeIf {it.id==room}?.stopSelf()
            if (fromOutside && (action=="accept" || action=="decline" || action=="leave")) CallEvents.returnAfter.set(room)
            CallEvents.set(this,action,room,intent.getStringExtra("thread").orEmpty(),user)
            // An existing call service and its JS bridge can process notification actions
            // without bringing the application to the front.
            if (fromOutside && action=="leave" && CallEvents.listener!=null) { finish();return }
            packageManager.getLaunchIntentForPackage(packageName)?.let {
                startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP))
            }
        }
        finish()
    }
    override fun onDestroy(){handler.removeCallbacksAndMessages(null);super.onDestroy()}
}
