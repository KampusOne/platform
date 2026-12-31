import {useRef,useState,useMemo, type ReactNode} from "react";
import {PanResponder, View, type GestureResponderEvent} from "react-native";
import type {Presentation} from "../lib/story-appearance";

const clamp=(value:number,min=0,max=1)=>Math.min(max,Math.max(min,value));
export function StoryCaption({value,change,children}:{value:Presentation;change?:(v:Presentation)=>void;children:ReactNode}){
  const [frame,measure]=useState({width:0,height:0});
  const [size,resize]=useState({width:0,height:0});
  const dx=Math.max(0,frame.width-size.width),dy=Math.max(0,frame.height-size.height);
  const x=value.x??.5,y=value.y??(value.position==="top"?0:value.position==="bottom"?1:.5);
  const live=useRef({x,y,dx,dy,value,change}); live.current={x,y,dx,dy,value,change};
  const handlers=useMemo(()=>{
    let start={...live.current,px:0,py:0,span:0};
    function drag(e:GestureResponderEvent,reset=false){
      const [a,b]=e.nativeEvent.touches;
      if(!a)return;
      const span=b?Math.hypot(a.pageX-b.pageX,a.pageY-b.pageY):0;
      const px=b?(a.pageX+b.pageX)/2:a.pageX,py=b?(a.pageY+b.pageY)/2:a.pageY;
      if(reset||Boolean(span)!==Boolean(start.span)){start={...live.current,px,py,span};return;}
      const {value,change}=live.current;
      change?.({...value,x:start.dx?clamp(start.x+(px-start.px)/start.dx):start.x,
        y:start.dy?clamp(start.y+(py-start.py)/start.dy):start.y,
        zoom:span?clamp((start.value.zoom??1)*span/start.span,.6,2.2):value.zoom??1});
    }
    return PanResponder.create({
      onMoveShouldSetPanResponderCapture:(e,g)=>e.nativeEvent.touches.length>1||Math.hypot(g.dx,g.dy)>5,
      onPanResponderGrant:e=>drag(e,true),onPanResponderMove:e=>drag(e),
      onPanResponderTerminationRequest:()=>false,
    }).panHandlers;
  },[]);
  return <View style={{flex:1,margin:14}} pointerEvents={change?"box-none":"none"} onLayout={e=>measure(e.nativeEvent.layout)}>
    <View {...(change?handlers:{})} onLayout={e=>resize(e.nativeEvent.layout)}
      style={{position:"absolute",left:x*dx,top:y*dy,maxWidth:"100%",maxHeight:"100%",alignItems:"center"}}>
      {children}
    </View>
  </View>
}
