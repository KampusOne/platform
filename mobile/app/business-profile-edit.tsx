import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { ToolButton, ToolField, ToolPage } from "@/src/components/toolkit";
import { ScreenSkeleton } from "@/src/components/skeleton";
import { ProfileAvatar } from "@/src/components/profile-avatar";
import { MediaImage } from "@/src/components/media-image";
import { DraftRecovery } from "@/src/components/draft-recovery";
import { useToast } from "@/src/components/toast";
import { useAppearance } from "@/src/lib/appearance";
import { api,ApiError,currentApiUrl } from "@/src/lib/api";
import { validPostId } from "@/src/lib/feed-posts";
import { useAuth } from "@/src/auth/auth-context";
import { cacheScopeForUser } from "@/src/lib/request-policy";
import { getDeviceCacheRevision } from "@/src/lib/device-cache";
import { useOwnedDraftRestore } from "@/src/lib/use-owned-draft-restore";
import { useOwnedDraftSave } from "@/src/lib/use-owned-draft-save";
import { businessFields,businessDraft,businessPayload,sameBusinessFields,restoreBusinessDraft,type BusinessFields,type BusinessProfile } from "@/src/lib/business-draft";
import {pickPhoto,uploadPreparedPhoto,type PreparedPhoto} from "@/src/lib/uploads";

export default function BusinessProfileEdit(){
  const {id}=useLocalSearchParams<{id?:string}>(),{user}=useAuth();
  return <OwnedBusinessProfileEdit key={`${user?cacheScopeForUser(user):'signed-out'}:${id??''}`} id={id} />;
}
function OwnedBusinessProfileEdit({id}:{id:string|undefined}) {
  const {user}=useAuth(),{theme,isDark}=useAppearance(),toast=useToast();
  const [profile,setProfile]=useState<BusinessProfile>();
  const [fields,setFields]=useState<BusinessFields>();
  const [checking,setChecking]=useState(true);
  const [editable,setEditable]=useState(false),[error,setError]=useState('');
  const [busy,setBusy]=useState(false),[retry,setRetry]=useState(0),[confirmed,setConfirmed]=useState(false);
  const [conflict,setConflict]=useState<BusinessProfile|null>(null);
  const [photos,setPhotos]=useState<Partial<Record<'avatar'|'cover',PreparedPhoto>>>({});
  const [missingPhotos,setMissingPhotos]=useState<('avatar'|'cover')[]>([]);
  const base=useRef<BusinessFields|undefined>(undefined),revision=useRef<string|undefined>(undefined),latest=useRef<BusinessFields|undefined>(undefined);
  const photoRef=useRef(photos),missingRef=useRef(missingPhotos),mounted=useRef(false),working=useRef(false);
  const key=`business-profile-draft.${user?.id??'anonymous'}.${id??'invalid'}`;
  const restored=useOwnedDraftRestore<unknown>(key,raw=>{
    if(raw===null)return;const saved=restoreBusinessDraft(raw);
    base.current=saved.base;revision.current=saved.revision;latest.current=saved.fields;setFields(saved.fields);
    const recovered={...saved.photos};for(const photo of Object.values(recovered))if(photo)photo.ownerRevision=getDeviceCacheRevision();
    photoRef.current=recovered;missingRef.current=saved.missingPhotos??[];setPhotos(recovered);setMissingPhotos(missingRef.current);
  },Boolean(user&&validPostId(id)));
  const record=()=>latest.current&&base.current?businessDraft(latest.current,base.current,revision.current,photoRef.current,missingRef.current):null;
  const saver=useOwnedDraftSave(key,record(),restored.ready&&Boolean(fields)&&!busy&&!confirmed);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  useEffect(()=>{
    if(!restored.ready)return;
    let active=true;const controller=new AbortController(),owner=getDeviceCacheRevision();setEditable(false);setError('');setChecking(true);
    if(!validPostId(id)){setChecking(false);setError('This business profile link is not valid.');return;}
    void api<{profile:BusinessProfile;editable:boolean}>(`/v1/agents/public-profile/${id}`,{cache:'no-store',signal:controller.signal}).then(result=>{
      if(!active||owner!==getDeviceCacheRevision())return;
      setProfile(result.profile);setEditable(result.editable&&Boolean(result.profile.revision));
      if(!latest.current){const values=businessFields(result.profile);base.current=values;revision.current=result.profile.revision;latest.current=values;setFields(values);}
    }).catch(caught=>{if(active&&owner===getDeviceCacheRevision())setError(caught instanceof Error?caught.message:'Your business profile could not load.');}).finally(()=>{if(active&&owner===getDeviceCacheRevision())setChecking(false);});
    return()=>{active=false;controller.abort();};
  },[id,retry,restored.ready]);
  const activeFor=(owner:number)=>mounted.current&&owner===getDeviceCacheRevision();
  function update(field:keyof BusinessFields,value:string){if(!restored.ready||busy||working.current||confirmed||!latest.current)return;const next={...latest.current,[field]:value};latest.current=next;setFields(next);setError('');}
  async function choose(kind:'avatar'|'cover'){
    if(busy||working.current||!editable||!restored.ready||confirmed)return;
    const owner=getDeviceCacheRevision();working.current=true;setBusy(true);
    try{const photo=await pickPhoto(kind);if(!activeFor(owner)||!photo)return;
      photoRef.current={...photoRef.current,[kind]:photo};missingRef.current=missingRef.current.filter(value=>value!==kind);setPhotos(photoRef.current);setMissingPhotos(missingRef.current);await saver.persist(record());
    }catch(caught){if(activeFor(owner))setError(caught instanceof Error?caught.message:'This photo could not open.');}
    finally{if(activeFor(owner)){working.current=false;setBusy(false);}}
  }
  async function finish(owner:number){
    saver.discard();setConfirmed(true);
    try{await saver.persist(null);}catch{if(activeFor(owner))setError('Your business profile is saved online, but its device draft could not be cleared. Retry finishing before leaving.');return;}
    if(!activeFor(owner))return;
    toast('Business profile saved','success');router.canGoBack()?router.back():router.replace({pathname:'/student-service',params:{id:id!}});
  }
  async function save(overwrite=false){
    if(!latest.current||busy||working.current||!editable||!id||!restored.ready||confirmed||(!overwrite&&conflict))return;
    const owner=getDeviceCacheRevision();working.current=true;setBusy(true);setError('');
    try{
      businessPayload(latest.current);
      if(missingRef.current.length)throw new Error('Choose the pending photo again before saving. Your text and uploaded photos are kept.');
      await saver.persist(record());if(!activeFor(owner))return;
      const fresh=await api<{profile:BusinessProfile;editable:boolean}>(`/v1/agents/public-profile/${id}`,{cache:'no-store',timeoutMs:12000});if(!activeFor(owner))return;
      setProfile(fresh.profile);setEditable(fresh.editable&&Boolean(fresh.profile.revision));
      if(!fresh.editable||!fresh.profile.revision)throw new Error('Editing is currently unavailable for this profile. Your draft is kept. Refresh and try again.');
      const online=businessFields(fresh.profile);
      if(overwrite&&conflict?.revision!==fresh.profile.revision){setConflict(fresh.profile);throw new Error('The online profile changed again. Review it before saving your edits.');}
      if(!Object.keys(photoRef.current).length&&sameBusinessFields(latest.current,online)){await finish(owner);return;}
      if(!overwrite&&base.current&&!sameBusinessFields(base.current,online)&&!sameBusinessFields(latest.current,online)){setConflict(fresh.profile);throw new Error('This profile changed online. Your edits are kept. Choose which version to use.');}
      base.current=online;revision.current=fresh.profile.revision;
      await saver.persist(record());if(!activeFor(owner))return;
      for(const kind of ['avatar','cover'] as const){
        const photo=photoRef.current[kind];if(!photo)continue;
        const receipt=await uploadPreparedPhoto('product',photo);if(!activeFor(owner))return;
        latest.current={...latest.current,[kind==='avatar'?'avatarMediaId':'coverMediaId']:receipt.id};
        const nextPhotos={...photoRef.current};delete nextPhotos[kind];photoRef.current=nextPhotos;setPhotos(nextPhotos);setFields(latest.current);
        await saver.persist(record());if(!activeFor(owner))return;
      }
      await api(`/v1/agents/public-profile/${id}`,{method:'PUT',timeoutMs:12000,body:JSON.stringify({...businessPayload(latest.current),expectedRevision:revision.current})});if(!activeFor(owner))return;
      await finish(owner);
    }catch(caught){
      if(!activeFor(owner))return;
      if(caught instanceof ApiError&&[401,403,404].includes(caught.status))setEditable(false);
      if(caught instanceof ApiError&&caught.status===409){
        try{const fresh=await api<{profile:BusinessProfile;editable:boolean}>(`/v1/agents/public-profile/${id}`,{cache:'no-store',timeoutMs:12000});if(!activeFor(owner))return;setConflict(fresh.profile);setEditable(fresh.editable&&Boolean(fresh.profile.revision));}catch{if(!activeFor(owner))return;setEditable(false);}
      }
      if(activeFor(owner))setError(caught instanceof Error?caught.message:'Your business profile could not be saved.');
    }finally{if(activeFor(owner)){working.current=false;setBusy(false);}}
  }
  async function useOnline(){
    if(!conflict||busy||working.current||!restored.ready)return;
    const owner=getDeviceCacheRevision(),next=businessFields(conflict);working.current=true;setBusy(true);
    try{await saver.persist(businessDraft(next,next,conflict.revision,{},[]));if(!activeFor(owner))return;latest.current=next;base.current=next;revision.current=conflict.revision;photoRef.current={};missingRef.current=[];setFields(next);setProfile(conflict);setPhotos({});setMissingPhotos([]);setConflict(null);setError('');}
    catch(caught){if(activeFor(owner))setError(caught instanceof Error?caught.message:'The online copy could not be saved on this device. Your edits are kept.');}
    finally{if(activeFor(owner)){working.current=false;setBusy(false);}}
  }
  const [showCategories,setShowCategories]=useState(false);
  const chosen=[...new Set((fields?.categories??'').split(',').map(s=>s.trim()).filter(Boolean))];
  const approved=profile?.approvedCategories ?? [];
  const text = {
    fontFamily: theme.font.body,
    color: theme.textMuted,
    fontSize: 13,
    lineHeight: 20,
  };
  const heading = {fontFamily:theme.font.displayStrong,fontSize:20,color:theme.text};
  const row = {flexDirection:"row" as const,alignItems:"center" as const,gap:10};
  const line = {borderColor:theme.border,borderWidth:1,borderRadius:19,backgroundColor:theme.surface};
  const cover = photos.cover?.uri ?? (fields?.coverMediaId ? currentApiUrl()+"/v1/media/"+fields.coverMediaId : profile?.coverImageUrl);
  const avatar = photos.avatar?.uri ?? (fields?.avatarMediaId ? currentApiUrl()+"/v1/media/"+fields.avatarMediaId : profile?.profileImageUrl);
  const allowPhotos = !busy && editable && restored.ready && !confirmed;
  const canWrite = restored.ready && !busy && !confirmed;
  const unsaved = !!fields && !!base.current && (!sameBusinessFields(fields,base.current) || !!photos.avatar || !!photos.cover);
  const [contactOpen,toggleContact]=useState<boolean|null>(null);
  const [preview,showPreview]=useState(false);
  const contactCount = [fields?.phone,fields?.whatsapp,fields?.pickupLocation].filter(value=>value?.trim()).length;
  const showContact=contactOpen??(contactCount>0);
  return (
    <ToolPage title="Business profile" action={fields && <Pressable accessibilityRole="button"
      accessibilityLabel={preview?"Edit details":"Preview business profile"} onPress={()=>showPreview(!preview)}
      style={{...row,minHeight:44,paddingHorizontal:9}}>
      <Ionicons name={preview?"create-outline":"eye-outline"} color={theme.accentText} size={21}/>
      <Text style={{...text,color:theme.accentText,fontFamily:theme.font.semibold}}>{preview?"Edit":"Preview"}</Text>
    </Pressable>}>
      <DraftRecovery loading={false} error={restored.error} onRetry={restored.retry} />
      {saver.warning?<Text accessibilityRole="alert" style={text}>{saver.warning}</Text>:null}
      {!fields ? (
        error ? (
          <>
            <Text accessibilityRole="alert" style={text}>
              {error}
            </Text>
            <ToolButton
              secondary
              label="Try again"
              onPress={() => setRetry((value) => value + 1)}
            />
          </>
        ) : restored.error ? null : (
          <ScreenSkeleton variant="profile" />
        )
      ) : (
        <>
          {!editable && !checking ? (
            <Text
              accessibilityRole="alert"
              style={{ ...text, marginBottom: 18 }}
            >
              Editing is currently unavailable. Your draft is kept. Refresh
              the profile to check access again.
            </Text>
          ) : null}
          <View style={{...line,borderRadius:24,overflow:"hidden",marginBottom:24}}>
            <Pressable accessibilityRole="button" accessibilityLabel="Choose business cover photo"
              disabled={!allowPhotos||preview} onPress={()=>void choose("cover")}>
              {cover ? <MediaImage uri={cover} accessibilityLabel="Business cover preview" resizeMode="cover"
                style={{width:"100%",height:118}}/> :
                <LinearGradient colors={isDark?["#42261C","#5C3629","#291C19"]:["#F8DBBE","#F6B798","#D67B5C"]}
                  start={{x:0,y:.4}} end={{x:1,y:1}} style={{height:118,overflow:"hidden"}}>
                  {[0,1,2,3,4].map(i=><View key={i} style={{position:"absolute",height:264,width:264,
                    top:-70,right:14+i*35,borderRadius:132,borderWidth:1.5,borderColor:"#FFFFFF50"}}/>)}
                </LinearGradient>}
              {!preview && <View style={{...row,position:"absolute",top:11,right:11,gap:6,borderRadius:13,
                backgroundColor:theme.surface,paddingHorizontal:12,paddingVertical:9}}>
                <Ionicons name="camera-outline" size={16} color={theme.text}/>
                <Text style={{...text,color:theme.text,fontFamily:theme.font.semibold,fontSize:12}}>{cover?"Edit cover":"Add cover"}</Text>
              </View>}
            </Pressable>
            <View style={{paddingHorizontal:17,paddingBottom:18,gap:12}}>
              <View style={{...row,marginTop:-31,alignItems:"flex-end"}}>
                <Pressable accessibilityRole="button" accessibilityLabel="Choose business profile photo"
                  disabled={!allowPhotos||preview} onPress={()=>void choose("avatar")}
                  style={{padding:4,borderRadius:48,backgroundColor:theme.surface}}>
                  <ProfileAvatar name={fields.displayName} imageUrl={avatar??null} size={76}/>
                  {!preview && <View style={{position:"absolute",right:0,bottom:0,padding:6,borderRadius:16,backgroundColor:theme.deepBrand}}>
                    <Ionicons name="camera" size={16} color="#FFF"/>
                  </View>}
                </Pressable>
                <View style={{flex:1,paddingBottom:3,paddingTop:38,gap:2}}>
                  <Text numberOfLines={2} style={{...heading,fontSize:18}}>{fields.displayName.trim()||"Your business"}</Text>
                  <Text style={text}>{preview?"Public preview":unsaved?"Unsaved changes":profile?.agentType==="VENDOR"?"Shop profile":"Service profile"}</Text>
                </View>
              </View>
              {!!fields.biography.trim() && <Text style={{...text,color:theme.text}} numberOfLines={preview?undefined:2}>{fields.biography}</Text>}
              {chosen.length>0 && <View style={{...row,flexWrap:"wrap",gap:6}}>
                {chosen.map(c=><Text key={c} style={{...text,fontSize:12,paddingVertical:4,paddingHorizontal:10,
                  color:theme.accentText,backgroundColor:theme.surfaceTint,borderRadius:8}}>{c}</Text>)}
              </View>}
              {preview && ([["call-outline",fields.phone],["logo-whatsapp",fields.whatsapp],["location-outline",fields.pickupLocation]] as const)
                .map(([icon,value])=>value.trim() ? <View key={icon} style={row}>
                  <Ionicons name={icon} size={18} color={theme.accentText}/><Text style={{...text,flex:1,color:theme.text}}>{value}</Text>
                </View> : null)}
            </View>
          </View>
          {!preview && <>
          <Text accessibilityRole="header" style={{...heading,marginBottom:16}}>About your business</Text>
          <ToolField
            label="Business name"
            value={fields.displayName}
            onChangeText={(value) => update("displayName", value)}
            maxLength={120}
            editable={canWrite}
          />
          <ToolField
            label="Business bio"
            value={fields.biography}
            onChangeText={(value) => update("biography", value)}
            multiline
            maxLength={2000}
            editable={canWrite}
            placeholder="Tell people what you offer"
          />
          <Text style={{...text,textAlign:"right",marginTop:-13,marginBottom:17,fontSize:11}}>{fields.biography.length.toLocaleString()} / 2,000</Text>
          {profile?.agentType==="VENDOR" ? <View style={{gap:10,marginBottom:20}}>
            <Text style={{color:theme.text,fontFamily:theme.font.semibold}}>Shop categories</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Choose approved categories" disabled={busy||confirmed||!editable}
              accessibilityState={{expanded:showCategories}} onPress={()=>setShowCategories(open=>!open)}
              style={{...row,...line,padding:15,borderRadius:13}}>
              <Text style={{...text,flex:1,color:theme.text}}>{chosen.join(' · ')||'Choose up to eight categories'}</Text>
              <Ionicons color={theme.accentText} name={showCategories?'chevron-up':'chevron-down'} size={18}/>
            </Pressable>
            {showCategories ? <View style={{gap:4}}>
              {!approved.length ? <Text style={text}>No approved categories were returned. Refresh your profile to check again.</Text> : null}
              {[...new Set([...chosen.filter(item=>!approved.includes(item)),...approved])].map(option=>{
                const checked=chosen.includes(option);
                const disabled=busy||confirmed||!editable||!checked&&chosen.length>=8;
                return <Pressable key={option} accessibilityRole="checkbox" accessibilityState={{checked,disabled}}
                  disabled={disabled} onPress={()=>update("categories",(checked?chosen.filter(value=>value!==option):[...chosen,option]).join(", "))}
                  style={{flexDirection:"row",gap:12,alignItems:"center",minHeight:44,opacity:disabled?.5:1}}>
                  <Ionicons name={checked?"checkbox":"square-outline"} size={22} color={theme.accentText}/>
                  <Text style={{...text,flex:1,color:theme.text}}>{option}{!approved.includes(option)?" · Remove unapproved category":""}</Text>
                </Pressable>;
              })}
            </View>:null}
          </View> : profile ? <>
          <ToolField
            label="Categories"
            value={fields.categories}
            onChangeText={value=>update("categories",value)}
            maxLength={408}
            editable={canWrite}
            placeholder="Restaurant, Food, Drinks"
          />
          <Text style={{ ...text, marginTop: -10, marginBottom: 20 }}>
            Separate up to eight categories with commas.
          </Text>
          </> : null}
          <View style={{...line,paddingHorizontal:16,marginBottom:20}}>
          <Pressable accessibilityRole="button" accessibilityState={{expanded:showContact}} onPress={()=>toggleContact(!showContact)}
            style={{...row,paddingVertical:16}}>
            <Ionicons name="call-outline" size={21} color={theme.accentText}/>
            <View style={{flex:1,gap:3}}>
              <Text style={{...heading,fontSize:17}}>Contact & location</Text>
              <Text style={text}>{contactCount ? contactCount+" public "+(contactCount===1?"detail":"details") : "Optional · Add ways to reach you"}</Text>
            </View>
            <Ionicons name={showContact?"chevron-up":"chevron-down"} size={19} color={theme.textMuted}/>
          </Pressable>
          {showContact && <>
          <Text style={{...text,marginBottom:14}}>Customers can see the details you enter here. Your verification documents stay private.</Text>
          <ToolField
            label="Public phone number (optional)"
            value={fields.phone ?? ""}
            onChangeText={(value) => update("phone", value)}
            keyboardType="phone-pad"
            maxLength={20}
            editable={canWrite}
            placeholder="08012345678"
          />
          {!!fields.phone.trim() && fields.phone!==fields.whatsapp && <Pressable accessibilityRole="button"
            disabled={!canWrite} style={{...row,minHeight:44,marginTop:-10}} onPress={()=>update("whatsapp",fields.phone)}>
            <Ionicons name="copy-outline" color={theme.accentText} size={16}/>
            <Text style={{...text,color:theme.accentText}}>Use the same number for WhatsApp</Text>
          </Pressable>}
          <ToolField
            label="Public WhatsApp number (optional)"
            value={fields.whatsapp ?? ""}
            onChangeText={(value) => update("whatsapp", value)}
            keyboardType="phone-pad"
            maxLength={20}
            editable={canWrite}
            placeholder="08012345678"
          />
          <ToolField
            label="Public location (optional)"
            value={fields.pickupLocation ?? ""}
            onChangeText={(value) => update("pickupLocation", value)}
            maxLength={500}
            multiline
            editable={canWrite}
            placeholder="Where customers can find you"
          />
          </>}
          </View>
          </>}
          {missingPhotos.length?<Text accessibilityRole="alert" style={text}>Choose the pending {missingPhotos.join(" and ")} photo again. Browser photo previews are kept while the tab stays open.</Text>:null}
          {conflict?<View style={{gap:10,marginBottom:16}}><Text style={text}>Online profile: {conflict.displayName}. Your edits are kept below.</Text><ToolButton secondary label="Use online profile" disabled={busy} onPress={()=>void useOnline()} /><ToolButton label="Save my edits" disabled={busy||!editable} onPress={()=>void save(true)} /></View>:null}
          {error ? (
            <Text
              accessibilityRole="alert"
              style={{ ...text, color: theme.error, marginBottom: 12 }}
            >
              {error}
            </Text>
          ) : null}
          {!editable&&!checking?<ToolButton secondary label="Refresh profile" disabled={busy} onPress={()=>setRetry(value=>value+1)} />:null}
          {confirmed?<ToolButton label="Retry finishing" disabled={busy} onPress={()=>{if(working.current)return;const owner=getDeviceCacheRevision();working.current=true;setBusy(true);void finish(owner).finally(()=>{if(activeFor(owner)){working.current=false;setBusy(false);}});}} />:<ToolButton
            label={busy ? "Saving…" : "Save business profile"}
            disabled={busy || !editable || !restored.ready || Boolean(conflict)}
            onPress={() => void save()}
          />}
        </>
      )}
    </ToolPage>
  );
}
