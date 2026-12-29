package app.kampusone.voice

import android.content.Context
import android.media.MediaRecorder
import android.os.Build
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import livekit.org.webrtc.AudioSource
import livekit.org.webrtc.AudioTrack
import livekit.org.webrtc.DataChannel
import livekit.org.webrtc.IceCandidate
import livekit.org.webrtc.MediaConstraints
import livekit.org.webrtc.MediaStream
import livekit.org.webrtc.PeerConnection
import livekit.org.webrtc.PeerConnectionFactory
import livekit.org.webrtc.SdpObserver
import livekit.org.webrtc.SessionDescription
import livekit.org.webrtc.audio.JavaAudioDeviceModule
import org.json.JSONArray
import org.json.JSONObject
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/**
 * One direct voice connection between two phones. It takes the same steps as
 * src/lib/call-peer.ts does in a browser, so a phone and a web page can call each other:
 * the caller makes the offer, both sides send the addresses they find in small groups,
 * and the caller makes a new offer when the network changes. Sound never passes our server.
 */
class VoicePeer(
    context: Context, servers: String, private val starter: Boolean,
    private val scope: CoroutineScope, private val listener: Listener,
) {
    interface Listener {
        fun send(kind: String, data: JSONObject)
        fun link(state: String)
        fun quality(level: String)
    }
    companion object {
        private const val GATHER = 1200L
        private const val PATIENCE = 2500L
        private const val AGAIN = 7000L
        private const val GIVE_UP = 28000L
        @Volatile private var ready = false
        @Synchronized private fun load(context: Context) {
            if (ready) return
            PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions.builder(context.applicationContext)
                .setNativeLibraryName("lkjingle_peerconnection_so").createInitializationOptions())
            ready = true
        }
        /** Speech survives lost packets better when each one also carries a rough copy of the last. */
        fun tune(sdp: String): String {
            val type = Regex("a=rtpmap:(\\d+) opus/48000", RegexOption.IGNORE_CASE).find(sdp)?.groupValues?.get(1) ?: return sdp
            val wanted = "a=fmtp:$type minptime=10;useinbandfec=1;stereo=0;maxaveragebitrate=32000"
            val line = Regex("a=fmtp:$type [^\r\n]*")
            return if (line.containsMatchIn(sdp)) line.replace(sdp, wanted)
            else Regex("a=rtpmap:$type [^\r\n]*").replace(sdp) { it.value + "\r\n" + wanted }
        }
    }

    private val steps = Mutex()
    private val sound: JavaAudioDeviceModule
    private val factory: PeerConnectionFactory
    private val source: AudioSource
    private val track: AudioTrack
    private val pc: PeerConnection
    private val early = mutableListOf<IceCandidate>()
    private var late = mutableListOf<IceCandidate>()
    private var round = 0
    private var described = false
    private var live = false
    @Volatile private var closed = false
    private var limit = 32000
    private var calm = 0
    private var lost = 0L
    private var got = 0L
    private var flush: Job? = null
    private var mend: Job? = null
    private var end: Job? = null
    private var watch: Job? = null

    init {
        load(context)
        val hardware = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
        sound = JavaAudioDeviceModule.builder(context.applicationContext)
            .setAudioSource(MediaRecorder.AudioSource.VOICE_COMMUNICATION)
            .setUseHardwareAcousticEchoCanceler(hardware)
            .setUseHardwareNoiseSuppressor(hardware)
            .createAudioDeviceModule()
        factory = PeerConnectionFactory.builder().setAudioDeviceModule(sound).createPeerConnectionFactory()
        source = factory.createAudioSource(MediaConstraints())
        track = factory.createAudioTrack("voice", source)
        val config = PeerConnection.RTCConfiguration(addresses(servers)).apply {
            sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
            bundlePolicy = PeerConnection.BundlePolicy.MAXBUNDLE
            rtcpMuxPolicy = PeerConnection.RtcpMuxPolicy.REQUIRE
            // Moving from Wi-Fi to mobile data finds the new address by itself.
            continualGatheringPolicy = PeerConnection.ContinualGatheringPolicy.GATHER_CONTINUALLY
        }
        pc = checkNotNull(factory.createPeerConnection(config, Watcher())) { "No connection" }
        pc.addTrack(track, listOf("call"))
    }
    private fun addresses(servers: String): List<PeerConnection.IceServer> {
        val rows = JSONArray(servers)
        return (0 until rows.length()).mapNotNull { n ->
            val row = rows.getJSONObject(n)
            val urls = row.getJSONArray("urls").let { list -> (0 until list.length()).map { list.getString(it) } }
            if (urls.isEmpty()) null
            else PeerConnection.IceServer.builder(urls).apply {
                if (row.has("credential")) setUsername(row.getString("username")).setPassword(row.getString("credential"))
            }.createIceServer()
        }
    }

    private inner class Watcher : PeerConnection.Observer {
        override fun onIceCandidate(candidate: IceCandidate) { scope.launch { found(candidate) } }
        override fun onConnectionChange(state: PeerConnection.PeerConnectionState) { scope.launch { changed(state) } }
        override fun onSignalingChange(state: PeerConnection.SignalingState?) {}
        override fun onIceConnectionChange(state: PeerConnection.IceConnectionState?) {}
        override fun onIceConnectionReceivingChange(receiving: Boolean) {}
        override fun onIceGatheringChange(state: PeerConnection.IceGatheringState?) {}
        override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>?) {}
        override fun onAddStream(stream: MediaStream?) {}
        override fun onRemoveStream(stream: MediaStream?) {}
        override fun onDataChannel(channel: DataChannel?) {}
        override fun onRenegotiationNeeded() {}
    }
    private fun found(candidate: IceCandidate) {
        if (closed || !described || candidate.sdp.isNullOrBlank()) return
        late.add(candidate)
        if (flush?.isActive == true) return
        flush = scope.launch {
            delay(300)
            val group = late.take(40)
            late = late.drop(40).toMutableList()
            if (!closed && group.isNotEmpty()) listener.send("candidates", JSONObject().put("round", round).put("candidates",
                JSONArray(group.map { JSONObject().put("candidate", it.sdp).put("sdpMid", it.sdpMid).put("sdpMLineIndex", it.sdpMLineIndex) })))
        }
    }
    private fun connected() = !closed && pc.connectionState() == PeerConnection.PeerConnectionState.CONNECTED
    private fun changed(state: PeerConnection.PeerConnectionState) {
        if (closed) return
        if (state == PeerConnection.PeerConnectionState.CONNECTED) {
            mend?.cancel(); end?.cancel(); mend = null; end = null
            live = true
            listener.link("connected")
            if (watch == null) watch = scope.launch { while (isActive) { delay(3000); measure() } }
        } else if (state == PeerConnection.PeerConnectionState.DISCONNECTED || state == PeerConnection.PeerConnectionState.FAILED) {
            if (live) listener.link("reconnecting")
            countdown()
            // A short break often heals by itself. A failed one never does.
            if (mend?.isActive != true) mend = scope.launch {
                delay(if (state == PeerConnection.PeerConnectionState.FAILED) 0L else PATIENCE)
                if (!connected()) restart()
            }
        }
    }
    private fun countdown() {
        if (end?.isActive != true) end = scope.launch { delay(GIVE_UP); if (!closed && !connected()) listener.link("lost") }
    }
    /** The caller's offer is ready before the other phone answers, so the call is live a moment later. */
    suspend fun begin() { if (starter) offer(false) }
    /** Starts the clock that ends a call which never connects. */
    fun answered() { if (!live) countdown() }
    fun restart() {
        if (closed) return
        if (starter) scope.launch { runCatching { offer(true) } } else listener.send("restart", JSONObject().put("round", round))
        // Ask again while nothing answers. The other phone may be between two networks as well.
        val before = mend
        mend = scope.launch { delay(AGAIN); if (!closed && !connected()) restart() }
        before?.cancel()
    }
    private suspend fun offer(again: Boolean) = steps.withLock {
        if (closed) return@withLock
        if (again && pc.signalingState() == PeerConnection.SignalingState.HAVE_LOCAL_OFFER)
            set(true, SessionDescription(SessionDescription.Type.ROLLBACK, ""))
        round++
        described = false
        late.clear()
        val wish = MediaConstraints().apply { if (again) mandatory.add(MediaConstraints.KeyValuePair("IceRestart", "true")) }
        val made = describe(true, wish)
        set(true, SessionDescription(SessionDescription.Type.OFFER, tune(made.description)))
        gathered()
        say("offer")
    }
    private suspend fun gathered() {
        var waited = 0L
        while (!closed && waited < GATHER && pc.iceGatheringState() != PeerConnection.IceGatheringState.COMPLETE) { delay(100); waited += 100 }
        // Addresses found from here on are sent on their own.
        described = true
    }
    private fun say(kind: String) {
        if (closed) return
        pc.localDescription?.let { listener.send(kind, JSONObject().put("round", round).put("sdp", it.description)) }
    }
    fun receive(signals: String) {
        val rows = JSONArray(signals)
        scope.launch { for (n in 0 until rows.length()) runCatching { hear(rows.getJSONObject(n)) } }
    }
    private suspend fun hear(signal: JSONObject) {
        val kind = signal.getString("kind")
        val data = signal.getJSONObject("data")
        val from = data.optInt("round")
        if (kind == "restart") { if (starter && !connected()) restart(); return }
        steps.withLock {
            if (closed) return@withLock
            if (kind == "offer" && !starter && from > round) {
                round = from
                described = false
                late.clear()
                set(false, SessionDescription(SessionDescription.Type.OFFER, data.getString("sdp")))
                known()
                val made = describe(false, MediaConstraints())
                set(true, SessionDescription(SessionDescription.Type.ANSWER, tune(made.description)))
                gathered()
                say("answer")
            } else if (kind == "answer" && starter && from == round && pc.signalingState() == PeerConnection.SignalingState.HAVE_LOCAL_OFFER) {
                set(false, SessionDescription(SessionDescription.Type.ANSWER, data.getString("sdp")))
                known()
            } else if (kind == "candidates" && from >= round) {
                val rows = data.optJSONArray("candidates") ?: JSONArray()
                for (n in 0 until rows.length()) rows.getJSONObject(n).let {
                    early.add(IceCandidate(if (it.isNull("sdpMid")) "0" else it.getString("sdpMid"), it.optInt("sdpMLineIndex", 0), it.getString("candidate")))
                }
                if (pc.remoteDescription != null && from == round) known()
            }
        }
    }
    private fun known() {
        for (candidate in early) pc.addIceCandidate(candidate)
        early.clear()
    }
    private suspend fun describe(offer: Boolean, wish: MediaConstraints) = suspendCancellableCoroutine<SessionDescription> { next ->
        val observer = object : SdpObserver {
            override fun onCreateSuccess(value: SessionDescription) { if (next.isActive) next.resume(value) }
            override fun onCreateFailure(reason: String?) { if (next.isActive) next.resumeWithException(IllegalStateException("No description")) }
            override fun onSetSuccess() {}
            override fun onSetFailure(reason: String?) {}
        }
        if (offer) pc.createOffer(observer, wish) else pc.createAnswer(observer, wish)
    }
    private suspend fun set(own: Boolean, value: SessionDescription) = suspendCancellableCoroutine<Unit> { next ->
        val observer = object : SdpObserver {
            override fun onCreateSuccess(value: SessionDescription?) {}
            override fun onCreateFailure(reason: String?) {}
            override fun onSetSuccess() { if (next.isActive) next.resume(Unit) }
            override fun onSetFailure(reason: String?) { if (next.isActive) next.resumeWithException(IllegalStateException("Description refused")) }
        }
        if (own) pc.setLocalDescription(observer, value) else pc.setRemoteDescription(observer, value)
    }
    fun mute(on: Boolean) { check(!closed); track.setEnabled(!on) }

    /** Sends less when the network is losing packets, and more again once it has been calm for a while. */
    private fun measure() {
        if (!connected()) return
        pc.getStats { report ->
            var missing = 0L
            var arrived = 0L
            var delay = 0.0
            for (row in report.statsMap.values) {
                val values = row.members
                if (row.type == "inbound-rtp" && values["kind"] == "audio") {
                    missing += (values["packetsLost"] as? Number)?.toLong() ?: 0L
                    arrived += (values["packetsReceived"] as? Number)?.toLong() ?: 0L
                }
                if (row.type == "candidate-pair" && values["nominated"] == true && values["state"] == "succeeded")
                    delay = ((values["currentRoundTripTime"] as? Number)?.toDouble() ?: 0.0) * 1000
            }
            scope.launch { judge(missing, arrived, delay) }
        }
    }
    private fun judge(missing: Long, arrived: Long, delay: Double) {
        val newLost = (missing - lost).coerceAtLeast(0L)
        val newGot = (arrived - got).coerceAtLeast(0L)
        lost = missing
        got = arrived
        if (closed || newLost + newGot == 0L) return
        val share = newLost * 100.0 / (newLost + newGot)
        val level = if (share > 8 || delay > 700) "poor" else if (share > 3 || delay > 350) "weak" else "good"
        listener.quality(level)
        calm = if (level == "good") calm + 1 else 0
        val next = when { level == "poor" -> 14000; level == "weak" -> minOf(limit, 22000); calm >= 5 -> 32000; else -> limit }
        if (next == limit) return
        limit = next
        pc.senders.firstOrNull { it.track()?.kind() == "audio" }?.let { sender ->
            val parameters = sender.parameters
            parameters.encodings.firstOrNull()?.maxBitrateBps = next
            sender.setParameters(parameters)
        }
    }
    fun close() {
        if (closed) return
        closed = true
        listOf(flush, mend, end, watch).forEach { it?.cancel() }
        // Closing waits for the audio threads. The screen must not wait with it.
        Thread {
            runCatching { pc.close() }
            runCatching { pc.dispose() }
            runCatching { track.dispose() }
            runCatching { source.dispose() }
            runCatching { factory.dispose() }
            runCatching { sound.release() }
        }.start()
    }
}
