import { useAuth } from "@/src/auth/auth-context";
import { queuePublication } from "@/src/lib/publishing";
import { readOwnedDraft, writeCache } from "@/src/lib/device-cache";
import { useOwnedDraftSave } from '@/src/lib/use-owned-draft-save';
import { useOwnedDraftRestore } from '@/src/lib/use-owned-draft-restore';
import { restoreListingDraft } from '@/src/lib/form-drafts';
import { moveListingPhoto } from '@/src/lib/listing-photos';
import { productEditMatches, sellerProductPhotos, type SellerProduct } from '@/src/lib/listing-editor';
import { DraftRecovery } from '@/src/components/draft-recovery';
import { RetryIconButton } from '@/src/components/retry-icon-button';
import { MediaImage } from '@/src/components/media-image';
import { ImageViewer } from '@/src/components/image-viewer';
import { cacheScopeForUser } from '@/src/lib/request-policy';
import { useCallback, useEffect, useRef, useState } from "react";
import { randomUUID } from 'expo-crypto';
import { Ionicons } from '@expo/vector-icons';
import { nairaToKobo } from '@/src/lib/money-input';
import { router, useLocalSearchParams } from "expo-router";
import { Alert, Pressable, ScrollView, Text, View } from "react-native";
import { ToolPage, ToolButton, ToolField } from "@/src/components/toolkit";
import { useToast } from "@/src/components/toast";
import { useAppearance } from "@/src/lib/appearance";
import { api } from "@/src/lib/api";
import { pickAndUpload } from "@/src/lib/uploads";
const pendingListings=new Set<string>();
export default function CreateListing() {
  const {user}=useAuth(),{role,id}=useLocalSearchParams<{role:string;id?:string}>();
  return <CreateListingForm key={(user?cacheScopeForUser(user):'signed-out')+':'+(role==='TUTOR'?'tutor':'vendor')+':'+(id??'new')}/>;
}
function CreateListingForm() {
  const { role, id } = useLocalSearchParams<{ role: string; id?: string }>();
  const tutor = role === "TUTOR";
  const editing = !tutor && Boolean(id);
  const {user}=useAuth();
  const draftKey=editing?`listing-draft.${user?.id}.vendor.edit.${id}`:`listing-draft.${user?.id}.${tutor?"tutor":"vendor"}`;
  const editDraft=useRef<ReturnType<typeof restoreListingDraft>|null>(null);
  const [product,setProduct]=useState<SellerProduct|null>(null);
  const [editRevision,setEditRevision]=useState<number|undefined>();
  const [editStock,setEditStock]=useState<number|undefined>();
  const [editReady,setEditReady]=useState(false),[editLoading,setEditLoading]=useState(false);
  const [editError,setEditError]=useState(''),[editConflict,setEditConflict]=useState(false),[editRetry,setEditRetry]=useState(0);
  const currentDraftKey=useRef(draftKey);
  currentDraftKey.current=draftKey;
  const requestPayload=useRef("");
  const formLock=useRef(false);
  const draftCompleted=useRef(false);
  const { theme } = useAppearance();
  const toast = useToast();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const [stock, setStock] = useState("1");
  const [code, setCode] = useState("");
  const [location, setLocation] = useState("");
  const [images,setImages]=useState<string[]>([]);
  const image=images[0]??'';
  const [photoPreview,setPhotoPreview]=useState<string|null>(null);
  const requestId=useRef(randomUUID());
  const createdId=useRef<string|null>(null);
  useEffect(()=>{
    createdId.current=null;requestId.current=randomUUID();requestPayload.current="";
    formLock.current=false;draftCompleted.current=false;setBusy(false);
    setName("");setDescription("");setPrice("");setStock("1");setCode("");setLocation("");setImages([]);setPhotoPreview(null);setCategory("");setCategoryQuery("");setShowAllCategories(false);
  },[draftKey]);
  const restored=useOwnedDraftRestore<unknown>(draftKey,value=>{
    if(value===null)return;
    const d=restoreListingDraft(value);
    if(d.requestId && pendingListings.has(d.requestId))return;
    if(editing)editDraft.current=d;
    setName(d.name??'');setDescription(d.description??'');setPrice(d.price??'');setStock(d.stock||'1');setCode(d.code??'');setLocation(d.location??'');setImages(d.images);setCategory(d.category??'');
    createdId.current=editing?null:d.createdId??null;requestId.current=d.requestId??randomUUID();requestPayload.current=d.requestPayload??'';
  },Boolean(user?.id));
  const draftReady=restored.ready;
  const [pickupReady,setPickupReady]=useState(false),[pickupLoading,setPickupLoading]=useState(!tutor),[pickupError,setPickupError]=useState(''),[pickupRetry,setPickupRetry]=useState(0);
  useEffect(()=>{
    if(tutor)return;
    let active=true;const controller=new AbortController();setPickupLoading(true);setPickupReady(false);setPickupError('');
    void api<{storefront:{pickup_location?:string|null;pickup_place_id?:string|null}|null}>('/v1/agents/storefront',{cache:'reload',signal:controller.signal,timeoutMs:12000}).then(result=>{
      if(active)setPickupReady(Boolean(result.storefront?.pickup_place_id&&result.storefront.pickup_location&&result.storefront.pickup_location.trim().length>=5));
    }).catch(error=>{if(active)setPickupError(error instanceof Error?error.message:'Your store details could not load.');}).finally(()=>{if(active)setPickupLoading(false);});
    return()=>{active=false;controller.abort();};
  },[tutor,draftKey,pickupRetry]);
  const pickupBlocked=!tutor&&(pickupLoading||!pickupReady);

  const applyProduct=(p:SellerProduct)=>{
    setName(p.name);setDescription(p.description);setPrice(String(Number(p.price_kobo)/100));setStock(String(p.stock_quantity));
    setCategory(p.category_id);setImages(sellerProductPhotos(p));setEditRevision(Number(p.listing_revision));setEditStock(Number(p.stock_quantity));
  };
  useEffect(()=>{
    if(!editing||!draftReady||!user?.id)return;
    let active=true;const controller=new AbortController();
    setEditLoading(true);setEditReady(false);setEditError('');
    void api<{products:SellerProduct[]}>('/v1/agents/products',{cache:'reload',signal:controller.signal,timeoutMs:15000}).then(result=>{
      if(!active)return;
      const p=result.products?.find(p=>p.id===id&&p.status!=='ARCHIVED');
      if(!p)throw Error('This product is no longer available to edit.');
      setProduct(p);
      const d=editDraft.current;
      if(!d){applyProduct(p);setEditConflict(false);}else{
        setEditRevision(d.editRevision??Number(p.listing_revision));setEditStock(d.editStock??Number(p.stock_quantity));
        let alreadySaved=false;
        try { alreadySaved=productEditMatches(p,{name:d.name,description:d.description,categoryId:d.category,priceKobo:nairaToKobo(d.price),imageUrls:d.images,
          ...(Number(d.stock)!==d.editStock?{stockQuantity:Number(d.stock)}:{}),preparationMinutes:Number(p.preparation_minutes),packageWeightGrams:p.package_weight_grams,
          packageLengthCm:p.package_length_cm===null?null:Number(p.package_length_cm),packageWidthCm:p.package_width_cm===null?null:Number(p.package_width_cm),packageHeightCm:p.package_height_cm===null?null:Number(p.package_height_cm),bicycleDeliveryEligible:p.bicycle_delivery_eligible}); } catch { /* Incomplete drafts remain editable. */ }
        createdId.current=alreadySaved?p.id:null;
        const conflict=!alreadySaved&&d.editRevision!==undefined&&(d.editRevision!==Number(p.listing_revision)||Number(d.stock)!==d.editStock&&d.editStock!==Number(p.stock_quantity));
        setEditConflict(conflict);
        if(conflict)setEditError('This product changed. Reload its current details before saving.');
      }
      setEditReady(true);
    }).catch(error=>{if(active)setEditError(error instanceof Error?error.message:'Product details could not load.');}).finally(()=>{if(active)setEditLoading(false);});
    return()=>{active=false;controller.abort();};
  },[editing,id,draftReady,editRetry]);
  function reloadProduct(){
    Alert.alert('Reload product?','Replace unsaved changes with the current product details.',[
      {text:'Cancel',style:'cancel'},{text:'Reload',onPress:()=>{editDraft.current=null;createdId.current=null;setEditConflict(false);setEditRetry(n=>n+1);}},
    ]);
  }
  const [pricePreview,setPricePreview]=useState<{ready:boolean;ruleId?:string;message?:string;baseKobo:number;platformKobo:number;processingEstimateKobo:number;customerEstimateKobo:number;sellerCommissionKobo:number}|null>(null);
  const [calculatingRates,setCalculatingRates]=useState(false),[rateError,setRateError]=useState(''),[rateRetry,setRateRetry]=useState(0);
  useEffect(()=>{
    setRateError('');setPricePreview(null);
    if(tutor||!price.trim()){setCalculatingRates(false);return;}
    let valid=true,amount:number;try{amount=nairaToKobo(price);}catch{setCalculatingRates(false);return;}
    setCalculatingRates(true);
    const controller=new AbortController();
    const timer=setTimeout(()=>void api<typeof pricePreview>('/v1/agents/products/price-preview?priceKobo='+amount,{timeoutMs:15000,signal:controller.signal,cache:'no-store'}).then(r=>{if(valid){setPricePreview(r);if(!r?.ready)setRateError(r?.message||'Checkout pricing is temporarily unavailable. You can still upload this product.');}}).catch(error=>{if(valid)setRateError(error instanceof Error?error.message:'Checkout pricing could not load. You can still upload this product.');}).finally(()=>{if(valid)setCalculatingRates(false);}),300);
    return()=>{valid=false;clearTimeout(timer);controller.abort();};
  },[price,tutor,rateRetry]);
  const [categories, setCategories] = useState<{ id: string; name: string }[]>(
    [],
  );
  const [category, setCategory] = useState("");
  const [categoryQuery, setCategoryQuery] = useState("");
  const [showAllCategories, setShowAllCategories] = useState(false);
  const [categoriesLoading, setCategoriesLoading] = useState(false);
  const [categoriesError, setCategoriesError] = useState("");
  const alive = useRef(true), categoryRequest = useRef(0);
  useEffect(() => { alive.current = true; return () => { alive.current = false; categoryRequest.current++; }; }, []);
  const [busy, setBusy] = useState(false);
  const photoTask=useRef<ReturnType<typeof pickAndUpload>|null>(null);
  const [uploading,setUploading]=useState(false);
  const listingDraft={name,description,price,stock,code,location,image,images,category,createdId:createdId.current,requestId:requestId.current,requestPayload:requestPayload.current,
    ...(editing&&editRevision!==undefined&&editStock!==undefined?{editRevision,editStock}:{})};
  const draftSave=useOwnedDraftSave(draftKey,listingDraft,draftReady&&Boolean(user?.id)&&(!editing||editReady)&&!busy&&!draftCompleted.current);
  const loadCategories = useCallback(async () => {
    const turn = ++categoryRequest.current;
    setCategoriesLoading(true); setCategoriesError("");
    try {
      const result = await api<{ categories: { id: string; name: string }[] }>("/v1/agents/product-categories", { cache: "reload" });
      if (!alive.current || turn !== categoryRequest.current) return;
      setCategories(result.categories);
      setCategory(current => result.categories.some(c => c.id === current) ? current : "");
      if (!result.categories.length) setCategoriesError("No approved categories are available for your campus yet. Contact support or try again later.");
    } catch (e) {
      if (alive.current && turn === categoryRequest.current) setCategoriesError(e instanceof Error ? e.message : "Product categories could not load.");
    } finally {
      if (alive.current && turn === categoryRequest.current) setCategoriesLoading(false);
    }
  }, [draftKey]);
  useEffect(() => { if (!tutor) void loadCategories(); }, [tutor, loadCategories]);
  let formHint = "";
  if(tutor&&code.trim().length<2)formHint="Add a course code.";
  else if (!tutor && !categories.length) formHint = categoriesLoading ? "Loading product categories…" : "Load product categories to finish your listing.";
  else if (!tutor && !categories.some(option=>option.id===category)) formHint = "Choose an approved product category.";
  else if (!tutor && !image && !(uploading && !editing)) formHint = "Add at least one product photo.";
  else if (name.trim().length < (tutor?3:2)) formHint = tutor?"Enter a title with at least 3 characters.":"Enter a name with at least 2 characters.";
  else if (description.trim().length < (tutor?20:10)) formHint = tutor?"Add a description with at least 20 characters.":"Add a description with at least 10 characters.";
  else {
    try { nairaToKobo(price); } catch (e) { formHint = e instanceof Error ? e.message : "Enter a valid price."; }
    if (!formHint && (!/^\d+$/.test(stock.trim()) || Number(stock) > (tutor ? 500 : 1_000_000) || Number(stock) < (tutor ? 1 : 0))) formHint = tutor ? "Enter 1 to 500 available places." : "Enter a whole stock quantity from 0 to 1,000,000.";
  }
  if(createdId.current)formHint="";
  const fieldsLocked=pickupBlocked||busy||!draftReady||Boolean(createdId.current)||editing&&(!editReady||editLoading||editConflict);
  async function upload() {
    if(uploading||fieldsLocked||images.length>=6)return;
    const operationKey=draftKey;
    setUploading(true);
    try {
      photoTask.current = pickAndUpload("product");
      const file = await photoTask.current;
      if(alive.current&&currentDraftKey.current===operationKey&&file)setImages(current=>current.includes(file.url)?current:[...current,file.url].slice(0,6));
    } catch (e) {
      if(alive.current&&currentDraftKey.current===operationKey)toast(e instanceof Error ? e.message : "Upload failed", "error");
    } finally {
      photoTask.current=null;
      if(alive.current&&currentDraftKey.current===operationKey)setUploading(false);
    }
  }
  async function save() {
    if (pickupBlocked || formLock.current || busy || (editing && uploading) || !draftReady || formHint || editing&&(!editReady||editLoading||editConflict||!product)) return;
    const operationKey=draftKey;
    const stillCurrent=()=>alive.current&&currentDraftKey.current===operationKey;
    formLock.current=true;setBusy(true);
    try {
      if(editing&&product){
        const details={name,description,categoryId:category,priceKobo:nairaToKobo(price),imageUrl:image||null,imageUrls:images,
          expectedRevision:editRevision,
          ...(Number(stock)!==editStock?{stockQuantity:Number(stock),expectedStockQuantity:editStock}:{}),
          preparationMinutes:Number(product.preparation_minutes),packageWeightGrams:product.package_weight_grams,
          packageLengthCm:product.package_length_cm===null?null:Number(product.package_length_cm),
          packageWidthCm:product.package_width_cm===null?null:Number(product.package_width_cm),
          packageHeightCm:product.package_height_cm===null?null:Number(product.package_height_cm),bicycleDeliveryEligible:product.bicycle_delivery_eligible};
        await draftSave.persist(listingDraft);if(!stillCurrent())return;
        if(!createdId.current){
          try { await api('/v1/agents/products/'+encodeURIComponent(product.id),{method:'PUT',body:JSON.stringify(details)}); }
          catch(error){
            const fresh=await api<{products:SellerProduct[]}>('/v1/agents/products',{cache:'reload'}).catch(()=>null);
            if(!stillCurrent())return;
            const actual=fresh?.products?.find(p=>p.id===product.id);
            if(!actual||!productEditMatches(actual,details)){
              if(error&&typeof error==='object'&&'code'in error&&error.code==='CONFLICT'){setEditConflict(true);setEditError('This product changed. Reload its current details before saving.');}
              throw error;
            }
          }
          if(!stillCurrent())return;createdId.current=product.id;
        }
        draftCompleted.current=true;draftSave.discard();await writeCache(draftKey,null);
        if(!stillCurrent())return;toast('Product saved','success');router.back();return;
      }
      const path = tutor ? "/v1/agents/tutorials" : "/v1/agents/products";
      const body = tutor
        ? {
            requestId:requestId.current,
            courseCode: code,
            title: name,
            description,
            format: "IN_PERSON",
            priceKobo: nairaToKobo(price),
            capacity: Number(stock),
            locationText: location,
          }
        : {
            name,
            description,
            category: categories.find((c) => c.id === category)?.name,
            categoryId: category,
            priceKobo: nairaToKobo(price),
            stockQuantity: Number(stock),
            imageUrl: image || null,
            imageUrls:images,
            requestId:requestId.current,
            pricingPolicyId:pricePreview?.ready&&pricePreview.baseKobo===nairaToKobo(price)?pricePreview.ruleId:undefined,
          };
      const {requestId: _previous,...details}=body;
      const signature=JSON.stringify(Object.fromEntries(Object.entries(details).filter(([field])=>field!=='pricingPolicyId')));
      if(!createdId.current&&requestPayload.current!==signature){requestId.current=randomUUID();requestPayload.current=signature;}
      body.requestId=requestId.current;
      const snapshot={...listingDraft,requestId:body.requestId,requestPayload:signature};
      const pendingPhoto = photoTask.current;
      await draftSave.persist(snapshot);
      if(!stillCurrent())return;
      let submittedId=createdId.current;
      let submittedDraft=snapshot;
      async function replaceSnapshot(next: typeof snapshot | null) {
        // A later editor may already have saved an entirely new listing here.
        const latest=await readOwnedDraft<typeof snapshot>(operationKey);
        if(JSON.stringify(latest)!==JSON.stringify(submittedDraft))return;
        await draftSave.persist(next);
        if(next)submittedDraft=next;
      }
      queuePublication({
        title:tutor?"Tutorial session":"Product",
        run:async(progress,signal)=>{
          if(pendingPhoto && !tutor){
            const photo=await pendingPhoto;
            if(!photo)throw Error("Choose a product photo and try again.");
            const gallery=Array.from(new Set([...images,photo.url])).slice(0,6);
            body.imageUrls=gallery;
            body.imageUrl=gallery[0]!;
            const {requestId: _,pricingPolicyId: _policy,...submittedFields}=body;
            await replaceSnapshot({...submittedDraft,images:gallery,image:gallery[0]!,requestPayload:JSON.stringify(submittedFields)});
          }
          if(signal.aborted)return;
          progress(0.45);
          if(!submittedId){
            const created=await api<{id:string}>(path,{method:"POST",body:JSON.stringify(body),signal});
            if(!created?.id)throw Error("The listing could not be confirmed.");
            submittedId=created.id;
            if(stillCurrent())createdId.current=created.id;
          }
          if(signal.aborted)return;
          if(tutor){
            progress(0.78);
            await replaceSnapshot({...submittedDraft,createdId:submittedId});
            if(signal.aborted)return;
            await api(path+"/"+submittedId+"/status",{method:"PATCH",body:JSON.stringify({status:"SUBMITTED"}),signal});
          }
          if(!signal.aborted)await replaceSnapshot(null).catch(()=>undefined);
        },
        onFailure:()=>{pendingListings.delete(body.requestId);if(stillCurrent())setBusy(false)},
        onSuccess:()=>{pendingListings.delete(body.requestId)}
      });
      pendingListings.add(body.requestId);
      draftCompleted.current=true;draftSave.discard();
      router.back();
    } catch (e) {
      if(stillCurrent()){
        const reason=e&&typeof e==='object'&&'details' in e?(e.details as {reason?:string}|null)?.reason:null;
        if(reason==='VENDOR_PICKUP_REQUIRED')setPickupReady(false);
        if(!tutor&&!createdId.current&&reason!=='VENDOR_PICKUP_REQUIRED'&&e&&typeof e==='object'&&'code' in e&&e.code==='CONFLICT')setRateRetry(n=>n+1);
        toast(e instanceof Error ? e.message : "Could not save listing", "error");
      }
    } finally {
      if(stillCurrent()){formLock.current=false;setBusy(false);}
    }
  }
  const matchingCategories = categories.filter(c=>c.name.toLocaleLowerCase("en-NG").includes(categoryQuery.trim().toLocaleLowerCase("en-NG")));
  const selectedCategory = categories.find(c=>c.id===category);
  const expandedCategories = categories.length <= 4 || showAllCategories;
  return (
    <ToolPage title={editing?"Edit product":tutor ? "Create tutorial" : "Create product"}>
      <DraftRecovery error={restored.error} loading={restored.loading} onRetry={restored.retry}/>
      {pickupBlocked?<View style={{padding:16,gap:12,marginBottom:20,borderRadius:16,backgroundColor:theme.surface,borderWidth:1,borderColor:theme.border}}>
        <Text accessibilityRole={pickupError?'alert':undefined} style={{fontFamily:theme.font.body,color:theme.text,lineHeight:22}}>{pickupLoading?'Checking your store pickup details…':pickupError||'Save your pickup address and map location before uploading products.'}</Text>
        {!pickupLoading?<ToolButton secondary label={pickupError?'Retry store details':'Save pickup address and location'} onPress={()=>pickupError?setPickupRetry(n=>n+1):router.replace('/store-settings')}/>:null}
      </View>:null}

      {editing&&editLoading?<Text style={{fontFamily:theme.font.body,color:theme.textMuted,marginBottom:12}}>Loading product…</Text>:null}
      {editing&&editError?<View style={{flexDirection:'row',alignItems:'center',gap:10,marginBottom:16}}><Text accessibilityRole="alert" style={{flex:1,fontFamily:theme.font.body,color:theme.error}}>{editError}</Text><RetryIconButton label={editConflict?'Reload current product':'Retry loading product'} busy={editLoading} onPress={()=>editConflict?reloadProduct():setEditRetry(n=>n+1)}/></View>:null}
      {draftSave.warning?<Text accessibilityRole="alert" style={{fontFamily:theme.font.body,color:theme.error,lineHeight:21,marginBottom:12}}>{draftSave.warning}</Text>:null}
      {tutor ? <View style={{ padding:16, borderRadius:16, borderWidth:1, borderColor:theme.border,
        backgroundColor:theme.surface, marginBottom:20, gap:6 }}>
        <Text style={{ fontFamily:theme.font.displayStrong, color:theme.text, fontSize:21 }}>
          New session
        </Text>
        <Text style={{ fontFamily:theme.font.body, color:theme.textMuted, lineHeight:20, fontSize:13 }}>
          Describe the tutorial, set your price and submit for approval.
        </Text>
      </View> : null}
      {!tutor ? (
        <View style={{padding:14,borderWidth:1,borderColor:theme.border,borderRadius:22,backgroundColor:theme.surface,marginBottom:18}}>
          <View style={{flexDirection:"row",alignItems:"center",gap:10,marginTop:4,marginBottom:14}}>
            <Text style={{flex:1,fontFamily:theme.font.displayStrong,color:theme.text,fontSize:18}}>Product photos</Text>
            <Text style={{fontFamily:theme.font.medium,color:theme.textMuted,fontSize:13}}>{images.length} / 6</Text>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled"
            contentContainerStyle={{flexGrow:1,alignItems:"flex-start",gap:10}}>
            {images.map((url,index)=><View key={url} style={{width:132,gap:6}}>
              <Pressable accessibilityRole="button" accessibilityLabel={`Preview product photo ${index+1}`} onPress={()=>setPhotoPreview(url)}
                style={{height:126,borderRadius:14,overflow:"hidden"}}>
                <MediaImage uri={url} accessibilityLabel={`Product photo ${index+1}`} style={{width:"100%",height:"100%"}}/>
                <View style={{position:"absolute",bottom:7,left:7,borderRadius:9,paddingHorizontal:8,paddingVertical:4,backgroundColor:"rgba(20,15,12,.78)"}}>
                  <Text style={{fontFamily:theme.font.semibold,color:"white",fontSize:11}}>{index===0?"Cover photo":"Photo "+(index+1)}</Text>
                </View>
              </Pressable>
              <View style={{flexDirection:"row",backgroundColor:theme.surface,borderRadius:12}}>
                {([-1,1] as const).map(direction=>{
                  const disabled=fieldsLocked||index+direction<0||index+direction>=images.length;
                  return <Pressable key={direction} accessibilityRole="button" accessibilityLabel={`Move photo ${index+1} ${direction<0?"earlier":"later"}`}
                    accessibilityState={{disabled}} disabled={disabled} onPress={()=>setImages(current=>moveListingPhoto(current,index,index+direction))}
                    style={{flex:1,minHeight:44,alignItems:"center",justifyContent:"center",opacity:disabled ? 0.4 : 1}}>
                    <Ionicons name={direction<0?"arrow-back":"arrow-forward"} size={17} color={theme.text}/>
                  </Pressable>;
                })}
                <Pressable accessibilityRole="button" accessibilityLabel={`Remove photo ${index+1}`} disabled={fieldsLocked}
                  onPress={()=>setImages(current=>current.filter((_,i)=>i!==index))} style={{flex:1,minHeight:44,alignItems:"center",justifyContent:"center"}}>
                  <Ionicons name="trash-outline" size={17} color={theme.error}/>
                </Pressable>
              </View>
            </View>)}
            {images.length<6 && <Pressable accessibilityRole="button" accessibilityLabel="Add product photo" disabled={fieldsLocked||uploading} onPress={()=>void upload()}
              style={{width:images.length?126:"100%",height:images.length?126:154,borderRadius:17,borderWidth:1,borderStyle:"dashed",borderColor:theme.brandPressed,
                alignItems:"center",justifyContent:"center",gap:8,backgroundColor:theme.surfaceTint,opacity:fieldsLocked ? 0.55 : 1}}>
              <Ionicons name="camera-outline" size={26} color={theme.brandPressed}/>
              <Text style={{fontFamily:theme.font.semibold,color:theme.brandPressed}}>{uploading?"Uploading…":"Add photo"}</Text>
            </Pressable>}
          </ScrollView>
          <Text style={{fontFamily:theme.font.body,color:theme.textMuted,fontSize:12,lineHeight:18,marginTop:12}}>The first photo is your cover. Use the arrows to reorder images.</Text>
          <ImageViewer uri={photoPreview} label="Product photo preview" onClose={()=>setPhotoPreview(null)}/>
        </View>
      ) : null}
      <Text style={{fontFamily:theme.font.displayStrong,color:theme.text,fontSize:18,marginBottom:10}}>{tutor?"Details":"Product details"}</Text>
      <View style={{gap:4,marginBottom:17}}>
        <Text style={{fontFamily:theme.font.displayStrong,color:theme.text,fontSize:21}}>{tutor?"Session details":"Listing details"}</Text>
        <Text style={{fontFamily:theme.font.body,color:theme.textMuted,fontSize:13}}>{tutor?"Let students know what to expect.":"Give buyers enough detail to make a choice."}</Text>
      </View>
      <ToolField editable={!fieldsLocked}
        label={tutor ? "Tutorial title" : "Product name"}
        value={name}
        onChangeText={setName}
        maxLength={160}
      />
      <ToolField editable={!fieldsLocked}
        label="Description"
        value={description}
        onChangeText={setDescription}
        multiline
        maxLength={2000}
      />
      <View style={{flexDirection:"row",gap:12}}>
      <View style={{flex:1}}><ToolField editable={!fieldsLocked}
        label="Price (₦)"
        value={price}
        onChangeText={setPrice}
        keyboardType="decimal-pad"
      /></View>
      <View style={{flex:1}}><ToolField editable={!fieldsLocked}
        label={tutor ? "Available places" : "Stock quantity"}
        value={stock}
        onChangeText={setStock}
        keyboardType="number-pad"
      /></View>
      </View>
      {tutor ? (
        <>
          <ToolField editable={!fieldsLocked} label="Course code" value={code} onChangeText={setCode} />
          <ToolField editable={!fieldsLocked}
            label="Location"
            value={location}
            onChangeText={setLocation}
          />
        </>
      ) : (
        <View style={{ gap: 10, marginBottom: 16 }}>
        <Text style={{ fontFamily: theme.font.semibold, color: theme.text }}>Product category (required)</Text>
        {categoriesLoading ? <Text style={{ color: theme.textMuted }}>Loading categories…</Text> : null}
        {categoriesError ? <View style={{flexDirection:'row',alignItems:'center',gap:10}}><Text accessibilityRole="alert" style={{ flex:1,color: theme.error, lineHeight: 22 }}>{categoriesError}</Text><RetryIconButton label="Retry product categories" busy={categoriesLoading} onPress={() => void loadCategories()} /></View> : null}
        {categories.length > 4 && <Pressable accessibilityRole="button" accessibilityLabel="Choose product category"
          accessibilityState={{expanded:expandedCategories}} disabled={fieldsLocked}
          onPress={()=>{setShowAllCategories(!showAllCategories);setCategoryQuery("");}}
          style={{minHeight:50,flexDirection:"row",alignItems:"center",borderWidth:1,borderColor:theme.border,borderRadius:14,paddingHorizontal:13,backgroundColor:theme.surface}}>
          <Text style={{flex:1,fontFamily:theme.font.medium,color:selectedCategory?theme.text:theme.textMuted}}>{selectedCategory?.name??"Choose a category"}</Text>
          <Ionicons name={expandedCategories?"chevron-up":"chevron-down"} size={18} color={theme.brandPressed}/>
        </Pressable>}
        {expandedCategories && <>
        {categories.length > 8 ? <ToolField label="Find a category" value={categoryQuery} onChangeText={setCategoryQuery} placeholder="Books, materials, clothing…" /> : null}
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            gap: 8,
            marginBottom: 16,
          }}
        >
          {matchingCategories.map((c) => (
            <Pressable
              accessibilityRole="radio"
              accessibilityLabel={c.name}
              accessibilityState={{ selected: category === c.id, disabled: fieldsLocked }}
              disabled={fieldsLocked}
              key={c.id}
              onPress={() => {setCategory(c.id);setShowAllCategories(false);setCategoryQuery("");}}
              style={{
                paddingHorizontal: 13, minHeight:44, justifyContent:"center",
                borderRadius: 12, borderWidth:1, borderColor:category===c.id?theme.brandPressed:theme.border,
                backgroundColor: category === c.id ? theme.surfaceTint : theme.surface,
              }}
            >
              <Text style={{ color: theme.text }}>{c.name}</Text>
            </Pressable>
          ))}
        </View>
        {categories.length > 0 && !matchingCategories.length ? <Text style={{ color: theme.textMuted }}>No matching category. Try another word.</Text> : null}
        </>}
        </View>
      )}
      {!tutor&&calculatingRates?<Text accessibilityLiveRegion="polite" style={{color:theme.textMuted,marginBottom:12}}>Calculating rates…</Text>:null}
      {!tutor&&rateError&&!calculatingRates?<View style={{flexDirection:'row',alignItems:'center',gap:10,marginBottom:16}}><Text accessibilityRole="alert" style={{flex:1,fontFamily:theme.font.body,color:theme.textMuted,lineHeight:21}}>{rateError}</Text><RetryIconButton label="Refresh product pricing" disabled={busy} onPress={()=>setRateRetry(n=>n+1)}/></View>:null}
      {!tutor && pricePreview?.ready && <View style={{padding:15,borderRadius:16,backgroundColor:theme.surface,gap:9,marginBottom:16}}>
        <Text style={{fontFamily:theme.font.semibold,color:theme.text}}>Price preview</Text>
        {([["Your price",pricePreview.baseKobo],["Product markup",pricePreview.platformKobo],
          ["Estimated processing",pricePreview.processingEstimateKobo],["Customer estimate",pricePreview.customerEstimateKobo]] as const)
          .map(([label,amount],index)=><View key={label} style={{flexDirection:"row",gap:8,justifyContent:"space-between"}}>
            <Text style={{flex:1,fontFamily:index===3?theme.font.semibold:theme.font.body,color:index===3?theme.text:theme.textMuted}}>{label}</Text>
            <Text style={{fontFamily:theme.font.semibold,color:index===3?theme.brandPressed:theme.text}}>₦{(amount/100).toLocaleString("en-NG",{maximumFractionDigits:2})}</Text>
          </View>)}
        <Text style={{fontFamily:theme.font.body,fontSize:12,lineHeight:18,color:theme.textMuted}}>The listed price includes the markup and estimated processing. Delivery is separate.</Text>
      </View>}
      {createdId.current ? <Text accessibilityRole="alert" style={{color:theme.textMuted,lineHeight:22,marginBottom:12}}>{editing?'Product saved. Finish to close this form.':'Your listing was created. Retry to finish submitting it for review.'}</Text> : null}
      <ToolButton
        label={busy ? "Saving…" : editing?createdId.current?'Done':'Save changes':createdId.current?"Retry submission":tutor?"Submit for review":"Upload product"}
        disabled={pickupBlocked || busy || (editing && uploading) || !draftReady || Boolean(formHint)||editing&&(!editReady||editLoading||editConflict)}
        onPress={() => void save()}
      />
      {!busy && formHint ? <Text style={{ color: theme.textMuted, lineHeight: 22, marginTop: 10 }}>{formHint}</Text> : null}
    </ToolPage>
  );
}
