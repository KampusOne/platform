import { Modal, Pressable, Text, View } from "react-native";
import { useAppearance } from "@/src/lib/appearance";

type Props = {
  count: number;
  everyone: boolean;
  conversations?: boolean;
  busy: boolean;
  error?: string;
  cancel: () => void;
  remove: () => void;
};

export function DeletePrompt({count,everyone,conversations,busy,error,cancel,remove}:Props) {
  const {theme:t} = useAppearance();
  const noun = conversations ? "conversation" : "message";
  return (
    <View accessibilityViewIsModal onAccessibilityEscape={cancel} style={{
      width:"100%", maxWidth:330, borderRadius:22, paddingTop:20, paddingHorizontal:20,
      paddingBottom:12, backgroundColor:t.surface, gap:12,
    }}>
      <Text accessibilityRole="header" style={{fontFamily:t.font.displayStrong,color:t.text,fontSize:19}}>
        Delete {count === 1 ? "this " + noun : count + " " + noun + "s"} {everyone ? "for everyone" : "for me"}?
      </Text>
      {conversations && <Text style={{color:t.textMuted,fontFamily:t.font.body,lineHeight:20}}>New messages will bring the chat back. Drafts stay on this device.</Text>}
      {!!error && <Text accessibilityRole="alert" style={{color:t.error}}>{error}</Text>}
      <View style={{flexDirection:"row",justifyContent:"flex-end",gap:8}}>
        <Pressable disabled={busy} accessibilityRole="button" onPress={cancel}
          style={{minHeight:44,paddingHorizontal:16,justifyContent:"center"}}>
          <Text style={{fontFamily:t.font.semibold,color:t.text,fontSize:15}}>No</Text>
        </Pressable>
        <Pressable disabled={busy || !count} accessibilityState={{busy,disabled:busy || !count}}
          accessibilityRole="button" onPress={remove} accessibilityLabel={everyone ? "Yes, delete for everyone" : "Yes, delete for me"}
          style={{minHeight:44,minWidth:78,paddingHorizontal:16,alignItems:"center",justifyContent:"center",backgroundColor:t.deepBrand,borderRadius:14}}>
          <Text style={{fontFamily:t.font.semibold,color:"#fff",fontSize:15}}>{busy ? "Deleting…" : "Yes"}</Text>
        </Pressable>
      </View>
    </View>
  );
}

export function MessageDelete(props:Props) {
  return <Modal transparent animationType="none" onRequestClose={() => { if (!props.busy) props.cancel(); }}>
    <View style={{flex:1,alignItems:"center",justifyContent:"center",backgroundColor:"#120F0C80",padding:24}}>
      <DeletePrompt {...props}/>
    </View>
  </Modal>;
}
