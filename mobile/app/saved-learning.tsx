import { useCallback,useRef,useState } from "react";
import { useFocusEffect,router } from "expo-router";
import { Text,View } from "react-native";
import { ToolPage,ToolRow,ToolButton } from "@/src/components/toolkit";
import { ListSkeleton } from "@/src/components/skeleton";
import { useAuth } from "@/src/auth/auth-context";
import { useInk } from "@/src/components/kira-design";
import { notebookStore } from "@/src/lib/notebook-store";
import { labels,savedStudioItems } from "@/src/lib/study-notebook";
import { api } from "@/src/lib/api";

import { libraryGroups, type LibraryBookmark as Saved, type LibraryPurchase } from "@/src/lib/learning-library-items";
const format=(type:string)=>type==="VIDEO"?"Video":type==="AUDIOBOOK"?"Audio":type==="PDF"?"PDF":"Document";
const mediaIcon=(type:string)=>type==="VIDEO"?"play-circle-outline" as const:type==="AUDIOBOOK"?"headset-outline" as const:"document-text-outline" as const;

export default function SavedLearning(){
  const {user}=useAuth();
  return user?<Library key={user.id+"."+user.universityId} owner={user.id} campus={user.universityId}/>:null;
}

function Library({owner,campus}:{owner:string;campus:string|null}){
  const [items,setItems]=useState<Saved[]>(),[error,setError]=useState("");
  const [purchases,setPurchases]=useState<LibraryPurchase[]>(),[purchaseError,setPurchaseError]=useState(""),[cursor,setCursor]=useState<string|null>(null),[pageLoading,setPageLoading]=useState(false);
  const [studio,update]=useState<ReturnType<typeof savedStudioItems>>();
  const [localError,fail]=useState(false),[refresh,retry]=useState(0);
  const {t,ink,muted,clay}=useInk();
  const [loading,busy]=useState(true);
  const version=useRef(0),paging=useRef(false);
  useFocusEffect(useCallback(()=>{
    let active=true;version.current++;paging.current=false;setPageLoading(false);
    busy(true);
    const books=notebookStore(owner,campus).list().then(result=>{
      if(active){update(savedStudioItems(result)); fail(false);}
    }).catch(()=>{if(active)fail(true);});
    const remote=api<{resources:Saved[]}>("/v1/student/learning-saved",{timeoutMs:12000,cache:"no-store"}).then(result=>{
      if(active){setItems(result.resources); setError("");}
    }).catch(()=>{if(active)setError("Couldn’t refresh your bookmarks. Pull down to retry.");});
    const owned=api<{ready:boolean;purchases:LibraryPurchase[];nextCursor:string|null}>("/v1/tutor-commerce/purchases",{timeoutMs:12000,cache:"no-store"}).then(result=>{if(active){setPurchases(Array.isArray(result.purchases)?result.purchases:[]);setCursor(result.nextCursor??null);setPurchaseError(result.ready===false?"Purchases are temporarily unavailable.":"");}}).catch(()=>{if(active)setPurchaseError("Couldn’t refresh your purchases. Pull down to retry.");});
    void Promise.all([books,remote,owned]).then(()=>{if(active)busy(false);});
    return()=>{active=false;version.current++;paging.current=false;};
  },[owner,campus,refresh]));
  const heading={fontFamily:t.font.displayStrong,color:ink,fontSize:21,marginTop:20,marginBottom:8};
  const hint={color:muted,fontFamily:t.font.body,fontSize:14,lineHeight:21};
  const {purchased,bookmarked}=libraryGroups(items??[],purchases??[]);
  async function more(){
    if(!cursor||paging.current||loading)return;const stamp=version.current;paging.current=true;setPageLoading(true);
    try{const result=await api<{purchases:LibraryPurchase[];nextCursor:string|null}>("/v1/tutor-commerce/purchases?before="+encodeURIComponent(cursor),{cache:"no-store"});if(stamp!==version.current)return;setPurchases(old=>[...(old??[]),...result.purchases]);setCursor(result.nextCursor??null);setPurchaseError("");}
    catch{if(stamp===version.current)setPurchaseError("Couldn’t load more purchases. Retry or refresh.");}finally{if(stamp===version.current){paging.current=false;setPageLoading(false);}}
  }
  return <ToolPage title="My learning library" refreshing={loading && !!(studio||items)} onRefresh={()=>retry(n=>n+1)}>
    <View>
      <Text accessibilityRole="header" style={heading}>Purchased materials</Text>
      {!!purchaseError&&<Text accessibilityRole="alert" style={{...hint,color:clay}}>{purchaseError}</Text>}
      {!purchases&&!purchaseError&&<ListSkeleton count={3}/>}
      {purchased.map(item=><ToolRow key={item.resource_id} title={item.title} detail={[item.tutor_name,format(item.resource_type),"Available",item.bookmarked?"Bookmarked":null].filter(Boolean).join(" · ")} icon={mediaIcon(item.resource_type)} onPress={()=>router.push({pathname:"/learning-viewer",params:{id:item.resource_id}})}/>)}
      {purchases&&purchased.length===0&&!purchaseError&&<Text style={hint}>Materials you purchase appear here automatically after payment is confirmed.</Text>}
      {cursor&&<ToolButton secondary disabled={pageLoading||loading} label={pageLoading?"Loading…":"More purchases"} onPress={()=>void more()}/>}
      <ToolRow title="Manage purchases" detail="Receipts, pending payments and support" icon="receipt-outline" onPress={()=>router.push("/learning-library")}/>
      <Text accessibilityRole="header" style={heading}>Bookmarks</Text>
      {!!error && <Text accessibilityRole="alert" style={{...hint,color:clay}}>{error}</Text>}
      {!items && !error && <ListSkeleton count={3}/>}
      {bookmarked.map(item=><ToolRow key={item.id} title={item.title} detail={[item.publisher_name,format(item.resource_type)].filter(Boolean).join(" · ")} icon={mediaIcon(item.resource_type)} onPress={()=>router.push({pathname:"/learning-preview",params:{id:item.id}})}/>)}
      {items&&bookmarked.length===0&&<Text style={hint}>Bookmark videos, PDFs and audio to find them here.</Text>}
      <Text accessibilityRole="header" style={heading}>Kira Studio</Text>
      {localError && <Text accessibilityRole="alert" style={{...hint,color:clay}}>Couldn’t unlock your notebooks. Pull down to retry.</Text>}
      {!studio && !localError && <ListSkeleton count={2}/>}
      {studio?.map(o=><ToolRow key={o.book+"."+o.id} title={o.name.replace(/^.+? · /,"")}
        detail={labels[o.kind]+" · "+new Date(o.created).toLocaleDateString("en-NG",{day:"numeric",month:"short"})}
        icon={o.kind==="audio"?"play-circle-outline":o.kind==="cards"?"albums-outline":"document-text-outline"}
        onPress={()=>router.push({pathname:"/notebooks",params:{book:o.book,workId:o.id}})}/>)}
      {studio?.length===0 && <Text style={hint}>Your lessons, podcasts and study sets appear here.</Text>}
    </View>
  </ToolPage>;
}
