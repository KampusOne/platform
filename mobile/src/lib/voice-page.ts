// Local Android WebView document. Contains no remote scripts, user markup,
// application session, WebSocket ticket or persistent storage.
export const peerPage = String.raw`<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; media-src blob: mediastream:; frame-src 'none'; form-action 'none'">
<audio id="incoming" autoplay playsinline></audio>
<script>
"use strict";
const send = value => window.ReactNativeWebView.postMessage(JSON.stringify(value));
const element = document.getElementById("incoming");
let local, pc, isCaller, closed = false;
let timer, previousLost, previousReceived, retries, retryAt = 0, needsAnswer = false;
let inbound = [], outbound = [], publishing = false, closedAt = 0, remoteLive = false;
function stop() {
  closed = true;
  clearInterval(timer);
  clearTimeout(retries);
  if (local) local.getTracks().forEach(t=>t.stop());
  if (pc) pc.close();
  element.pause();
  element.srcObject = null;
}
function fail() {
  if(closed) return;
  stop(); send({type:"failed"});
}
function notifyConnected(){
  if(!closed && pc.connectionState==="connected" && remoteLive && !element.paused){
    closedAt=0; clearTimeout(retries); send({type:"connected"});
  }
}
async function sample(){
  if (closed || !pc || pc.connectionState!=="connected") return;
  let loss, rtt, jitter;
  (await pc.getStats()).forEach(report=>{
    if(report.type==="candidate-pair" && report.state==="succeeded" && report.nominated)
      rtt=report.currentRoundTripTime;
    if(report.type==="inbound-rtp" && report.kind==="audio") {
      const {packetsReceived,packetsLost}=report;
      if(previousReceived!=null && Number.isFinite(packetsLost)){
        const missing=Math.max(0,packetsLost-previousLost), delivered=packetsReceived-previousReceived;
        if(missing+delivered>0)loss=missing/(missing+delivered);
      }
      previousLost=packetsLost; previousReceived=packetsReceived; jitter=report.jitter;
    }
  });
  if(loss==null && rtt==null && jitter==null) return;
  send({type:"quality",level:loss>0.08||rtt>0.7||jitter>0.12?"poor":loss>0.03||rtt>0.35||jitter>0.06?"fair":"good"});
}
function publish(data){ send({type:"signal", data}); }
async function description(d){
  // The configured audio transceiver prefers Opus. Preserve the browser's
  // negotiated parameters, requesting in-band FEC and discontinuous transmission.
  const payload=/^a=rtpmap:(\d+) opus\/48000/im.exec(d.sdp)?.[1];
  if(!payload) throw Error("Opus unavailable");
  const prefix="a=fmtp:"+payload+" ";
  const lines=d.sdp.split("\r\n");
  let index=lines.findIndex(line=>line.startsWith(prefix));
  if(index>=0){
    const fmtp=lines[index].slice(prefix.length).split(";").filter(p=>!/^\s*(useinbandfec|usedtx)=/i.test(p));
    lines[index]=prefix+fmtp.concat("useinbandfec=1","usedtx=1").join(";");
  } else {
    index=lines.findIndex(line=>line.startsWith("a=rtpmap:"+payload+" "));
    lines.splice(index+1,0,prefix+"useinbandfec=1;usedtx=1");
  }
  publishing=true;
  await pc.setLocalDescription({type:d.type,sdp:lines.join("\r\n")});
  publish(pc.localDescription.toJSON());
  publishing=false;
  outbound.splice(0).forEach(publish);
}
async function offer(restart){
  if(closed || !isCaller) return;
  if(pc.signalingState==="have-local-offer")await pc.setLocalDescription({type:"rollback"});
  if(pc.signalingState!=="stable")return;
  if(restart && pc.restartIce) pc.restartIce();
  needsAnswer=true;
  await description(await pc.createOffer({iceRestart:restart}));
}
function recover(){
  if(closed || !pc)return;
  if(!closedAt){ closedAt=Date.now(); send({type:"reconnecting"}); }
  clearTimeout(retries);
  retries=setTimeout(()=>{
    if(closed || !closedAt)return;
    if(Date.now()-closedAt>22000)return fail();
    if(Date.now()-retryAt>=3500){
      retryAt=Date.now();
      if(isCaller) enqueue({type:"restart"}); else publish({type:"restart"});
    }
    recover();
  },1800);
}
async function begin(data){
  isCaller=data.caller;
  local=await navigator.mediaDevices.getUserMedia({video:false,audio:{
    echoCancellation:true,noiseSuppression:true,autoGainControl:true,channelCount:1
  }});
  if(closed) { local.getTracks().forEach(t=>t.stop()); return; }
  pc=new RTCPeerConnection({iceServers:data.iceServers,bundlePolicy:"max-bundle",rtcpMuxPolicy:"require"});
  const audio=local.getAudioTracks()[0];
  audio.onended=fail;
  const sender=pc.addTrack(audio,local);
  const transceiver=pc.getTransceivers().find(t=>t.sender===sender);
  const codecs=RTCRtpSender.getCapabilities?.("audio")?.codecs??[];
  if(transceiver?.setCodecPreferences && codecs.length) {
    const preference=c=>c.mimeType.toLowerCase()==="audio/opus"?0:1;
    transceiver.setCodecPreferences([...codecs].sort((a,b)=>preference(a)-preference(b)));
  }
  pc.onicecandidate=event=>{
    if(closed||!event.candidate?.candidate)return;
    const ice={type:"ice",...event.candidate.toJSON()};
    if(publishing)outbound.push(ice);else publish(ice);
  };
  pc.ontrack=event=>{
    if(closed||event.track.kind!=="audio")return;
    element.srcObject=event.streams[0]??new MediaStream([event.track]);
    event.track.onended=fail;
    element.play().then(()=>{remoteLive=true;notifyConnected();}).catch(fail);
  };
  pc.onconnectionstatechange=()=>{
    if(closed)return;
    if(pc.connectionState==="connected")notifyConnected();
    else if(["disconnected","failed"].includes(pc.connectionState))recover();
    else if(pc.connectionState==="closed")fail();
  };
  pc.oniceconnectionstatechange=()=>{
    if(["disconnected","failed"].includes(pc.iceConnectionState))recover();
  };
  timer=setInterval(()=>void sample().catch(()=>{}),4000);
  send({type:"ready"});
}
async function receive(data){
  if(closed)return;
  if(data.type==="start")return begin(data);
  if(data.type==="mute"){
    const track=local.getAudioTracks()[0];
    track.enabled=!data.value;
    send({type:"mute",value:!track.enabled});
  }
  if(data.type==="config")pc.setConfiguration({...pc.getConfiguration(),iceServers:data.iceServers});
  if(data.type==="paired")return offer(!!pc.currentLocalDescription);
  if(data.type==="restart" && isCaller)return offer(true);
  if(data.type==="ice"){
    if(!pc.remoteDescription||needsAnswer)inbound.push(data);
    else await pc.addIceCandidate(data).catch(()=>{});
  }
  if(data.type===(isCaller?"answer":"offer")){
    if(isCaller && pc.signalingState!=="have-local-offer")return;
    await pc.setRemoteDescription(data);
    needsAnswer=false;
    for (const item of inbound.splice(0))await pc.addIceCandidate(item).catch(()=>{});
    if(!isCaller)await description(await pc.createAnswer());
  }
}
let queue=Promise.resolve();
function enqueue(data){
  if(data.type==="end"){ stop(); return; }
  queue=queue.then(()=>receive(data)).catch(fail);
}
window.kampusVoice = enqueue;
window.addEventListener("pagehide",stop);
send({type:"mounted"});
</script>`;
