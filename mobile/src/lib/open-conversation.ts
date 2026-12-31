import { AppState } from "react-native";
let focused: {id:string} | undefined;
export function focusConversation(id:string){
  const session={id};
  focused=session;
  return ()=>{if(focused===session)focused=undefined;};
}
export function readingConversation(id:unknown){
  return !!id && focused?.id===id && AppState.currentState==="active";
}
