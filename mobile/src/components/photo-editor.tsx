import { Ionicons } from "@expo/vector-icons";
import { withRequestDeadline } from "@/src/lib/request-deadline";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Image, Modal, PanResponder, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { useAppearance } from '@/src/lib/appearance';
import { useAuth } from '@/src/auth/auth-context';
import { cacheScopeForUser } from '@/src/lib/request-policy';
import { initialCrop, moveCrop, resizeCrop, sourceCrop, resizeFreeCrop, pinchCrop, type Corner } from '@/src/lib/crop-selection';
import { finishPhotoEdit, getPhotoEdit, getServerPhotoEdit, subscribePhotoEdit, type PhotoEditRequest } from '@/src/lib/photo-edit-session';

const aspects = [['Free', -1], ['Original', 0], ['1:1', 1], ['4:5', 4/5], ['3:4', 3/4], ['4:3', 4/3], ['3:2', 3/2], ['9:16', 9/16], ['16:9', 16/9]] as const;
export function PhotoEditorHost() {
  const {user}=useAuth(),scope=user?cacheScopeForUser(user):null;
  const request = useSyncExternalStore(subscribePhotoEdit, getPhotoEdit, getServerPhotoEdit);
  useEffect(()=>{const active=getPhotoEdit();if(active)finishPhotoEdit(active.id,null);},[scope]);
  useEffect(() => () => { const active = getPhotoEdit(); if(active) finishPhotoEdit(active.id,null); }, []);
  return request ? <PhotoEditor key={request.id} request={request}/> : null;
}
function Handle({ corner, onStart, onMove, onEnd }: {corner: Corner; onStart(): void; onMove(dx:number,dy:number):void; onEnd(): void}) {
  const callbacks = useRef({onStart,onMove,onEnd}); callbacks.current = {onStart,onMove,onEnd};
  const responder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true, onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: () => callbacks.current.onStart(),
    onPanResponderMove: (_,g) => callbacks.current.onMove(g.dx,g.dy),
    onPanResponderRelease: () => callbacks.current.onEnd(),
    onPanResponderTerminate: () => callbacks.current.onEnd(),
    onPanResponderTerminationRequest: () => false,
  }),[]);
  return <View {...responder.panHandlers} accessibilityLabel={`Drag ${corner} crop corner`} style={{position:'absolute',width:44,height:44,alignItems:'center',justifyContent:'center',...(corner.startsWith('t')?{top:-22}:{bottom:-22}),...(corner.endsWith('l')?{left:-22}:{right:-22})}}><View style={{width:18,height:18,borderColor:'#FFFFFF',...(corner.startsWith('t')?{borderTopWidth:4,marginTop:14}:{borderBottomWidth:4,marginBottom:14}),...(corner.endsWith('l')?{borderLeftWidth:4,marginLeft:14}:{borderRightWidth:4,marginRight:14})}}/></View>;
}
function PhotoEditor({request}:{request:PhotoEditRequest}) {
  const {theme}=useAppearance(); const window=useWindowDimensions();
  const image=request.image, originalAspect=image.width/image.height;
  const fixed=request.kind==='avatar'?1:request.kind==='cover'?3:request.kind==='material'?3/4:null;
  const [aspect,setAspect]=useState(fixed??-1);
  const [stage, measure] = useState({ width: window.width, height: Math.max(100,window.height-250) });
  const scale = Math.min(Math.max(1,stage.width-52)/image.width, Math.max(1,stage.height-52)/image.height);
  const width=image.width*scale, height=image.height*scale;
  const [box,setBox]=useState(()=>initialCrop(width,height,aspect>0?aspect:originalAspect));
  const [ready,setReady]=useState(false),[busy,setBusy]=useState(false),[dragging,setDragging]=useState(false),[error,setError]=useState('');
  const alive=useRef(true),saving=useRef(false), current=useRef({box,busy,width,height});current.current={box,busy,width,height};
  const origin=useRef(box);
  const span=useRef(0),point=useRef({x:0,y:0});
  useEffect(()=>{setBox(initialCrop(width,height,aspect>0?aspect:originalAspect));},[width,height,aspect]);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  const pan=useMemo(()=>PanResponder.create({
    onStartShouldSetPanResponder:()=>!current.current.busy,onMoveShouldSetPanResponder:()=>!current.current.busy,
    onPanResponderGrant:e=>{point.current={x:e.nativeEvent.pageX,y:e.nativeEvent.pageY};span.current=0;origin.current=current.current.box;setDragging(true);},
    onPanResponderMove:(event,g)=>{
      const c=current.current;
      if(c.busy)return;
      const [first,second] = event.nativeEvent.touches;
      if(first && second){
        const distance = Math.hypot(first.pageX-second.pageX,first.pageY-second.pageY);
        if(!span.current){span.current=distance;origin.current=c.box;}
        if(span.current>0)setBox(pinchCrop(origin.current,distance/span.current,c.width,c.height));
      } else if(first){
        if(span.current){span.current=0;point.current={x:first.pageX,y:first.pageY};origin.current=c.box;}
        setBox(moveCrop(origin.current,first.pageX-point.current.x,first.pageY-point.current.y,c.width,c.height));
      }
    },
    onPanResponderRelease:()=>setDragging(false),
    onPanResponderTerminate:()=>setDragging(false),
    onPanResponderTerminationRequest:()=>false,
  }),[]);
  const cancel=()=>{if(!saving.current)finishPhotoEdit(request.id,null);};
  async function save(){
    if(saving.current||!ready)return;saving.current=true;setBusy(true);setError('');
    try {
      const result=await withRequestDeadline(async signal=>{
        const crop=sourceCrop(box,scale,image.width,image.height);
        // Picker input is already a prepared JPEG. Preserve its bytes if
        // Done was pressed without changing a post or product crop.
        if ((request.kind === 'post' || request.kind === 'product') &&
            crop.width === image.width && crop.height === image.height &&
            Math.max(image.width, image.height) <= 1440 && /\.jpe?g$/i.test(image.uri)) return image;
        const context=ImageManipulator.manipulate(image.uri);
        try{
          context.crop(crop);
          const max = request.kind==="avatar"?512:request.kind==="cover"?1200:1280;
          if (Math.max(crop.width,crop.height)>max) context.resize(crop.width>crop.height?{width:max}:{height:max});
          const rendered=await context.renderAsync();
          try{
            if(signal.aborted)throw Error("Crop cancelled");
            return await rendered.saveAsync({format:SaveFormat.JPEG,compress:0.86});
          }finally{rendered.release();}
        }finally{context.release();}
      },30000);
      if(alive.current)finishPhotoEdit(request.id,result);
    }catch{if(alive.current)setError("Could not save this crop. Retry or cancel and choose another photo.");}
    finally{saving.current=false;if(alive.current)setBusy(false);}
  }
  const text={color:"#fff",fontFamily:theme.font.medium};
  const reset = () => setBox(initialCrop(width,height,aspect>0?aspect:originalAspect));
  const output = sourceCrop(box,scale,image.width,image.height);
  return <Modal visible presentationStyle="fullScreen" onRequestClose={cancel}>
    <SafeAreaView style={{flex:1,backgroundColor:"#101010"}} accessibilityViewIsModal>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" accessibilityLabel="Cancel crop" onPress={cancel} disabled={busy} style={styles.action}>
          <Ionicons name="close-outline" size={28} color="#fff"/>
        </Pressable>
        <Text accessibilityRole="header" numberOfLines={1} style={{...text,fontFamily:theme.font.semibold,fontSize:16}}>
          {request.kind==='avatar'?'Profile photo':request.kind==='cover'||request.kind==='material'?'Cover photo':'Crop'}
        </Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Save crop" onPress={()=>void save()} disabled={busy||!ready}
          style={[styles.action, {opacity:!ready?0.5:1}]}>
          <Text style={{...text,color:"#FFAA88",fontFamily:theme.font.semibold}}>{busy?'Saving…':'Done'}</Text>
        </Pressable>
      </View>
      <View style={{flex:1,backgroundColor:"#070707",alignItems:"center",justifyContent:"center",overflow:"hidden"}}
        onLayout={event => { const {width,height}=event.nativeEvent.layout; measure({width,height}); }}>
      <View testID="photo-crop-preview" style={{width,height,backgroundColor:'#080808'}}>
        <Image source={{uri:image.uri}} style={{width,height,opacity:0.28}} resizeMode="contain" onLoad={()=>setReady(true)} onError={()=>setError('This photo could not load. Choose another image.')}/>
        <View {...pan.panHandlers} style={{position:'absolute',left:box.x,top:box.y,width:box.width,height:box.height}}>
          <View pointerEvents="none" style={{position:'absolute',left:0,right:0,top:0,bottom:0,overflow:'hidden',borderRadius:request.kind==='avatar'?box.width/2:0,borderWidth:1,borderColor:'#FFFFFF'}}>
            <Image source={{uri:image.uri}} resizeMode="contain" style={{position:'absolute',width,height,left:-box.x-1,top:-box.y-1}}/>
            {request.kind!=='avatar'?[1,2].map(n=><View key={n} style={StyleSheet.absoluteFill}>
              <View style={{position:'absolute',left:`${n*100/3}%`,top:0,bottom:0,width:1,backgroundColor:'rgba(255,255,255,0.44)'}}/>
              <View style={{position:'absolute',top:`${n*100/3}%`,left:0,right:0,height:1,backgroundColor:'rgba(255,255,255,0.44)'}}/>
            </View>):null}
          </View>
          {!busy?(['tl','tr','bl','br'] as Corner[]).map(corner=><Handle key={corner} corner={corner} onStart={()=>{origin.current=current.current.box;setDragging(true);}} onMove={(dx,dy)=>setBox(aspect<0?resizeFreeCrop(origin.current,dx,dy,corner,width,height):resizeCrop(origin.current,dx,dy,corner,width,height))} onEnd={()=>setDragging(false)}/>):null}
        </View>
      </View>
      </View>
      <View style={styles.info}>
        <Text style={{...text,fontSize:12,fontVariant:["tabular-nums"]}}>{output.width} × {output.height}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Reset crop" disabled={busy||dragging} onPress={reset}
          style={{flexDirection:"row",gap:5,alignItems:"center",height:44}}>
          <Ionicons name="refresh-outline" size={17} color="#fff"/>
          <Text style={{...text,fontSize:13}}>Reset</Text>
        </Pressable>
      </View>
      {!fixed && <ScrollView horizontal showsHorizontalScrollIndicator={false}
        style={{flexGrow:0}} contentContainerStyle={{paddingHorizontal:14,gap:6}}>
        {aspects.map(([label,ratio])=>{
          const active=aspect===ratio, frameRatio=ratio>0?ratio:originalAspect;
          const ink=active?"#FFAA88":"#E7E7E7";
          return <Pressable key={label} accessibilityRole="button" accessibilityLabel={label+" aspect ratio"}
            accessibilityState={{selected:active}} disabled={busy||dragging} onPress={()=>setAspect(ratio)}
            style={[styles.ratio,{backgroundColor:active?"#372720":"transparent"}]}>
            <View style={{height:24,justifyContent:"center"}}>
              {ratio<0?<Ionicons name="crop-outline" size={23} color={ink}/>:<View style={{
                width:Math.max(7,Math.min(24,22*frameRatio)),height:Math.max(7,Math.min(22,24/frameRatio)),
                borderWidth:1.5,borderColor:ink,borderRadius:3}}/>}
            </View>
            <Text style={{...text,fontSize:11,color:ink}}>{label}</Text>
          </Pressable>;
        })}
      </ScrollView>}
      {error?<Text accessibilityRole="alert" style={[styles.help,{color:"#FFA88A"}]}>{error}</Text>:
        window.height>440 ? <Text style={[styles.help,{fontFamily:theme.font.body}]}>Drag the frame or pinch to adjust the crop</Text>:null}
    </SafeAreaView>
  </Modal>;
}
const styles=StyleSheet.create({
  header:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',paddingHorizontal:6},
  action:{minHeight:52,minWidth:68,padding:10,justifyContent:'center',alignItems:'center'},
  info:{paddingHorizontal:20,flexDirection:'row',justifyContent:'space-between',alignItems:'center'},
  ratio:{minWidth:58,paddingVertical:8,paddingHorizontal:5,borderRadius:13,alignItems:"center",justifyContent:"center",gap:6},
  help:{color:"#B5B5B5",fontSize:12,paddingHorizontal:12,paddingVertical:14,textAlign:"center"},
});
