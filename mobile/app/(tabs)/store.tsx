import { WorkspaceButton } from "@/src/components/creator-access";
import { PopularShops, type FeaturedBrand } from "@/src/components/popular-shops";
import { Pagination } from '@/src/components/pagination';
import { MARKETPLACE_PAGE_SIZE, type PageInfo } from '@/src/lib/pagination';
import {cacheScopeForUser} from '@/src/lib/request-policy';
import {ProductPreview} from '@/src/components/product-preview';
import {MediaImage} from '@/src/components/media-image';
import { useAuth } from "@/src/auth/auth-context";
import { getDeviceCacheRevision } from "@/src/lib/device-cache";
import { OngoingOrdersButton } from "@/src/components/ongoing-orders-button";
import { useMarketplaceCart } from "@/src/lib/marketplace-cart";
import { SyncStatus } from "@/src/components/sync-status";
import { KeyboardScrollView as ScrollView } from '@/src/components/keyboard-viewport';
import { KeyboardModal as Modal } from '@/src/components/keyboard-viewport';
import { refreshScreenRead } from '@/src/lib/screen-read';
import {DiscountCodeField} from "@/src/components/discount-code-field";
import { CampusPlaceChoice } from "@/src/components/campus-place-choice";
import * as Crypto from "expo-crypto";
import { InlineLoading } from "@/src/components/skeleton";
import { useThemeStyles, type Theme } from "@/src/lib/appearance";
import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ResponsiveInput as TextInput } from "@/src/components/responsive-input";
import {
  Alert,
  BackHandler,
  Animated,
  Easing,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Keyboard,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { CatalogueFilter } from "@/src/components/catalogue-filter";
import { VerifiedBadge } from "@/src/components/verified-badge";
import { CreateAction } from "@/src/components/create-action";
import { RetryIconButton } from '@/src/components/retry-icon-button';

import { useReducedMotionPreference } from "@/src/components/visual-system";
import { ApiError, api, peekApiCache } from "@/src/lib/api";
import { checkoutRecipientErrors, checkoutServerFieldErrors, normalizeNigerianPhone, type CheckoutFieldErrors } from '@/src/lib/store-checkout-validation';
import { useToast } from "@/src/components/toast";
import { theme } from "@/src/theme";

type Vendor = {
  vendor_profile_id: string;
  vendor_name: string;
  vendor_description?: string | null;
  vendor_avatar?: string | null;
  vendor_cover?: string | null;
  vendor_verified?: boolean;
  vendor_location?: string | null;
  vendor_username?: string | null;
  vendor_categories?: string[] | null;
};
type Shop = Vendor & {
  id: string;
  product_count: number;
  preview_products: Pick<Product, "id" | "image_url" | "stock_quantity" | "category" | "name">[];
};
export type Product = Vendor & {
  id: string;
  vendor_user_id?: string;
  name: string;
  description: string;
  category: string;
  price_kobo: number;
  pricing_ready?: boolean;
  stock_quantity: number;
  image_url: string | null;
  image_urls?: string[];
  rating?: number;
  review_count?: number;
  pickup_enabled?: boolean;
  rider_pickup_ready?: boolean;
  self_delivery_enabled?: boolean;
  pickup_location?: string;
  pickup_locations?:string[];
  is_demo?: boolean;
};

type Zone = { id: string; name: string; base_fee_kobo: number };
type CheckoutQuote = {
  id: string;
  pricing: {
    listedItemsKobo: number;
    discountKobo: number;
    fareKobo: number;
    cashDueKobo: number;
    payableKobo: number;
    totalKobo: number;
    visibleProcessingKobo?: number;
    serviceChargeKobo?: number;
    deliveryCreditKobo?: number;
    pricingAdjustmentKobo?: number;
    pricingNotice?: string;
  };
  expiresAt: string;
  fare: { routeMetres: number; distanceBasis: string;routeAccessNotice?:string|null } | null;
};
type CatalogIssue = { code: string; message: string };
type CatalogueMode = "DEMO" | "LIVE";
type CatalogResponse = {
  brands?:FeaturedBrand[];
  shops?: Shop[];
  products: Product[];
  includedProducts?: Product[];
  categories?: string[];
  pagination?: PageInfo;
  deliveryZones: Zone[];
  catalogueMode?: CatalogueMode;
  checkoutEnabled?: boolean;
  riderDeliveryEnabled?: boolean;
  riderDeliveryKobo?: number | null;
  riderDeliveryRange?: { fromKobo: number; toKobo: number };
};

// During a staged rollout the previous server returns individual products.
// Show a single entry per shop even on those pages.
function shopsFromProducts(products: Product[]) {
  const grouped = new Map<string, Shop>();
  for (const product of products) {
    const id = product.vendor_profile_id;
    const shop = grouped.get(id) ?? { ...product, id, preview_products: [] as Product[], product_count: 0 };
    if (shop.preview_products.length < 2) shop.preview_products.push(product);
    shop.product_count++;
    grouped.set(id, shop);
  }
  return [...grouped.values()];
}

const firstShelfPath="/v1/student/store?page=1&view=shops";
function availableShops(data:CatalogResponse,offers:Product[]){
  return (data.shops??shopsFromProducts(offers)).map(row=>({
    ...row,preview_products:row.preview_products.filter(p=>Number(p.stock_quantity)>0).slice(0,2)
  })).filter(row=>row.preview_products.length>0);
}

const naira = (kobo: number) =>
  new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: "NGN",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(Number(kobo) / 100);

export default function StoreScreen(){const{user}=useAuth();return <OwnedStoreScreen key={user?cacheScopeForUser(user):'anonymous'}/>;}
export function MarketplaceCheckoutScreen(){const{user}=useAuth();return <OwnedStoreScreen key={user?cacheScopeForUser(user):'anonymous'} checkoutScreen/>;}
function OwnedStoreScreen({checkoutScreen=false}:{checkoutScreen?:boolean}) {
  const { user } = useAuth();
  const { product: focusedProduct, buyNow: immediateProduct } = useLocalSearchParams<{ product?: string; buyNow?: string }>();
  useFocusEffect(
    useCallback(
      () => () => {
        if (focusedProduct) router.setParams({ product: undefined });
      },
      [focusedProduct],
    ),
  );
  const { theme, styles } = useThemeStyles(createStyles);

  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const compactPhone = windowWidth < 400;
  const contentWidth = Math.min(windowWidth, 540);
  const horizontalPadding = compactPhone ? 14 : 20;
  const [preview,setPreview]=useState<Product|null>(null);
  const closePreview=()=>{
    setPreview(null);
    setCheckoutError("");
    if(focusedProduct)router.setParams({product:undefined});
  };
  const searchEditor = useRef<TextInput>(null);
  const directBuy = useRef('');
  const entry = useRef(new Animated.Value(1)).current;
  // A warm return can paint before the first effect runs. Never initialise
  // checkout, cart prices or a deep link from the directory preview.
  const [shelf] = useState(()=>checkoutScreen||focusedProduct?undefined:peekApiCache?.<CatalogResponse>(firstShelfPath));
  const [brands,setBrands]=useState<FeaturedBrand[]|undefined>(shelf?.brands);
  const [shops, setShops] = useState<Shop[]>(()=>shelf?availableShops(shelf,shelf.products??[]):[]);
  const [shop, setShop] = useState<Shop|null>(null);
  const browsing = !shop && !checkoutScreen && !focusedProduct;
  const [products, setProducts] = useState<Product[]>([]);
  const [checkoutProducts, setCheckoutProducts] = useState<Product[]>([]);
  const [catalogueCategories, setCatalogueCategories] = useState<string[]>([]);
  const [pagination, setPagination] = useState<PageInfo | null>(null);
  const [pageSelection, setPageSelection] = useState({ key: '', page: 1 });
  const catalogueList = useRef<FlatList<Product | Shop>>(null);
  const readEpoch = useRef(0);
  const [loadedCataloguePath, setLoadedCataloguePath] = useState(shelf?firstShelfPath:'');
  const [zones, setZones] = useState<Zone[]>([]);
  const [riderDeliveryKobo, setRiderDeliveryKobo] = useState<number | null>(null);
  const [riderRange, setRiderRange] = useState<{ fromKobo: number; toKobo: number } | null>(null);
  const [riderDeliveryEnabled, setRiderDeliveryEnabled] = useState(false);
  const [fulfilmentMode, setFulfilmentMode] = useState<
    "RIDER" | "PICKUP" | "VENDOR_DELIVERY"
  >("RIDER");
  const [deliveryPlace, setDeliveryPlace] = useState<string | null>(null);
  const [recipientName, setRecipientName] = useState("");
  const [recipientPhone, setRecipientPhone] = useState("");
  const [deliveryLocation, setDeliveryLocation] = useState("");
  const [pickupHandoff, setPickupHandoff] = useState<"STORE" | "AGREED">("STORE");
  const [meetingPoint, setMeetingPoint] = useState("");
  const sharedCart = useMarketplaceCart(user?.id ?? "");
  const cart = sharedCart.items, setCart = sharedCart.update, cartReady = sharedCart.ready;
  const [query, setQuery] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const searchPending = query.trim().toLocaleLowerCase("en-NG") !== searchTerm;
  useEffect(() => {
    const timer = setTimeout(() => setSearchTerm(query.trim().toLocaleLowerCase("en-NG")), 220);
    return () => clearTimeout(timer);
  }, [query]);
  const [selectedCategory, setSelectedCategory] = useState("All");
  const filterKey = JSON.stringify([searchTerm, selectedCategory, shop?.id, focusedProduct ?? '']);
  const currentPage = pageSelection.key === filterKey ? pageSelection.page : 1;
  const cataloguePath = '/v1/student/store?page=' + currentPage
    + (browsing ? '&view=shops' : shop ? '&vendor=' + encodeURIComponent(shop.vendor_profile_id) : '')
    + (searchTerm ? '&q=' + encodeURIComponent(searchTerm) : '')
    + (selectedCategory !== 'All' ? '&category=' + encodeURIComponent(selectedCategory) : '');
  const includedIds = [...new Set([...Object.keys(cart), focusedProduct, immediateProduct].filter((value): value is string => Boolean(value)))].sort().join(',');
  const catalogueReadPath = cataloguePath + (includedIds ? '&includeIds=' + encodeURIComponent(includedIds) : '');
  const pageLoading = loadedCataloguePath !== cataloguePath;
  const changePage = (next: number) => {
    setPageSelection({ key: filterKey, page: next });
    catalogueList.current?.scrollToOffset({ offset: 0, animated: false });
  };

  const [selectedZoneId, setSelectedZoneId] = useState("");
  const [deliveryNote, setDeliveryNote] = useState("");
  const [immediateQuantity, setImmediateQuantity] = useState(1);
  const [cartOpen, setCartOpen] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);
  const [noteFocused, setNoteFocused] = useState(false);
  const [loading, setLoading] = useState(!shelf);
  const [busy, setBusy] = useState(false);
  const checkoutLock=useRef(false);
  const [catalogueMode, setCatalogueMode] = useState<CatalogueMode>(shelf?.catalogueMode??"LIVE");
  const [checkoutEnabled, setCheckoutEnabled] = useState(false);
  const [catalogIssue, setCatalogIssue] = useState<CatalogIssue | null>(null);
  const [discountCode,setDiscountCode]=useState("");
  const [checkoutError, setCheckoutError] = useState("");
  const [checkoutFields, setCheckoutFields] = useState<CheckoutFieldErrors>({});
  const checkoutScroll = useRef<ScrollView>(null);
  const checkoutFieldPositions = useRef<Record<string, number>>({});
  const [reviewedQuote, setReviewedQuote] = useState<{
    payload: string;
    quote: CheckoutQuote;
  } | null>(null);
  const quoteRequest = useRef({ payload: "", id: "" });
  const toast = useToast();
  const [notice, setNotice] = useState("");
  const [singlePickup,setSinglePickup]=useState("");
  const previousSearch = useRef({query: "", category: "All", page: {key: "", page: 1}});
  const closeShop = useCallback(() => {
    const old = previousSearch.current;
    setShop(null);
    setQuery(old.query);
    setSearchTerm(old.query.trim().toLocaleLowerCase("en-NG"));
    setSelectedCategory(old.category);
    setPageSelection(old.page);
    return true;
  }, []);
  useFocusEffect(useCallback(() => {
    if (!shop || Platform.OS !== "android") return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", closeShop);
    return () => subscription.remove();
  }, [shop, closeShop]));
  function visitShop(next: Shop) {
    Keyboard.dismiss();
    previousSearch.current = { query, category: selectedCategory, page: pageSelection };
    setQuery("");
    setSearchTerm("");
    setSelectedCategory("All");
    setShop(next);
  }
  const reducedMotion = useReducedMotionPreference();

  useEffect(() => {
    if (reducedMotion) {
      entry.stopAnimation();
      entry.setValue(1);
      return;
    }
    entry.setValue(.88);
    const animation = Animated.timing(entry, {
      duration: 150,
      easing: Easing.out(Easing.cubic),
      toValue: 1,
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [entry, reducedMotion]);

  const load = useCallback(async () => {
    const turn = ++readEpoch.current;
    setCatalogIssue(null);
    try {
      await refreshScreenRead<CatalogResponse>(catalogueReadPath, data => {
      if (turn !== readEpoch.current) return;
      const mode = data.catalogueMode ?? "LIVE";
      const eligible = (p:Product) => p && typeof p.id === "string" && !!p.vendor_profile_id && Number(p.stock_quantity) > 0;
      const offers = (data.products ?? []).filter(eligible);
      setProducts(offers.filter(p => !shop || p.vendor_profile_id === shop.vendor_profile_id));
      if(browsing && currentPage===1 && !searchTerm && selectedCategory==="All")setBrands(data.brands);
      setShops(availableShops(data,offers));
      setCheckoutProducts([...new Map([...offers, ...(data.includedProducts ?? []).filter(eligible)].map(product => [product.id, product])).values()]);
      setCatalogueCategories(data.categories ?? []);
      setPagination(data.pagination ?? null);
      setLoadedCataloguePath(cataloguePath);
      if (data.pagination && currentPage > data.pagination.totalPages) setPageSelection({ key: filterKey, page: data.pagination.totalPages });
      setZones(
        (Array.isArray(data?.deliveryZones) ? data.deliveryZones : []).filter(
          (zone) => Boolean(zone && typeof zone.id === "string"),
        ),
      );
      setRiderDeliveryEnabled(data.riderDeliveryEnabled === true);
      setRiderDeliveryKobo(data.riderDeliveryKobo ?? null);
      setRiderRange(data.riderDeliveryRange ?? null);
      setCatalogueMode(mode);
      setCheckoutEnabled(data.checkoutEnabled ?? mode === "LIVE");
      setLoading(false);
      },()=>{
        // A fresh access denial invalidates any previously hydrated data.
        if(turn!==readEpoch.current)return;
        setBrands([]);setShops([]);setProducts([]);setCheckoutProducts([]);
        setCatalogueCategories([]);setCheckoutEnabled(false);setLoadedCataloguePath('');
      });
    } catch (caught) {
      if (turn !== readEpoch.current) return;
      setCatalogIssue(
        caught instanceof ApiError
          ? { code: caught.code, message: caught.message }
          : {
              code: "NETWORK_UNAVAILABLE",
              message: "The campus store could not be loaded.",
            },
      );
    } finally {
      if (turn === readEpoch.current) setLoading(false);
    }
  }, [catalogueReadPath, cataloguePath, currentPage, filterKey, shop, browsing, searchTerm, selectedCategory]);

  useFocusEffect(
    useCallback(() => {
      void load();
      return () => { readEpoch.current++; };
    }, [load]),
  );

  const columns=browsing ? 1 : 2;
  const productWidth=(contentWidth-horizontalPadding*2-(columns-1)*12)/columns;
  useEffect(()=>{
    if (focusedProduct) setPreview(checkoutProducts.find(product=>product.id===focusedProduct)??null);
    else setPreview(current=>current ? checkoutProducts.find(item=>item.id===current.id)??null : null);
  },[focusedProduct,checkoutProducts]);

  const categories = useMemo(
    () => [
      "All",
      ...Array.from(
        new Set([...catalogueCategories, ...products.map((product) => product.category)].filter(Boolean)),
      ),
    ],
    [products, catalogueCategories],
  );

  const filtered = useMemo(() => {
    const term = searchTerm;
    return (focusedProduct ? checkoutProducts : products).filter((item) => {
      const matchesCategory =
        Boolean(focusedProduct) ||
        selectedCategory === "All" ||
        item.category === selectedCategory;
      const matchesQuery =
        Boolean(focusedProduct) ||
        `${item.name} ${item.description} ${item.category} ${item.vendor_name}`
          .toLowerCase()
          .includes(term);
      return (
        (!focusedProduct || item.id === focusedProduct) &&
        matchesCategory &&
        matchesQuery
      );
    });
  }, [products, checkoutProducts, searchTerm, selectedCategory, focusedProduct]);

  const cartItems = useMemo(
    () =>
      checkoutProducts
        .filter((product) => Boolean(cart[product.id]) && (!checkoutScreen || !immediateProduct || product.id === immediateProduct && immediateQuantity > 0))
        .map((product) => ({ product, quantity: checkoutScreen && immediateProduct ? immediateQuantity : cart[product.id] ?? 0 })),
    [cart, checkoutProducts, checkoutScreen, immediateProduct, immediateQuantity],
  );
  const cartCount = cartItems.reduce((sum, item) => sum + item.quantity, 0);
  const subtotal = cartItems.reduce(
    (sum, item) => sum + Number(item.product.price_kobo) * item.quantity,
    0,
  );
  const selectedZone = zones.find((zone) => zone.id === selectedZoneId);
  const vendorProduct = cartItems[0]?.product;
  const multiVendor=new Set(cartItems.map(item=>item.product.vendor_profile_id)).size>1;
  const unresolvedCart = Object.keys(cart).some(id => !checkoutProducts.some(item => item.id === id));
  const cartTooLarge = cartItems.length > 30;
  const cartConflict = multiVendor || cartTooLarge || (!immediateProduct && unresolvedCart);
  const showShopCart = !!shop && cartReady && cartCount > 0 && vendorProduct?.vendor_profile_id === shop.vendor_profile_id;
  const riderReady = riderDeliveryEnabled && cartItems.length > 0;
  const fulfilmentModes = (
    ["RIDER", "PICKUP"] as const
  ).filter((mode) =>
    mode === "RIDER"
      ? riderReady
      : mode === "PICKUP"
        ? vendorProduct?.pickup_enabled
        : vendorProduct?.self_delivery_enabled,
  );
  const effectiveMode = fulfilmentModes.includes(fulfilmentMode as "RIDER"|"PICKUP")
    ? fulfilmentMode
    : fulfilmentModes[0];
  const agreedPickup = effectiveMode === "PICKUP" && pickupHandoff === "AGREED";
  const orderNote = [
    agreedPickup ? `Agreed pickup meeting point: ${meetingPoint.trim()}` : "",
    deliveryNote.trim(),
  ].filter(Boolean).join("\n");
  const cartAvailable = cartItems.every(item => item.quantity > 0 && item.quantity <= Number(item.product.stock_quantity));
  const checkoutReady =
    !cartConflict && cartAvailable && !!effectiveMode && (effectiveMode !== "RIDER" || deliveryLocation.trim().length >= 5) &&
    (!agreedPickup || meetingPoint.trim().length >= 5) && orderNote.length <= 500;
  const checkoutBlockedLabel = cartConflict ? "Review your cart before checkout" : !cartAvailable ? "Update the unavailable items in your cart" : !effectiveMode ? "This seller has no delivery or pickup option yet" : orderNote.length > 500
    ? "Shorten your handoff note to continue"
    : agreedPickup && meetingPoint.trim().length < 5
      ? "Enter the agreed pickup point"
      : effectiveMode === 'RIDER' ? "Enter your delivery address" : "Check your order details";
  const orderPayload = JSON.stringify({
    pickupPointName:effectiveMode==='PICKUP'?(singlePickup||vendorProduct?.pickup_location):null,
    vendorProfileId: cartItems[0]?.product.vendor_profile_id,
    ...(discountCode?{discountCode}:{}),
    fulfilmentMode: effectiveMode,
    recipientName: recipientName.trim(),
    recipientPhoneE164: normalizeNigerianPhone(recipientPhone),
    deliveryLocation: effectiveMode === "PICKUP" ? null : deliveryLocation,
    deliveryPaymentMethod: "IN_APP",
    deliveryZoneId: effectiveMode === "RIDER" ? selectedZone?.id : null,
    deliveryPlaceId: effectiveMode === "PICKUP" ? null : deliveryPlace,
    deliveryNote: orderNote || null,
    items: cartItems.map(({ product, quantity }) => ({
      productId: product.id,
      quantity,
      expectedUnitPriceKobo: Number(product.price_kobo),
    })),
  });
  const validQuote = reviewedQuote?.payload === orderPayload && Date.parse(reviewedQuote.quote.expiresAt) > Date.now() ? reviewedQuote.quote : null;
  // Quotes take precedence over the catalogue estimate, including old saved
  // quotes. During a staged rollout old servers may not advertise a flat fee.
  const deliveryFee = effectiveMode === "RIDER" ? validQuote?.pricing.fareKobo ?? riderDeliveryKobo : 0;
  const deliveryCredit = Number(validQuote?.pricing.deliveryCreditKobo ?? 0);
  const discountedFare = deliveryFee == null ? null : Math.max(0,deliveryFee-deliveryCredit);
  const savings = Math.max(0,Number(validQuote?.pricing.discountKobo ?? 0)-deliveryCredit);
  const total = validQuote?.pricing.totalKobo ?? (deliveryFee == null ? null : subtotal + deliveryFee);
  const featureDisabled = catalogIssue?.code === "FEATURE_DISABLED";

  function retryLoad() {
    setLoading(true);
    void load();
  }

  function clearFilters() {
    setQuery("");
    setSelectedCategory("All");
  }

  function closeCart() {
    if (!busy) setCartOpen(false);
  }

  function openCart() {
    Keyboard.dismiss();
    setCheckoutError("");
    setCartOpen(true);
  }

  function confirmShopChange(product: Product, proceed: () => void) {
    if (!unresolvedCart && !multiVendor && (!vendorProduct || vendorProduct.vendor_profile_id === product.vendor_profile_id)) return false;
    Alert.alert("Start a new cart?", "Each order is from one shop. Replace the current cart with items from " + product.vendor_name + "?", [
      {text: "Keep cart", style: "cancel"},
      {text: "Start new cart", onPress: proceed},
    ]);
    return true;
  }
  function add(product: Product, replace=false) {
    if (!cartReady || busy) return;
    const activeVendor = cartItems[0]?.product.vendor_profile_id;
    const stock = Number(product.stock_quantity);
    if (stock <= 0) return;
    if (!replace && confirmShopChange(product, () => add(product, true))) return;
    if (!replace && !cart[product.id] && Object.keys(cart).length >= 30) {
      toast("Each order can contain up to 30 different products.", "error");
      return;
    }
    if (!activeVendor || replace) {
      setPickupHandoff("STORE");
      setMeetingPoint("");
    }
    setCart((current) => replace ? { [product.id]: 1 } : ({
      ...current,
      [product.id]: Math.min((current[product.id] ?? 0) + 1, stock, 99),
    }));
    toast(`${product.name} added to cart.`, "success");
  }

  function changeQuantity(product: Product, delta: number) {
    if (busy || !cartReady) return;
    if (checkoutScreen && immediateProduct === product.id) {
      const next = Math.min(Number(product.stock_quantity), 99, Math.max(0, immediateQuantity + delta));
      setImmediateQuantity(next);
      if (next > 0) setCart(current => ({ ...current, [product.id]: Math.max(current[product.id] ?? 0, next) }));
      return;
    }
    setCart((current) => {
      const nextQuantity = Math.min(
        Number(product.stock_quantity), 99,
        Math.max(0, (current[product.id] ?? 0) + delta),
      );
      const next = { ...current };
      if (nextQuantity === 0) delete next[product.id];
      else next[product.id] = nextQuantity;
      return next;
    });
  }

  async function proceedToCheckout() {
    if (checkoutLock.current || !cartReady || !cartItems.length || cartConflict) return;
    checkoutLock.current = true; setBusy(true); setCheckoutError("");
    try { await sharedCart.flush(); Keyboard.dismiss(); setCartOpen(false); router.push('/marketplace-checkout'); }
    catch (error) { setCheckoutError(error instanceof Error ? error.message : 'Your cart could not be saved. Try again.'); }
    finally { checkoutLock.current = false; setBusy(false); }
  }

  async function buyNow(product: Product, replace=false) {
    if (checkoutLock.current || !cartReady || Number(product.stock_quantity) <= 0) return;
    if (!replace && confirmShopChange(product, () => void buyNow(product, true))) return;
    if (!replace && !cart[product.id] && Object.keys(cart).length >= 30) {
      setCheckoutError("Check out your current cart first. Each order can contain up to 30 different products.");
      return;
    }

    checkoutLock.current = true; setBusy(true); setCheckoutError("");
    try {
      // Buy the selected product immediately; other same-seller items remain in the cart.
      setCart(current => replace ? { [product.id]: 1 } : ({ ...current, [product.id]: current[product.id] ?? 1 }));
      await sharedCart.flush(); setPreview(null);
      router.push({pathname:'/marketplace-checkout',params:{buyNow:product.id}});
    } catch (error) { setCheckoutError(error instanceof Error ? error.message : 'Your cart could not be saved. Try again.'); }
    finally { checkoutLock.current = false; setBusy(false); }
  }

  async function checkout() {
    if (checkoutLock.current || !cartReady || !checkoutEnabled || !cartItems.length || !checkoutReady) return;
    const errors = checkoutRecipientErrors(JSON.parse(orderPayload));
    setCheckoutFields(errors);
    if (Object.keys(errors).length) {
      setCheckoutError(Object.values(errors).join(' '));
      revealCheckoutField(errors);
      return;
    }
    const revision = getDeviceCacheRevision();
    checkoutLock.current=true;
    setBusy(true);
    setCheckoutError("");
    setNotice("");
    try {
      await sharedCart.flush();
      if (revision !== getDeviceCacheRevision()) return;
      if (!validQuote || Date.parse(validQuote.expiresAt) <= Date.now()) {
        if (quoteRequest.current.payload !== orderPayload || reviewedQuote && Date.parse(reviewedQuote.quote.expiresAt) <= Date.now())
          quoteRequest.current = {
            payload: orderPayload,
            id: Crypto.randomUUID(),
          };
        const result = await api<{ quote: CheckoutQuote }>(
          "/v1/student/order-quotes",
          {
            method: "POST",
            timeoutMs:8000,
            body: JSON.stringify({
              ...JSON.parse(orderPayload),
              requestId: quoteRequest.current.id,
            }),
          },
        );
        if (revision !== getDeviceCacheRevision()) return;
        if (!result.quote?.id || !Number.isSafeInteger(result.quote.pricing?.totalKobo) || !Number.isFinite(Date.parse(result.quote.expiresAt))) throw new Error('Your checkout total could not be read. Try again.');
        setReviewedQuote({ payload: orderPayload, quote: result.quote });
        return;
      }
      const order = await api<{ id: string; totalKobo: number }>(
        "/v1/student/orders",
        {
          method: "POST",
          timeoutMs:8000,
          body: JSON.stringify({
            ...JSON.parse(orderPayload),
            quoteId: validQuote.id,
          }),
        },
      );
      if (revision !== getDeviceCacheRevision()) return;
      setReviewedQuote(null);
      quoteRequest.current = { payload: "", id: "" };
      setCartOpen(false);
      setDeliveryNote("");
      setPickupHandoff("STORE");
      setMeetingPoint("");
      setSelectedZoneId("");
      setNotice(
        `Order #${order.id.slice(0, 8)} was created. You can always resume it from Purchases.`,
      );
      router.replace({
        pathname: "/payment-review",
        params: { id: order.id, type: "STORE_ORDER", autoPay: '1' },
      });
    } catch (caught) {
      if (caught instanceof ApiError) {
        const errors = checkoutServerFieldErrors(caught.details);
        setCheckoutFields(errors);
        if (Object.keys(errors).length) revealCheckoutField(errors);
      }
      if (caught instanceof ApiError && caught.code === "CONFLICT") {
        setReviewedQuote(null);
        quoteRequest.current = { payload: "", id: "" };
      }
      setCheckoutError(
        caught instanceof Error
          ? caught.message
          : "The order could not be created.",
      );
    } finally {
      checkoutLock.current=false;
      setBusy(false);
    }
  }

  function revealCheckoutField(errors: CheckoutFieldErrors) {
    Keyboard.dismiss();
    const field = Object.keys(errors).find(key => key in checkoutFieldPositions.current);
    checkoutScroll.current?.scrollTo({ y: field ? Math.max(0, checkoutFieldPositions.current[field]! - 30) : 0, animated: !reducedMotion });
  }
  function clearCheckoutField(field: string) {
    setCheckoutFields(current => ({ ...current, [field]: '' }));
    setCheckoutError('');
  }

  async function contactVendor(){
    if(!vendorProduct||busy)return;
    const revision=getDeviceCacheRevision();setBusy(true);setCheckoutError('');
    try{
      const userId=vendorProduct.vendor_user_id??(await api<{service:{user_id:string}}>('/v1/people/services/'+encodeURIComponent(vendorProduct.vendor_profile_id))).service.user_id;
      if(revision!==getDeviceCacheRevision())return;
      const result=await api<{thread:{id:string}}>('/v1/messages/threads',{method:'POST',body:JSON.stringify({userId})});
      if(revision!==getDeviceCacheRevision())return;
      if(!result.thread?.id)throw new Error('The vendor conversation could not open.');
      router.push({pathname:'/conversation',params:{id:result.thread.id}});
    }catch(error){if(revision===getDeviceCacheRevision())setCheckoutError(error instanceof Error?error.message:'The vendor conversation could not open.');}
    finally{if(revision===getDeviceCacheRevision())setBusy(false);}
  }

  useEffect(() => {
    if (checkoutScreen || !immediateProduct || !cartReady || loading || busy || directBuy.current === immediateProduct) return;
    const product = checkoutProducts.find(item => item.id === immediateProduct);
    if (!product) return;
    directBuy.current = immediateProduct;
    router.setParams({buyNow:undefined});
    void buyNow(product);
  }, [checkoutScreen, immediateProduct, cartReady, loading, busy, checkoutProducts]);

  if (checkoutScreen) return <SafeAreaView edges={['top','bottom']} style={{flex:1,backgroundColor:theme.canvas}}>
    <View style={{flexDirection:'row',alignItems:'center',paddingHorizontal:12,paddingVertical:5,gap:8}}>
      <Pressable accessibilityRole="button" accessibilityLabel="Back to marketplace" disabled={busy} onPress={()=>router.back()} style={{width:44,height:44,alignItems:'center',justifyContent:'center'}}><Ionicons name="arrow-back" size={24} color={theme.text}/></Pressable>
      <Text style={[styles.modalTitle,{flex:1}]}>Checkout</Text>
      <Ionicons name="shield-checkmark-outline" color={theme.brandPressed} size={21} style={{marginRight:8}}/>
    </View>
    <ScrollView ref={checkoutScroll} style={{flex:1,minHeight:0}} contentContainerStyle={{padding:16,paddingBottom:24,width:'100%',maxWidth:580,alignSelf:'center'}} keyboardShouldPersistTaps="handled">
      {loading || !cartReady ? <><Text style={styles.modalSubtitle}>Restoring your cart…</Text>{sharedCart.error ? <StateMessage title="Your cart needs recovery" body={sharedCart.error} actionLabel="Try again" onAction={sharedCart.retry} icon="alert-circle-outline"/> : null}</> : null}
      {catalogIssue ? <StateMessage title="Store could not refresh" body={catalogIssue.message} actionLabel="Try again" onAction={retryLoad} icon="cloud-offline-outline"/> : null}
      {cartConflict && !loading ? <StateMessage title="Review your cart" body="Some items are unavailable or from another shop. Review your cart to continue." actionLabel="Back to cart" onAction={()=>router.back()} icon="cart-outline"/> : null}
      {cartReady && !loading && !cartConflict && !cartItems.length ? <StateMessage title="Your cart is empty" body="Choose a product before starting checkout." actionLabel="Continue shopping" onAction={()=>router.back()} icon="cart-outline"/> : null}
      {vendorProduct && !cartConflict && <View style={styles.checkoutBrand}>
        {vendorProduct.vendor_avatar ? <MediaImage uri={vendorProduct.vendor_avatar} style={{width:36,height:36,borderRadius:18}}/>
          : <Ionicons name="storefront-outline" size={21} color={theme.brandPressed}/>}
        <Text numberOfLines={1} style={[styles.shopName,{fontSize:17}]}>{vendorProduct.vendor_name}</Text>
        {vendorProduct.vendor_verified && <VerifiedBadge label="Verified vendor" size={15}/>}
        <Text style={[styles.totalLabel,{marginLeft:"auto"}]}>{cartCount} {cartCount===1?"item":"items"}</Text>
      </View>}
              {cartItems.map(({ product, quantity }) => (
                <View key={product.id} style={styles.cartItem}>
                  {product.image_url ? (
                    <Image
                      accessible={false}
                      resizeMode="cover"
                      source={{ uri: product.image_url }}
                      style={styles.cartItemImage}
                    />
                  ) : (
                    <View style={styles.cartItemFallback}>
                      <Ionicons
                        name={productIcon(product)}
                        size={20}
                        color={theme.brandPressed}
                      />
                    </View>
                  )}
                  <View style={styles.cartItemCopy}>
                    <Text numberOfLines={2} style={styles.cartItemName}>
                      {product.name}
                    </Text>
                    <Text style={styles.cartItemMeta}>
                      {naira(product.price_kobo)} each
                    </Text>
                  </View>
                  <QuantityStepper
                    compact
                    disabled={busy}
                    onChange={(delta) => changeQuantity(product, delta)}
                    product={product}
                    quantity={quantity}
                  />
                </View>
              ))}
      {sharedCart.error ? <Text accessibilityRole="alert" style={styles.checkoutErrorText}>{sharedCart.error}</Text> : null}
      {cartItems.length && !loading && !checkoutEnabled ? <StateMessage title="Checkout is unavailable" body="Your items are kept. The store is not accepting payment yet. Refresh to check availability." actionLabel="Check again" onAction={retryLoad} icon="information-circle-outline"/> : null}
      {cartItems.length && !cartConflict && checkoutEnabled ? <>
                  {checkoutError ? (
                    <View
                      accessibilityRole="alert"
                      style={styles.checkoutError}
                    >
                      <Ionicons
                        name="alert-circle-outline"
                        size={20}
                        color={theme.error}
                      />
                      <Text style={styles.checkoutErrorText}>
                        {checkoutError}
                      </Text>
                    </View>
                  ) : null}

                  <Text style={styles.checkoutHeading}>Delivery method</Text>
                  <View accessibilityRole="radiogroup" style={{flexDirection:"row",gap:10}}>
                    {fulfilmentModes.map(mode => {
                      const selected = effectiveMode === mode;
                      return <Pressable key={mode} accessibilityRole="radio" accessibilityState={{selected, disabled:busy}}
                        disabled={busy} onPress={()=>{setFulfilmentMode(mode);setCheckoutError("");}}
                        style={({pressed})=>[styles.method,selected && styles.zoneSelected,pressed&&styles.pressed]}>
                        <View style={{flexDirection:"row",justifyContent:"space-between",alignItems:"center"}}>
                          <Ionicons name={mode==="RIDER"?"bicycle-outline":"storefront-outline"} size={22} color={selected?theme.brandPressed:theme.textMuted}/>
                          <Ionicons name={selected?"radio-button-on":"radio-button-off"} size={18} color={selected?theme.brandPressed:theme.textMuted}/>
                        </View>
                        <Text style={styles.zoneName}>{mode==="RIDER"?"Rider delivery":"Store pickup"}</Text>
                        <Text style={styles.totalLabel}>{mode==="RIDER"
                          ? riderRange ? naira(riderRange.fromKobo) + " to " + naira(riderRange.toKobo) : riderDeliveryKobo == null ? "Review for price" : naira(riderDeliveryKobo) + " flat rate"
                          : "Free"}</Text>
                      </Pressable>;
                    })}
                  </View>
                  {!multiVendor&&effectiveMode==='PICKUP'&&(vendorProduct?.pickup_locations?.length??0)>1?<View style={{gap:8,marginVertical:14}}><Text style={styles.sectionLabel}>Vendor pickup point</Text>{vendorProduct!.pickup_locations!.map(point=><Pressable key={point} accessibilityRole="radio" accessibilityState={{selected:(singlePickup||vendorProduct?.pickup_location)===point}} onPress={()=>setSinglePickup(point)} style={[styles.zone,(singlePickup||vendorProduct?.pickup_location)===point&&styles.zoneSelected]}><Text style={styles.zoneName}>{point}</Text></Pressable>)}</View>:null}
                  {!fulfilmentModes.length && vendorProduct ? <Pressable accessibilityRole="button" accessibilityLabel="Contact vendor about pickup" disabled={busy} onPress={()=>void contactVendor()} style={styles.vendorContact}><Ionicons name="chatbubble-outline" size={16} color={theme.brandPressed}/><Text style={styles.vendorContactText}>Contact vendor</Text><Ionicons name="chevron-forward" size={14} color={theme.brandPressed}/></Pressable>:null}
                  {(effectiveMode === "PICKUP" || effectiveMode === "RIDER") && vendorProduct ? (
                    <View style={styles.pickupDetails}>
                      <View style={styles.pickupHeading}>
                        <Ionicons name="storefront-outline" size={19} color={theme.brandPressed} />
                        <Text style={styles.zoneName}>Pickup from {vendorProduct.vendor_name}</Text>
                      </View>
                      <Text selectable style={styles.pickupAddress}>
                        {(effectiveMode === "PICKUP" && singlePickup) || vendorProduct.pickup_location?.trim() || "Ask the vendor to confirm the pickup address."}
                      </Text>
                      <Pressable disabled={busy} accessibilityRole="button" onPress={()=>void contactVendor()} style={styles.vendorContact}>
                        <Ionicons name="chatbubble-outline" size={16} color={theme.brandPressed} />
                        <Text style={styles.vendorContactText}>Contact vendor</Text>
                        <Ionicons name="chevron-forward" size={14} color={theme.brandPressed} />
                      </Pressable>
                    </View>
                  ) : null}
                  {effectiveMode === "PICKUP" ? (
                    <>
                      <Text style={styles.sectionLabel}>Where will you collect?</Text>
                      <View accessibilityRole="radiogroup" style={styles.zoneList}>
                        {(["STORE", "AGREED"] as const).map(point=>(
                          <Pressable key={point} accessibilityRole="radio" accessibilityState={{selected:pickupHandoff===point,disabled:busy}} disabled={busy} onPress={()=>setPickupHandoff(point)} style={[styles.zone,pickupHandoff===point&&styles.zoneSelected]}>
                            <View style={styles.zoneCopy}><Text style={styles.zoneName}>{point==="STORE"?"At the vendor’s store":"At an agreed meeting point"}</Text><Text style={styles.zoneFee}>{point==="STORE"?"Use the pickup address above":"Confirm the place with the vendor first"}</Text></View>
                            <Ionicons name={pickupHandoff===point?"radio-button-on":"radio-button-off"} size={22} color={pickupHandoff===point?theme.brandPressed:theme.textSubtle}/>
                          </Pressable>
                        ))}
                      </View>
                      {agreedPickup ? <><Text style={styles.sectionLabel}>Agreed meeting point</Text><TextInput accessibilityLabel="Meeting point agreed with the vendor" editable={!busy} value={meetingPoint} onChangeText={setMeetingPoint} maxLength={160} placeholder="Building, entrance or clear landmark" placeholderTextColor={theme.textSubtle} style={styles.noteInput}/><Text style={styles.pickupHelp}>This point is saved in your pickup instructions. Select it only after the vendor confirms.</Text></> : null}
                    </>
                  ) : null}
                  <Text style={styles.sectionLabel}>Recipient name</Text>
                  <TextInput
                    accessibilityLabel="Recipient name"
                    value={recipientName}
                    onChangeText={value => { setRecipientName(value); clearCheckoutField('recipientName'); }}
                    onLayout={event => { checkoutFieldPositions.current.recipientName = event.nativeEvent.layout.y; }}
                    maxLength={120}
                    style={[styles.noteInput, checkoutFields.recipientName && styles.inputError]}
                  />
                  {checkoutFields.recipientName ? <Text accessibilityRole="alert" style={styles.checkoutErrorText}>{checkoutFields.recipientName}</Text> : null}
                  <Text style={styles.sectionLabel}>
                    Recipient phone
                  </Text>
                  <TextInput
                    accessibilityLabel="Recipient phone"
                    value={recipientPhone}
                    onChangeText={value => { setRecipientPhone(value); clearCheckoutField('recipientPhoneE164'); }}
                    onLayout={event => { checkoutFieldPositions.current.recipientPhoneE164 = event.nativeEvent.layout.y; }}
                    keyboardType="phone-pad"
                    maxLength={24}
                    placeholder="08012345678 or +2348012345678"
                    placeholderTextColor={theme.textSubtle}
                    style={[styles.noteInput, checkoutFields.recipientPhoneE164 && styles.inputError]}
                  />
                  {checkoutFields.recipientPhoneE164 ? <Text accessibilityRole="alert" style={styles.checkoutErrorText}>{checkoutFields.recipientPhoneE164}</Text> : null}
                  {effectiveMode !== "PICKUP" ? (
                    <>
                      <Text style={styles.sectionLabel}>Delivery address</Text>
                      <TextInput
                        accessibilityLabel="Delivery address"
                        value={deliveryLocation}
                        onChangeText={value => { setDeliveryLocation(value); setDeliveryPlace(null); setSelectedZoneId(''); clearCheckoutField('deliveryLocation'); }}
                        onLayout={event => { checkoutFieldPositions.current.deliveryLocation = event.nativeEvent.layout.y; }}
                        editable={!busy}
                        placeholder="Hostel or house, street and room number"
                        placeholderTextColor={theme.textSubtle}
                        multiline
                        maxLength={500}
                        style={[styles.noteInput, checkoutFields.deliveryLocation && styles.inputError]}
                      />
                      {checkoutFields.deliveryLocation ? <Text accessibilityRole="alert" style={styles.checkoutErrorText}>{checkoutFields.deliveryLocation}</Text> : null}
                      <CampusPlaceChoice
                        label="Nearby campus landmark (optional)"
                        disabled={busy}
                        value={deliveryPlace}
                        onChange={setDeliveryPlace}
                        onSelect={place=>{if (!deliveryLocation.trim()) setDeliveryLocation(place.name);clearCheckoutField('deliveryLocation');setSelectedZoneId(place.delivery_zone_id??'');setCheckoutError('');}}
                      />
                    </>
                  ) : null}
                  <Text style={styles.sectionLabel}>
                    {effectiveMode === "PICKUP" ? "Pickup note" : "Delivery note"}{" "}
                    <Text style={styles.optional}>(optional)</Text>
                  </Text>
                  <TextInput
                    accessibilityLabel={effectiveMode === "PICKUP" ? "Pickup note, optional" : "Delivery note, optional"}
                    editable={!busy}
                    maxLength={agreedPickup ? 300 : 500}
                    multiline
                    onBlur={() => setNoteFocused(false)}
                    onChangeText={setDeliveryNote}
                    onFocus={() => setNoteFocused(true)}
                    placeholder={effectiveMode === "PICKUP" ? "When you will arrive or a handoff instruction" : "Hostel, landmark, or handoff instruction"}
                    placeholderTextColor={theme.textSubtle}
                    style={[
                      styles.noteInput,
                      noteFocused && styles.inputFocused,
                    ]}
                    value={deliveryNote}
                  />
                  {orderNote.length > 500 ? <Text accessibilityRole="alert" style={styles.checkoutErrorText}>Keep the meeting point and note within 500 characters.</Text> : null}

                  <View style={{marginTop:12}}><DiscountCodeField scope="STORE" disabled={busy} onApply={setDiscountCode}/></View>
                  <View style={styles.totals}>
                    <View style={styles.totalRow}>
                      <Text style={styles.totalLabel}>Items</Text>
                      <Text style={styles.totalValue}>{naira(validQuote?.pricing.listedItemsKobo ?? subtotal)}</Text>
                    </View>
                    <View style={styles.totalRow}>
                      <Text style={styles.totalLabel}>Delivery</Text>
                      <Text style={styles.totalValue}>
                        {discountedFare == null ? "Review for price" : discountedFare === 0 ? "Free" : naira(discountedFare)}
                      </Text>
                    </View>
                    {deliveryCredit > 0 && <Text style={styles.totalLabel}>Delivery code saved {naira(deliveryCredit)}</Text>}
                    {Number(validQuote?.pricing.serviceChargeKobo) > 0 && (
                      <View style={styles.totalRow}>
                        <Text style={styles.totalLabel}>Service charge (included)</Text>
                        <Text style={styles.totalValue}>{naira(validQuote!.pricing.serviceChargeKobo!)}</Text>
                      </View>
                    )}
                    {savings > 0 ? (
                      <View style={styles.totalRow}>
                        <Text style={styles.totalLabel}>Checkout savings</Text>
                        <Text style={styles.totalValue}>
                          −{naira(savings)}
                        </Text>
                      </View>
                    ) : null}
                    {Number(validQuote?.pricing.visibleProcessingKobo) > 0 ? (
                      <View style={styles.totalRow}>
                        <Text style={styles.totalLabel}>Gateway fee (included)</Text>
                        <Text style={styles.totalValue}>{naira(validQuote!.pricing.visibleProcessingKobo!)}</Text>
                      </View>
                    ) : null}
                    {validQuote?.fare?.distanceBasis === 'OSM_BICYCLE_NETWORK' ? (
                      <Text style={styles.totalLabel}>
                        Mapped rider route ·{" "}
                        {(validQuote.fare.routeMetres / 1000).toFixed(2)} km
                      </Text>
                    ) : null}
                    {validQuote?.fare?.routeAccessNotice?<Text style={styles.totalLabel}>{validQuote.fare.routeAccessNotice}</Text>:null}
                    <View style={[styles.totalRow, styles.grandTotal]}>
                      <Text style={styles.grandLabel}>Total</Text>
                      <Text style={styles.grandValue}>
                        {total == null ? "Review for total" : naira(total)}
                      </Text>
                    </View>
                  </View>

      </> : null}
    </ScrollView>
    {cartItems.length && !cartConflict && checkoutEnabled ? <View style={styles.checkoutFooter}>
                  <Pressable
                    accessibilityLabel={
                      busy
                        ? "Creating order and opening secure payment"
                        : checkoutReady
                          ? validQuote
                            ? `Confirm order and pay ${naira(validQuote.pricing.payableKobo)} online${validQuote.pricing.cashDueKobo > 0 ? `; ${naira(validQuote.pricing.cashDueKobo)} cash to the rider` : ""}`
                            : "Review route and checkout total"
                          : checkoutBlockedLabel
                    }
                    accessibilityHint={
                      checkoutReady
                        ? "Reviews the exact agreed total before reserving your order"
                        : checkoutBlockedLabel
                    }
                    accessibilityRole="button"
                    accessibilityState={{
                      busy,
                      disabled: busy || !checkoutReady,
                    }}
                    disabled={busy || !checkoutReady}
                    onPress={() => void checkout()}
                    style={({ pressed }) => [
                      styles.checkout,
                      (busy || !checkoutReady) && styles.checkoutDisabled,
                      pressed && !busy && checkoutReady && styles.buttonPressed,
                    ]}
                  >
                    {busy ? (
                      <InlineLoading color="#FFFFFF" />
                    ) : (
                      <>
                        <Ionicons
                          name="lock-closed-outline"
                          size={18}
                          color={checkoutReady ? "#FFFFFF" : theme.textSubtle}
                        />
                        <Text
                          style={[
                            styles.checkoutText,
                            !checkoutReady && styles.checkoutTextDisabled,
                          ]}
                        >
                          {checkoutReady
                            ? validQuote
                              ? `Confirm order · Pay ${naira(validQuote.pricing.payableKobo)}`
                              : total == null ? "Review total" : "Review total · " + naira(total)
                            : checkoutBlockedLabel}
                        </Text>
                      </>
                    )}
                  </Pressable>
                  {validQuote && <Text style={styles.paymentHelp}>Confirm to continue to secure payment.</Text>}
    </View> : null}
  </SafeAreaView>;

  const visibleCount = browsing ? shops.length : filtered.length;
  const resultTotal = focusedProduct ? filtered.length : pagination?.total ?? visibleCount;
  const resultPaging = focusedProduct ? { page: 1, pageSize: MARKETPLACE_PAGE_SIZE, total: resultTotal, totalPages: 1 } : pagination ?? { page: currentPage, pageSize: MARKETPLACE_PAGE_SIZE, total: resultTotal, totalPages: Math.max(1, Math.ceil(resultTotal / MARKETPLACE_PAGE_SIZE)) };
  const pageProducts = pagination ? filtered.slice(0, MARKETPLACE_PAGE_SIZE) : filtered.slice((currentPage - 1) * MARKETPLACE_PAGE_SIZE, currentPage * MARKETPLACE_PAGE_SIZE);
  const catalogueData: (Product | Shop)[] =
    !loading && !featureDisabled && !pageLoading ? browsing ? shops : pageProducts : [];
  const topShelf = browsing && !featureDisabled && catalogueMode === "LIVE" && !query.trim() && selectedCategory === "All" && currentPage === 1;
  const catalogueEmpty = (loading || pageLoading) && !catalogIssue ? (
    <CatalogSkeleton shops={browsing} topShelf={topShelf} cardWidth={productWidth}/>
  ) : featureDisabled ? (
    <StateMessage
      body="We’re finishing vendor verification, delivery safeguards, and secure checkout before opening the campus pilot."
      icon="storefront-outline"
      title="The store is opening soon"
    />
  ) : catalogIssue && !visibleCount ? (
    <StateMessage
      actionLabel="Try again"
      body={catalogIssue.message}
      icon="cloud-offline-outline"
      onAction={retryLoad}
      title="Store unavailable"
      tone="error"
    />
  ) : focusedProduct && !visibleCount ? (
    <StateMessage actionLabel="Browse shops" body="This listing has closed or sold out." icon="storefront-outline" onAction={closePreview} title="Product unavailable" />
  ) : !catalogIssue && !visibleCount && (searchTerm || selectedCategory !== 'All') ? (
    <StateMessage actionLabel="Clear filters" body="Try another product name, seller, or category." icon="search-outline" onAction={clearFilters} title="Nothing matches your search" />
  ) : !catalogIssue && !visibleCount ? (
    <StateMessage
      actionLabel="Refresh"
      body="Published products from approved campus vendors will appear here."
      icon="storefront-outline"
      onAction={retryLoad}
      title="No products yet"
    />
  ) : null;

  return (
    <SafeAreaView edges={["top"]} style={styles.safe}>
      <Animated.View
        style={[
          styles.listFrame,
          {
            opacity: entry,
            transform: [
              {
                translateY: entry.interpolate({
                  inputRange: [0, 1],
                  outputRange: [8, 0],
                }),
              },
            ],
            width: contentWidth,
          },
        ]}
      >
        <FlatList
          ref={catalogueList}
          accessibilityLabel={browsing ? "Campus shops" : "Shop products"}
          columnWrapperStyle={columns===2?styles.productRow:undefined}
          contentContainerStyle={[
            styles.listContent,
            compactPhone && styles.listContentCompact,
            showShopCart && { paddingBottom: 192 },
          ]}
          data={catalogueData}
          extraData={cart}
          initialNumToRender={browsing ? 4 : 8}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          keyExtractor={(product) => product.id}
          ListEmptyComponent={pageLoading && catalogIssue ? <StateMessage title="This page could not load" body={catalogIssue.message} actionLabel="Try again" onAction={retryLoad} icon="cloud-offline-outline" /> : catalogueEmpty}
          ListFooterComponent={!featureDisabled && !pageLoading ? <Pagination {...resultPaging} label={browsing ? "Shops" : "Products"} disabled={busy || pageLoading || searchPending} onChange={changePage} /> : null}
          ListHeaderComponent={
            <>
              {sharedCart.error ? <StateMessage title="Your cart needs attention" body={sharedCart.error} actionLabel="Try again" onAction={sharedCart.retry} icon="alert-circle-outline"/> : null}
              <SyncStatus path={catalogueReadPath}/>
              {shop && <ShopHeader shop={products[0]?.vendor_profile_id === shop.vendor_profile_id ? { ...shop, ...products[0], id:shop.id } : shop} onBack={closeShop} />}
              <View style={styles.storeToolbar}>
                {!featureDisabled && browsing && <CatalogueFilter label="Filter shops"
                  groups={[{key:"category",label:"Product category",value:selectedCategory,options:categories}]}
                  onApply={values=>setSelectedCategory(values.category ?? "All")}/>}
                {!featureDisabled ? (
                  <Pressable accessible={false} onPress={()=>searchEditor.current?.focus()}
                    style={[
                      styles.search,
                      styles.toolbarSearch,
                      searchFocused && styles.inputFocused,
                    ]}
                  >
                    <Ionicons
                      name="search-outline"
                      size={20}
                      color={theme.brandPressed}
                    />
                    <TextInput ref={searchEditor}
                      accessibilityLabel="Search products or vendors"
                      autoCapitalize="none"
                      onBlur={() => setSearchFocused(false)}
                      onChangeText={setQuery}
                      onFocus={() => setSearchFocused(true)}
                      placeholder={windowWidth<380 ? "Search" : browsing ? "Search shops" : "Search this shop"}
                      placeholderTextColor={theme.textSubtle}
                      returnKeyType="search"
                      style={styles.searchInput}
                      value={query}
                    />
                    {query ? (
                      <Pressable
                        accessibilityLabel="Clear search"
                        accessibilityRole="button"
                        hitSlop={4}
                        onPress={() => setQuery("")}
                        style={({ pressed }) => [
                          styles.clearSearch,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Ionicons
                          name="close"
                          size={20}
                          color={theme.textMuted}
                        />
                      </Pressable>
                    ) : null}
                  </Pressable>
                ) : null}

                {!featureDisabled && <OngoingOrdersButton/>}
                {!featureDisabled && <WorkspaceButton role="VENDOR"/>}
                <Pressable
                  accessibilityLabel={
                    cartCount
                      ? `Open cart with ${cartCount} ${cartCount === 1 ? "item" : "items"}`
                      : "Open cart"
                  }
                  accessibilityRole="button"
                  hitSlop={4}
                  onPress={openCart}
                  style={({ pressed }) => [
                    styles.cartButton,
                    pressed && styles.pressed,
                  ]}
                >
                  <Ionicons
                    name="cart-outline"
                    size={25}
                    color={theme.brandPressed}
                  />
                  {cartCount ? (
                    <View style={styles.cartBadge}>
                      <Text style={styles.cartBadgeText}>
                        {cartCount > 99 ? "99+" : cartCount}
                      </Text>
                    </View>
                  ) : null}
                </Pressable>
              </View>

              {topShelf && !pageLoading && !loading ? <PopularShops brands={brands}/> : null}
              {!featureDisabled && query.trim() ? (
                <View accessibilityLiveRegion="polite"
                  style={{ flexDirection: "row", alignItems: "center", gap: 9, paddingHorizontal: 6, paddingTop: 10, paddingBottom: 8 }}>
                  <Ionicons name={searchPending || pageLoading ? "search-outline" : "checkmark-circle-outline"} size={17}
                    color={theme.brandPressed} />
                  <Text style={{ color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 12, flex: 1 }}>
                    {searchPending || pageLoading
                      ? "Searching products and sellers…"
                      : `${resultTotal} ${resultTotal === 1 ? "result" : "results"} for “${query.trim()}”`}
                  </Text>
                </View>
              ) : null}

              {!featureDisabled && shop && !pageLoading && categories.length > 1 ? (
                <ScrollView
                  accessibilityLabel="Product categories"
                  contentContainerStyle={[
                    styles.categories,
                    compactPhone && styles.categoriesCompact,
                  ]}
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={[
                    styles.categoryScroller,
                    compactPhone && styles.categoryScrollerCompact,
                  ]}
                >
                  {categories.map((category) => {
                    const selected = category === selectedCategory;
                    return (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                        key={category}
                        onPress={() => setSelectedCategory(category)}
                        style={({ pressed }) => [
                          styles.categoryChip,
                          selected && styles.categoryChipSelected,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text
                          style={[
                            styles.categoryChipText,
                            selected && styles.categoryChipTextSelected,
                          ]}
                        >
                          {category}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              ) : null}

              {!featureDisabled && notice ? (
                <View
                  accessibilityLiveRegion="polite"
                  accessibilityRole="alert"
                  style={[
                    styles.notice,
                    notice.includes("unpaid") && styles.noticeWarning,
                  ]}
                >
                  <Ionicons
                    name={
                      notice.includes("unpaid")
                        ? "information-circle-outline"
                        : "checkmark-circle-outline"
                    }
                    size={19}
                    color={
                      notice.includes("unpaid") ? theme.warning : theme.success
                    }
                  />
                  <Text style={styles.noticeText}>{notice}</Text>
                </View>
              ) : null}
              {!featureDisabled && notice.includes("Purchases") ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => router.push("/purchases")}
                  style={({ pressed }) => [
                    styles.purchasesLink,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.purchasesLinkText}>Open Purchases</Text>
                  <Ionicons
                    name="arrow-forward"
                    size={17}
                    color={theme.brandPressed}
                  />
                </Pressable>
              ) : null}

              {!loading &&
              catalogIssue &&
              !pageLoading &&
              !featureDisabled &&
              visibleCount ? (
                <View accessibilityRole="alert" style={styles.partialError}>
                  <Ionicons
                    name="cloud-offline-outline"
                    size={20}
                    color={theme.error}
                  />
                  <Text style={styles.partialErrorText}>
                    Couldn’t refresh. Showing the last products we loaded.
                  </Text>
                  <Pressable
                    accessibilityLabel="Retry loading the store"
                    accessibilityRole="button"
                    onPress={retryLoad}
                    style={({ pressed }) => [
                      styles.inlineRetry,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={styles.inlineRetryText}>Retry</Text>
                  </Pressable>
                </View>
              ) : null}

              {!loading && !pageLoading && !featureDisabled && visibleCount > 0 && (focusedProduct || selectedCategory !== "All" && browsing) ? (
                <View style={styles.resultsHeader}>
                  <Text style={styles.resultsTitle}>
                    {selectedCategory === "All"
                      ? catalogueMode === "DEMO"
                        ? "Demo products"
                        : "All products"
                      : selectedCategory}
                  </Text>
                  <Text style={styles.resultsCount}>
                    {resultTotal} {browsing ? resultTotal===1 ? "shop" : "shops" : resultTotal === 1 ? "item" : "items"}
                  </Text>
                </View>
              ) : null}
            </>
          }
          key={`store-${columns}-${compactPhone?'compact':'regular'}`}
          maxToRenderPerBatch={10}
          numColumns={columns}
          ItemSeparatorComponent={
            compactPhone
              ? () => <View style={styles.compactProductGap} />
              : undefined
          }
          removeClippedSubviews={Platform.OS === "android"}
          renderItem={({ item: product }) => "preview_products" in product ? (
            <ShopCard shop={product} onOpen={()=>visitShop(product)}/>
          ) : (
            <ProductCard
              onPreview={()=>setPreview(product)}
              onAdd={() => add(product)}
              onChangeQuantity={(delta) => changeQuantity(product, delta)}
              product={product}
              quantity={cart[product.id] ?? 0}
              disabled={!cartReady || busy}
              width={productWidth}
            />
          )}
          showsVerticalScrollIndicator={false}
          style={styles.catalogue}
          windowSize={7}
        />
      </Animated.View>

      <Modal visible={Boolean(preview)} animationType={reducedMotion?"none":"slide"} onRequestClose={closePreview}>{preview?<ProductPreview key={preview.id} product={preview} quantity={cart[preview.id]??0} onClose={closePreview} onAdd={()=>add(preview)} onBuyNow={()=>void buyNow(preview)} busy={busy} cartReady={cartReady} error={checkoutError || sharedCart.error}/>:null}</Modal>

      <Modal
        animationType={reducedMotion ? "none" : "slide"}
        onRequestClose={closeCart}
        transparent
        visible={cartOpen}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          style={styles.modalBackdrop}
        >
          <Pressable
            accessibilityLabel="Close cart"
            accessibilityRole="button"
            accessibilityState={{ disabled: busy }}
            disabled={busy}
            onPress={closeCart}
            style={StyleSheet.absoluteFill}
          />
          <View
            accessibilityViewIsModal
            onAccessibilityEscape={closeCart}
            style={[styles.modal, { height: Math.min(windowHeight * 0.75, 560) }]}
          >
            <View style={styles.sheetHandle} />
            <View style={styles.modalTop}>
              <View style={styles.modalHeading}>
                <Text numberOfLines={1} style={styles.modalTitle}>{!multiVendor && vendorProduct ? vendorProduct.vendor_name : "Your cart"}</Text>
                <Text style={styles.modalSubtitle}>
                  {cartCount} {cartCount === 1 ? "item" : "items"}
                </Text>
              </View>
              <Pressable
                accessibilityLabel="Close cart"
                accessibilityRole="button"
                accessibilityState={{ disabled: busy }}
                disabled={busy}
                onPress={closeCart}
                style={({ pressed }) => [
                  styles.closeButton,
                  busy && styles.controlDisabled,
                  pressed && !busy && styles.pressed,
                ]}
              >
                <Ionicons
                  name="close"
                  size={22}
                  color={busy ? theme.textSubtle : theme.text}
                />
              </Pressable>
            </View>

            <ScrollView
              style={{ flex: 1, minHeight: 0 }}
              contentContainerStyle={styles.cartContent}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              {cartConflict ? <View style={{gap:10}}>
                <Text accessibilityRole="alert" style={styles.modalSubtitle}>{multiVendor ? "Check out one shop at a time. Choose which items to keep." : cartTooLarge ? "Remove items until your cart has at most 30 different products." : "Some products are no longer listed."}</Text>
                {(!cartTooLarge || multiVendor) && [...new Map(cartItems.map(({product:p})=>[p.vendor_profile_id,p])).values()].map(p=>
                  <Pressable key={p.vendor_profile_id} accessibilityRole="button" style={styles.zone} onPress={()=>setCart(Object.fromEntries(cartItems.filter(item=>item.product.vendor_profile_id===p.vendor_profile_id).map(item=>[item.product.id,item.quantity])))}>
                    <Text style={styles.zoneName}>Keep only {p.vendor_name} items</Text>
                  </Pressable>)}
                <Pressable accessibilityRole="button" style={styles.zone} onPress={()=>setCart({})}><Text style={styles.zoneName}>Clear cart</Text></Pressable>
              </View> : null}
              {!cartItems.length && !cartConflict ? (
                <StateMessage
                  actionLabel="Continue shopping"
                  body="Choose an item from a campus seller to begin your cart."
                  icon="cart-outline"
                  onAction={() => setCartOpen(false)}
                  title="Your cart is empty"
                />
              ) : null}

              {cartItems.map(({ product, quantity }) => (
                <View key={product.id} style={styles.cartItem}>
                  {product.image_url ? (
                    <Image
                      accessible={false}
                      resizeMode="cover"
                      source={{ uri: product.image_url }}
                      style={styles.cartItemImage}
                    />
                  ) : (
                    <View style={styles.cartItemFallback}>
                      <Ionicons
                        name={productIcon(product)}
                        size={20}
                        color={theme.brandPressed}
                      />
                    </View>
                  )}
                  <View style={styles.cartItemCopy}>
                    <Text numberOfLines={2} style={styles.cartItemName}>
                      {product.name}
                    </Text>
                    <Text style={styles.cartItemMeta}>
                      {naira(product.price_kobo)} each
                    </Text>
                  </View>
                  <QuantityStepper
                    compact
                    disabled={busy}
                    onChange={(delta) => changeQuantity(product, delta)}
                    product={product}
                    quantity={quantity}
                  />
                </View>
              ))}


            </ScrollView>
            <View style={[styles.checkoutFooter, { paddingBottom: Math.max(16, insets.bottom) }]}>
              {(sharedCart.error || checkoutError) ? <Text accessibilityRole="alert" style={styles.checkoutErrorText}>{sharedCart.error || checkoutError}</Text> : null}
              <View style={styles.totalRow}><Text style={styles.totalLabel}>Items subtotal</Text><Text style={styles.grandValue}>{naira(subtotal)}</Text></View>
              <Pressable accessibilityRole="button" accessibilityLabel="Proceed to checkout" disabled={!cartReady || !cartItems.length || cartConflict || busy} onPress={()=>void proceedToCheckout()} style={[styles.checkout, (!cartReady || !cartItems.length || cartConflict || busy) && styles.checkoutDisabled]}>
                {busy ? <InlineLoading color="#FFFFFF"/> : <><Text style={[styles.checkoutText,(!cartReady || !cartItems.length || cartConflict) && styles.checkoutTextDisabled]}>Proceed to checkout</Text><Ionicons name="arrow-forward" size={20} color={!cartReady || !cartItems.length || cartConflict ? theme.textMuted : "#FFFFFF"}/></>}
              </Pressable>
              {!cartReady && sharedCart.error ? <Pressable accessibilityRole="button" onPress={sharedCart.retry} style={{minHeight:44,justifyContent:'center'}}><Text style={styles.paymentHelp}>Try restoring your cart again</Text></Pressable> : null}
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
      {showShopCart ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Review this shop’s cart" onPress={openCart}
          style={({pressed})=>[styles.shopCart,{bottom:94+insets.bottom},pressed&&styles.pressed]}>
          <View style={styles.trayBag}><Ionicons name="bag-outline" color={theme.brandPressed} size={21}/></View>
          <View style={{flex:1,gap:2}}>
            <Text style={{color:theme.textMuted,fontFamily:theme.font.medium,fontSize:12}}>{cartCount} {cartCount===1?"item":"items"}</Text>
            <Text numberOfLines={1} adjustsFontSizeToFit style={{color:theme.text,fontFamily:theme.font.bold,fontSize:16}}>{naira(subtotal)}</Text>
          </View>
          <View style={styles.trayAction}>
            <Text style={{color:"#fff",fontFamily:theme.font.semibold,fontSize:14}}>View cart</Text>
            <Ionicons name="arrow-forward" color="#fff" size={17}/>
          </View>
        </Pressable>
      ) : browsing ? <CreateAction role="VENDOR" /> : null}
    </SafeAreaView>
  );
}

function ShopCard({shop,onOpen}: {shop:Shop;onOpen:()=>void}) {
  const { theme, styles } = useThemeStyles(createStyles);
  const photos=shop.preview_products;
  const caption=shop.vendor_description?.trim() || photos.map(product=>product.name).join(' · ');
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Shop ${shop.vendor_name}${shop.vendor_verified?", verified":""}. ${caption}`}
      onPress={onOpen} style={({pressed})=>[styles.shopCard,pressed&&styles.pressed]}>
      <View style={styles.shopPhotos}>
        {photos.map(product=>
          <View key={product.id} style={styles.shopPhoto}>
            {product.image_url
              ? <MediaImage uri={product.image_url} resizeMode="cover" accessibilityLabel={product.name} style={{width:'100%',height:'100%'}}/>
              : <Ionicons name={productIcon(product)} size={34} color={theme.brandPressed}/>}
          </View>)}
      </View>
      <View style={styles.shopFooter}>
        {shop.vendor_avatar ? <MediaImage uri={shop.vendor_avatar} accessible={false} style={{width:40,height:40,borderRadius:20}}/> : null}
        <View style={{flex:1,gap:4}}>
          <View style={styles.shopNameRow}>
            <Text style={styles.shopName} numberOfLines={1}>{shop.vendor_name}</Text>
            {shop.vendor_verified===true ? <VerifiedBadge label="Verified vendor" size={15}/> : null}
          </View>
          <Text style={styles.shopDescription} numberOfLines={2}>{caption}</Text>
        </View>
        <Ionicons size={19} name="chevron-forward" color={theme.textMuted}/>
      </View>
    </Pressable>
  );
}

function ShopHeader({shop,onBack}:{shop:Shop;onBack:()=>void}) {
  const { theme, styles } = useThemeStyles(createStyles);
  const cover=shop.vendor_cover || shop.preview_products[0]?.image_url;
  const details = [shop.vendor_username ? "@" + shop.vendor_username.replace(/^@/,"") : null, shop.vendor_location].filter(Boolean).join("  ·  ");
  const specialties = Array.isArray(shop.vendor_categories) ? shop.vendor_categories.filter(name=>typeof name==="string").slice(0, 3).join(" · ") : "";
  return <View style={{gap:7,paddingBottom:12}}>
    <View style={styles.shopBanner}>
      {cover ? <MediaImage uri={cover} accessible={false} resizeMode="cover" style={{width:'100%',height:'100%'}}/> : null}
      <Pressable accessibilityRole="button" accessibilityLabel="Back to shops" onPress={onBack}
        style={[styles.bannerButton,{left:10}]}><Ionicons name="arrow-back" size={20} color={theme.text}/></Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="View seller profile"
        onPress={()=>router.push({pathname:'/student-service',params:{id:shop.vendor_profile_id}})}
        style={[styles.bannerButton,{right:10}]}><Ionicons name="person-outline" size={20} color={theme.text}/></Pressable>
    </View>
    <Pressable accessibilityLabel="Open business details" accessibilityRole="button"
      onPress={()=>router.push({pathname:'/student-service',params:{id:shop.vendor_profile_id}})}
      style={{flexDirection:'row',alignItems:'center',gap:10,paddingHorizontal:4}}>
      <View style={styles.shopAvatar}>
        {shop.vendor_avatar ? <MediaImage uri={shop.vendor_avatar} accessible={false} style={{width:'100%',height:'100%'}}/>
          : <Ionicons name="storefront-outline" color={theme.brandPressed} size={25}/>}
      </View>
      <View style={{flex:1,gap:3}}>
        <View style={styles.shopNameRow}>
          <Text numberOfLines={1} style={[styles.shopName,{fontSize:21}]}>{shop.vendor_name}</Text>
          {shop.vendor_verified===true ? <VerifiedBadge label="Verified vendor" size={16}/> : null}
        </View>
        {!!(details || specialties) && <Text numberOfLines={1} style={styles.shopDescription}>{details || specialties}</Text>}
      </View>
      <Ionicons name="chevron-forward" size={16} color={theme.textMuted}/>
    </Pressable>
    {!!(shop.vendor_description || details && specialties) && <Text numberOfLines={2} style={[styles.shopDescription,{paddingHorizontal:5}]}>{shop.vendor_description || specialties}</Text>}
  </View>
}

function ProductCard({
  onPreview,
  onAdd,
  onChangeQuantity,
  product,
  quantity,
  width,
  disabled = false,
}: {
  onPreview:()=>void;
  onAdd: () => void;
  onChangeQuantity: (delta: number) => void;
  product: Product;
  quantity: number;
  width: number;
  disabled?: boolean;
}) {
  const { theme, styles } = useThemeStyles(createStyles);

  const outOfStock = Number(product.stock_quantity) <= 0;

  return (
    <View style={[styles.card, { width }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={`View ${product.name} details and photos`} onPress={onPreview} style={({pressed})=>pressed&&{opacity:0.85}}>
        {product.image_url ? (
          <MediaImage accessible={false} resizeMode="cover" uri={product.image_url} style={styles.productImage} />
        ) : (
          <View style={styles.productFallback}>
            <View style={styles.fallbackDisc}>
              <Ionicons name={productIcon(product)} size={30} color={theme.brandPressed} />
            </View>
          </View>
        )}
      </Pressable>
      <View style={styles.cardBody}>
        <Pressable accessibilityRole="button" accessibilityLabel={`View ${product.name} details`} onPress={onPreview}>
        <Text
          android_hyphenationFrequency="none"
          numberOfLines={2}
          style={styles.name}
          textBreakStrategy="simple"
        >
          {product.name}
        </Text>
        </Pressable>
        <View style={styles.priceRow}>
          <Text
            android_hyphenationFrequency="none"
            adjustsFontSizeToFit
            minimumFontScale={0.85}
            numberOfLines={1}
            style={styles.price}
            textBreakStrategy="simple"
          >
            {naira(product.price_kobo)}
          </Text>
          {Number(product.stock_quantity) <= 3 && <Text style={styles.stock}>{product.stock_quantity} left</Text>}
        </View>
        {quantity ? (
          <QuantityStepper
            onChange={onChangeQuantity}
            disabled={disabled}
            product={product}
            quantity={quantity}
          />
        ) : (
          <Pressable
            accessibilityLabel={
              outOfStock
                ? `${product.name} is out of stock`
                : disabled ? `Restoring cart before adding ${product.name}` : `Add ${product.name} to cart`
            }
            accessibilityRole="button"
            accessibilityState={{ disabled: outOfStock || disabled }}
            disabled={outOfStock || disabled}
            onPress={onAdd}
            style={({ pressed }) => [
              styles.addButton,
              (outOfStock || disabled) && styles.addButtonDisabled,
              pressed && !outOfStock && styles.buttonPressed,
            ]}
          >
            <Ionicons
              name="add"
              size={18}
              color={outOfStock ? theme.textSubtle : theme.brandPressed}
            />
            <Text
              style={[
                styles.addButtonText,
                outOfStock && styles.addButtonTextDisabled,
              ]}
            >
              {outOfStock ? "Unavailable" : "Add to cart"}
            </Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

function productIcon(product: Pick<Product, "name">): keyof typeof Ionicons.glyphMap {
  const name = product.name.toLowerCase();
  if (name.includes("calculator")) return "calculator-outline";
  if (name.includes("notebook")) return "book-outline";
  if (name.includes("bottle")) return "water-outline";
  if (name.includes("mattress")) return "bed-outline";
  if (name.includes("lamp")) return "bulb-outline";
  if (
    name.includes("cable") ||
    name.includes("power") ||
    name.includes("extension")
  )
    return "flash-outline";
  return "cube-outline";
}

function QuantityStepper({
  compact = false,
  disabled = false,
  product,
  quantity,
  onChange,
}: {
  compact?: boolean;
  disabled?: boolean;
  product: Product;
  quantity: number;
  onChange: (delta: number) => void;
}) {
  const { theme, styles } = useThemeStyles(createStyles);

  const atLimit = disabled || quantity >= Math.min(99, Number(product.stock_quantity));

  return (
    <View
      accessibilityLabel={`${quantity} ${product.name} in cart`}
      style={[styles.stepper, compact && styles.stepperCompact]}
    >
      <Pressable
        accessibilityLabel={`Remove one ${product.name}`}
        accessibilityRole="button"
        disabled={disabled}
        accessibilityState={{disabled}}
        onPress={() => onChange(-1)}
        style={({ pressed }) => [
          styles.stepperButton,
          compact && styles.stepperButtonCompact,
          pressed && styles.pressed,
        ]}
      >
        <Ionicons name="remove" size={17} color={theme.brandPressed} />
      </Pressable>
      <Text style={styles.quantity}>{quantity}</Text>
      <Pressable
        accessibilityLabel={`Add one ${product.name}`}
        accessibilityRole="button"
        accessibilityState={{ disabled: atLimit }}
        disabled={atLimit}
        onPress={() => onChange(1)}
        style={({ pressed }) => [
          styles.stepperButton,
          compact && styles.stepperButtonCompact,
          atLimit && styles.stepperButtonDisabled,
          pressed && !atLimit && styles.pressed,
        ]}
      >
        <Ionicons
          name="add"
          size={17}
          color={atLimit ? theme.textSubtle : theme.brandPressed}
        />
      </Pressable>
    </View>
  );
}

function CatalogSkeleton({shops,topShelf,cardWidth}:{shops:boolean;topShelf:boolean;cardWidth:number}) {
  const {theme,styles}=useThemeStyles(createStyles);
  return <View accessibilityLabel={shops?"Opening campus shops":"Opening products"} accessibilityState={{busy:true}}>
    {topShelf&&<View style={{marginTop:17,gap:12}}>
      <View style={[styles.skeletonBar,{width:166,height:20}]}/>
      <View style={{flexDirection:"row",gap:6,overflow:"hidden"}}>
        {[0,1,2,3,4,5].map(i=><View key={i} style={{alignItems:"center",gap:9,width:94}}>
          <View style={{width:58,height:58,borderRadius:29,backgroundColor:theme.surfaceMuted}}/>
          <View style={[styles.skeletonBar,{width:64}]}/>
        </View>)}
      </View>
    </View>}
    {shops?[0,1].map(i=><View key={i} style={styles.shopCard}>
      <View style={styles.shopPhotos}>
        {[0,1].map(j=><View key={j} style={[styles.shopPhoto,{backgroundColor:theme.surfaceMuted}]}/>)}
      </View>
      <View style={styles.shopFooter}>
        <View style={{width:40,height:40,borderRadius:20,backgroundColor:theme.surfaceMuted}}/>
        <View style={{flex:1,gap:8}}>
          <View style={[styles.skeletonBar,{width:"54%",height:16}]}/>
          <View style={[styles.skeletonBar,styles.skeletonBarMedium]}/>
        </View>
      </View>
    </View>):<View style={[styles.grid,{marginTop:18}]}>
      {[0,1,2,3].map(i=><View key={i} style={[styles.skeletonCard,{width:cardWidth}]}>
        <View style={styles.skeletonImage}/>
        <View style={styles.skeletonBody}>
          <View style={styles.skeletonBar}/>
          <View style={[styles.skeletonBar,styles.skeletonBarShort]}/>
          <View style={styles.skeletonButton}/>
        </View>
      </View>)}
    </View>}
  </View>;
}

function StateMessage({
  title,
  body,
  icon,
  actionLabel,
  onAction,
  tone = "default",
}: {
  title: string;
  body: string;
  icon: keyof typeof Ionicons.glyphMap;
  actionLabel?: string;
  onAction?: () => void;
  tone?: "default" | "error";
}) {
  const { theme, styles } = useThemeStyles(createStyles);

  return (
    <View
      accessibilityRole={tone === "error" ? "alert" : undefined}
      style={styles.state}
    >
      <View
        style={[
          styles.stateIllustration,
          tone === "error" && styles.stateIllustrationError,
        ]}
      >
        <View style={styles.stateDotLarge} />
        <View style={styles.stateDotSmall} />
        <Ionicons
          name={icon}
          size={40}
          color={tone === "error" ? theme.error : theme.brandPressed}
        />
      </View>
      <Text style={styles.stateTitle}>{title}</Text>
      <Text style={styles.stateBody}>{body}</Text>
      {actionLabel && onAction ? (
        /^(?:Try again|Check again|Retry|Refresh)/i.test(actionLabel) ? <RetryIconButton label={actionLabel} onPress={onAction} /> : <Pressable
          accessibilityRole="button"
          onPress={onAction}
          style={({ pressed }) => [
            styles.stateAction,
            pressed && styles.pressed,
          ]}
        >
          <Text style={styles.stateActionText}>{actionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    safe: { backgroundColor: theme.canvas, flex: 1, overflow: "hidden" },
    shopCart: { ...theme.floatingShadow, position:"absolute", alignSelf:"center", flexDirection:"row", alignItems:"center", gap:10,
      backgroundColor:theme.surface, padding:10, borderRadius:20, width:"92%", maxWidth:510, borderColor:theme.border, borderWidth:1 },
    trayBag: { width:40,height:40,borderRadius:13,backgroundColor:theme.surfaceTint,alignItems:"center",justifyContent:"center" },
    trayAction: { backgroundColor:theme.deepBrand, borderRadius:13,paddingHorizontal:15,minHeight:44,gap:7,alignItems:"center",flexDirection:"row" },
    shopCard: { marginTop: 20, marginBottom: 4, gap: 12 },
    shopPhotos: { flexDirection: "row", gap: 8, width: "100%", aspectRatio: 2.16 },
    shopPhoto: { flex: 1, alignItems: "center", justifyContent: "center", borderRadius: 14, overflow: "hidden", backgroundColor: theme.surfaceTint },
    shopFooter: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 2 },
    shopNameRow: { flexDirection: "row", alignItems: "center", gap: 6 },
    shopName: { fontFamily: theme.font.displayStrong, fontSize: 19, color: theme.text, flexShrink: 1 },
    shopDescription: { fontFamily: theme.font.body, fontSize: 13, lineHeight: 19, color: theme.textMuted },
    shopBanner: { width: "100%", aspectRatio: 3.5, backgroundColor: theme.surfaceTint, borderRadius: 16, overflow: "hidden" },
    shopAvatar: { width: 66, height: 66, borderRadius: 33, borderWidth: 3, borderColor: theme.canvas, backgroundColor: theme.surface, overflow: "hidden", alignItems: "center", justifyContent: "center", marginTop: -26 },
    bannerButton: { position: "absolute", top: 10, width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: theme.surface },
    listFrame: { alignSelf: "center", flex: 1 },
    catalogue: { flex: 1 },
    listContent: { paddingBottom: 118, paddingHorizontal: 20, paddingTop: 8 },
    listContentCompact: { paddingHorizontal: 14 },
    productRow: { gap: 12, marginBottom: 12 },
    compactProductGap: { height: 12 },
    storeToolbar: {
      alignItems: "center",
      flexDirection: "row",
      gap: 7,
      justifyContent: "flex-end",
    },
    toolbarSearch: { flex: 1 },
    cartButton: {
      alignItems: "center",
      height: 46,
      justifyContent: "center",
      position: "relative",
      width: 44,
    },
    cartBadge: {
      alignItems: "center",
      backgroundColor: theme.deepBrand,
      borderColor: theme.surface,
      borderRadius: 9,
      borderWidth: 2,
      justifyContent: "center",
      minHeight: 18,
      minWidth: 18,
      paddingHorizontal: 3,
      position: "absolute",
      right: -5,
      top: -5,
    },
    cartBadgeText: {
      color: "#FFFFFF",
      fontFamily: theme.font.bold,
      fontSize: 9.5,
      fontVariant: ["tabular-nums"],
      lineHeight: 12,
    },
    search: {
      alignItems: "center",
      backgroundColor: theme.surface,
      borderColor: theme.border,
      borderRadius: 15,
      borderWidth: 1,
      flexDirection: "row",
      gap: 10,
      minHeight: 52,
      paddingLeft: 15,
      paddingRight: 4,
    },
    inputFocused: { borderColor: theme.brand, borderWidth: 1.5 },
    searchInput: {
      minWidth: 0,
      color: theme.text,
      flex: 1,
      fontFamily: theme.font.body,
      fontSize: 14.5,
      height: 50,
    },
    clearSearch: {
      alignItems: "center",
      height: 44,
      justifyContent: "center",
      width: 44,
    },
    categoryScroller: { marginHorizontal: -20, marginTop: 4, marginBottom: 12 },
    categoryScrollerCompact: { marginHorizontal: -14 },
    categories: { gap: 16, paddingHorizontal: 20 },
    categoriesCompact: { paddingHorizontal: 14 },
    categoryChip: {
      alignItems: "center",
      borderBottomWidth: 2,
      borderBottomColor: "transparent",
      justifyContent: "center",
      minHeight: 44,
      paddingHorizontal: 2,
    },
    categoryChipSelected: { borderBottomColor: theme.accentText },
    categoryChipText: { color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 13 },
    categoryChipTextSelected: { color: theme.accentText, fontFamily: theme.font.semibold },
    notice: {
      alignItems: "flex-start",
      backgroundColor: theme.surface,
      borderLeftColor: theme.success,
      borderLeftWidth: 3,
      flexDirection: "row",
      gap: 9,
      marginTop: 16,
      paddingHorizontal: 12,
      paddingVertical: 11,
    },
    noticeWarning: { borderLeftColor: theme.warning },
    noticeText: {
      color: theme.textMuted,
      flex: 1,
      fontFamily: theme.font.medium,
      fontSize: 12.5,
      lineHeight: 18,
    },
    purchasesLink: {
      alignItems: "center",
      alignSelf: "flex-start",
      flexDirection: "row",
      gap: 6,
      minHeight: 44,
      paddingHorizontal: 2,
    },
    purchasesLinkText: {
      color: theme.brandPressed,
      fontFamily: theme.font.semibold,
      fontSize: 13,
    },
    resultsHeader: {
      alignItems: "baseline",
      flexDirection: "row",
      justifyContent: "space-between",
      marginBottom: 12,
      marginTop: 22,
    },
    resultsTitle: {
      flex: 1,
      color: theme.text,
      fontFamily: theme.font.display,
      fontSize: 19,
      lineHeight: 24,
    },
    resultsCount: {
      color: theme.textMuted,
      fontFamily: theme.font.body,
      fontSize: 12.5,
      fontVariant: ["tabular-nums"],
    },
    partialError: {
      alignItems: "center",
      borderBottomColor: "rgba(168,70,46,0.22)",
      borderBottomWidth: 1,
      flexDirection: "row",
      gap: 9,
      marginTop: 18,
      paddingBottom: 12,
    },
    partialErrorText: {
      color: theme.textMuted,
      flex: 1,
      fontFamily: theme.font.body,
      fontSize: 12.5,
      lineHeight: 18,
    },
    inlineRetry: {
      alignItems: "center",
      justifyContent: "center",
      minHeight: 44,
      paddingHorizontal: 8,
    },
    inlineRetryText: {
      color: theme.brandPressed,
      fontFamily: theme.font.semibold,
      fontSize: 13,
    },
    grid: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
    card: {
      backgroundColor: theme.surface,
      borderColor: theme.border,
      borderRadius: 15,
      borderWidth: 1,
      overflow: "hidden",
    },
    productImage: {
      aspectRatio: 1.24,
      backgroundColor: theme.surfaceMuted,
      width: "100%",
    },
    productFallback: {
      alignItems: "center",
      aspectRatio: 1.24,
      backgroundColor: theme.surfaceMuted,
      justifyContent: "center",
      overflow: "hidden",
      width: "100%",
    },
    fallbackDisc: {
      alignItems: "center",
      backgroundColor: theme.sand,
      borderRadius: 34,
      height: 66,
      justifyContent: "center",
      transform: [{ rotate: "-7deg" }],
      width: 66,
    },
    cardBody: { paddingHorizontal: 9, paddingTop: 6, paddingBottom: 9 },
    name: {
      color: theme.text,
      fontFamily: theme.font.semibold,
      fontSize: 14,
      lineHeight: 18,
      marginTop: 4,
      minHeight: 36,
    },
    priceRow: { marginTop: 4, alignItems:"center", flexDirection:"row", gap:4 },
    price: {
      flex: 1,
      color: theme.text,
      fontFamily: theme.font.display,
      fontSize: 16,
      fontVariant: ["tabular-nums"],
      lineHeight: 21,
    },
    stock: {
      color: theme.warning,
      fontFamily: theme.font.medium,
      fontSize: 11.5,
      marginTop: 3,
    },
    outOfStock: { color: theme.error },
    addButton: {
      alignItems: "center",
      backgroundColor: theme.surfaceTint,
      borderRadius: 12,
      flexDirection: "row",
      gap: 6,
      justifyContent: "center",
      marginTop: 7,
      minHeight: 44,
    },
    addButtonDisabled: {
      backgroundColor: theme.surfaceMuted,
      borderColor: theme.border,
      borderWidth: 1,
    },
    addButtonText: {
      color: theme.brandPressed,
      fontFamily: theme.font.semibold,
      fontSize: 12.5,
      flexShrink: 1,
      textAlign: "center",
    },
    addButtonTextDisabled: { color: theme.textSubtle },
    stepper: {
      alignItems: "center",
      alignSelf: "stretch",
      backgroundColor: theme.surfaceMuted,
      borderColor: theme.border,
      borderRadius: 12,
      borderWidth: 1,
      flexDirection: "row",
      justifyContent: "space-between",
      marginTop: 7,
      minHeight: 46,
    },
    stepperCompact: { alignSelf: "auto", marginTop: 0, minHeight: 44 },
    stepperButton: {
      alignItems: "center",
      height: 44,
      justifyContent: "center",
      width: 44,
    },
    stepperButtonCompact: { width: 44 },
    stepperButtonDisabled: { opacity: 0.42 },
    quantity: {
      color: theme.text,
      fontFamily: theme.font.bold,
      fontSize: 12.5,
      fontVariant: ["tabular-nums"],
      minWidth: 20,
      textAlign: "center",
    },
    skeletonCard: {
      backgroundColor: theme.surface,
      borderColor: theme.border,
      borderRadius: 18,
      borderWidth: 1,
      overflow: "hidden",
      width: "48%",
    },
    skeletonImage: {
      aspectRatio: 1.24,
      backgroundColor: theme.surfaceMuted,
      width: "100%",
    },
    skeletonBody: { gap: 9, padding: 12 },
    skeletonBar: {
      backgroundColor: theme.surfaceMuted,
      borderRadius: 4,
      height: 10,
      width: "100%",
    },
    skeletonBarShort: { width: "42%" },
    skeletonBarMedium: { width: "72%" },
    skeletonButton: {
      backgroundColor: theme.sand,
      borderRadius: 10,
      height: 44,
      marginTop: 3,
    },
    state: { alignItems: "center", paddingHorizontal: 24, paddingVertical: 48 },
    stateIllustration: {
      alignItems: "center",
      backgroundColor: theme.sand,
      borderRadius: 34,
      height: 84,
      justifyContent: "center",
      marginBottom: 17,
      position: "relative",
      width: 84,
    },
    stateIllustrationError: { backgroundColor: "rgba(233,177,142,0.30)" },
    stateDotLarge: {
      backgroundColor: theme.peach,
      borderRadius: 9,
      height: 18,
      position: "absolute",
      right: -5,
      top: 8,
      width: 18,
    },
    stateDotSmall: {
      backgroundColor: theme.brand,
      borderRadius: 4,
      bottom: 10,
      height: 8,
      left: -2,
      position: "absolute",
      width: 8,
    },
    stateTitle: {
      color: theme.text,
      fontFamily: theme.font.display,
      fontSize: 19,
      lineHeight: 24,
      textAlign: "center",
    },
    stateBody: {
      color: theme.textMuted,
      fontFamily: theme.font.body,
      fontSize: 13.5,
      lineHeight: 20,
      marginTop: 6,
      maxWidth: 330,
      textAlign: "center",
    },
    stateAction: {
      alignItems: "center",
      justifyContent: "center",
      marginTop: 12,
      minHeight: 44,
      paddingHorizontal: 16,
    },
    stateActionText: {
      color: theme.brandPressed,
      fontFamily: theme.font.semibold,
      fontSize: 13.5,
    },
    pressed: { opacity: 0.72, transform: [{ scale: 0.97 }] },
    buttonPressed: { opacity: 0.9, transform: [{ scale: 0.97 }] },
    modalBackdrop: {
      backgroundColor: "rgba(41,35,31,0.48)",
      flex: 1,
      justifyContent: "flex-end",
    },
    modal: {
      backgroundColor: theme.surface,
      borderTopLeftRadius: 30,
      borderTopRightRadius: 30,
      maxHeight: "90%",
      paddingHorizontal: 20,
      paddingTop: 10,
    },
    sheetHandle: {
      alignSelf: "center",
      backgroundColor: "rgba(41,35,31,0.18)",
      borderRadius: 2,
      height: 4,
      marginBottom: 12,
      width: 40,
    },
    modalTop: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
    },
    modalHeading: { flex: 1, paddingRight: 12 },
    modalTitle: {
      color: theme.text,
      fontFamily: theme.font.display,
      fontSize: 24,
      letterSpacing: -0.3,
      lineHeight: 29,
    },
    modalSubtitle: {
      color: theme.textMuted,
      fontFamily: theme.font.body,
      fontSize: 13,
      fontVariant: ["tabular-nums"],
      marginTop: 2,
    },
    closeButton: {
      alignItems: "center",
      height: 44,
      justifyContent: "center",
      width: 44,
    },
    cartContent: { paddingBottom: 16, paddingTop: 16 },
    checkoutBrand: { flexDirection:"row",alignItems:"center",gap:8,paddingVertical:8 },
    checkoutHeading: { color:theme.text,fontFamily:theme.font.displayStrong,fontSize:18,marginTop:20,marginBottom:12 },
    method: { backgroundColor:theme.surface, borderWidth:1, borderColor:theme.border, padding:13, gap:7, flex:1, borderRadius:16 },
    checkoutFooter: { paddingHorizontal: 16, paddingVertical: 12, borderTopWidth: 1, borderTopColor: theme.border, backgroundColor: theme.surface, gap: 8 },
    cartItem: {
      alignItems: "center",
      borderBottomColor: theme.border,
      borderBottomWidth: 1,
      flexDirection: "row",
      gap: 11,
      paddingVertical: 12,
    },
    cartItemImage: {
      backgroundColor: theme.surfaceMuted,
      borderRadius: 12,
      height: 58,
      width: 58,
    },
    cartItemFallback: {
      alignItems: "center",
      backgroundColor: theme.surfaceMuted,
      borderRadius: 12,
      height: 58,
      justifyContent: "center",
      width: 58,
    },
    cartItemCopy: { flex: 1, minWidth: 0 },
    cartItemName: {
      color: theme.text,
      fontFamily: theme.font.semibold,
      fontSize: 13.5,
      lineHeight: 18,
    },
    cartItemMeta: {
      color: theme.textMuted,
      fontFamily: theme.font.body,
      fontSize: 12,
      fontVariant: ["tabular-nums"],
      marginTop: 3,
    },
    demoCheckoutNotice: {
      backgroundColor: theme.surfaceMuted,
      borderColor: theme.border,
      borderRadius: 16,
      borderWidth: 1,
      marginTop: 18,
      padding: 14,
    },
    demoCheckoutHeading: {
      alignItems: "flex-start",
      flexDirection: "row",
      gap: 10,
    },
    demoCheckoutCopy: { flex: 1 },
    demoCheckoutTitle: {
      color: theme.text,
      fontFamily: theme.font.semibold,
      fontSize: 14,
      lineHeight: 19,
    },
    demoCheckoutText: {
      color: theme.textMuted,
      fontFamily: theme.font.body,
      fontSize: 12.5,
      lineHeight: 18,
      marginTop: 3,
    },
    demoSubtotal: {
      alignItems: "center",
      borderTopColor: theme.border,
      borderTopWidth: 1,
      flexDirection: "row",
      justifyContent: "space-between",
      marginTop: 13,
      paddingTop: 12,
    },
    checkoutError: {
      alignItems: "flex-start",
      backgroundColor: "rgba(233,177,142,0.20)",
      borderRadius: 14,
      flexDirection: "row",
      gap: 9,
      marginTop: 16,
      padding: 12,
    },
    inputError: { borderColor: theme.error, borderWidth: 2 },
    checkoutErrorText: {
      color: theme.error,
      flex: 1,
      fontFamily: theme.font.medium,
      fontSize: 12.5,
      lineHeight: 18,
    },
    sectionLabel: {
      color: theme.text,
      fontFamily: theme.font.semibold,
      fontSize: 13.5,
      marginBottom: 7,
      marginTop: 15,
    },
    optional: { color: theme.textMuted, fontFamily: theme.font.body },
    pickupDetails: { backgroundColor: theme.surface, borderRadius: 14, paddingHorizontal: 14, paddingTop:12, gap: 4, marginTop: 12 },
    pickupHeading: { flexDirection: "row", alignItems: "center", gap: 8 },
    pickupAddress: { color: theme.text, fontFamily: theme.font.medium, fontSize: 14, lineHeight: 21 },
    pickupHelp: { color: theme.textMuted, fontFamily: theme.font.body, fontSize: 12.5, lineHeight: 19, marginTop: 6 },
    vendorContact: { flexDirection: "row", gap: 6, alignItems: "center", alignSelf: "flex-start", minHeight: 44 },
    vendorContactText: { color: theme.brandPressed, fontFamily: theme.font.semibold, fontSize: 13 },
    pricingNotice: { color: theme.textMuted, fontFamily: theme.font.body, fontSize: 12, lineHeight: 18, marginTop: 10 },
    zoneList: { gap: 8 },
    zone: {
      alignItems: "center",
      borderColor: theme.border,
      borderRadius: 14,
      borderWidth: 1,
      flexDirection: "row",
      justifyContent: "space-between",
      minHeight: 62,
      paddingHorizontal: 14,
      paddingVertical: 9,
    },
    zoneSelected: {
      backgroundColor: theme.surfaceTint,
      borderColor: theme.brandPressed,
    },
    zoneCopy: { flex: 1, paddingRight: 12 },
    zoneName: {
      color: theme.text,
      fontFamily: theme.font.semibold,
      fontSize: 13.5,
    },
    zoneFee: {
      color: theme.textMuted,
      fontFamily: theme.font.body,
      fontSize: 12,
      fontVariant: ["tabular-nums"],
      marginTop: 3,
    },
    zoneWarning: {
      alignItems: "flex-start",
      flexDirection: "row",
      gap: 8,
      marginTop: 8,
    },
    zoneWarningText: {
      color: theme.warning,
      flex: 1,
      fontFamily: theme.font.medium,
      fontSize: 12.5,
      lineHeight: 18,
    },
    noteInput: {
      backgroundColor: theme.surface,
      borderColor: theme.border,
      borderRadius: 14,
      borderWidth: 1,
      color: theme.text,
      fontFamily: theme.font.body,
      fontSize: 14,
      minHeight: 49,
      paddingHorizontal: 13,
      paddingVertical: 12,
      textAlignVertical: "top",
    },
    totals: {
      borderRadius: 16,
      backgroundColor: theme.surface,
      marginTop: 16,
      padding: 15,
      gap: 4,
    },
    totalRow: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
      paddingVertical: 5,
    },
    totalLabel: {
      color: theme.textMuted,
      fontFamily: theme.font.body,
      fontSize: 13,
    },
    totalValue: {
      color: theme.text,
      fontFamily: theme.font.medium,
      fontSize: 13,
      fontVariant: ["tabular-nums"],
    },
    grandTotal: { borderTopWidth:1,borderTopColor:theme.border,marginTop: 4, paddingTop: 12 },
    grandLabel: {
      color: theme.text,
      fontFamily: theme.font.semibold,
      fontSize: 15,
    },
    grandValue: {
      color: theme.brandPressed,
      fontFamily: theme.font.display,
      fontSize: 20,
      fontVariant: ["tabular-nums"],
    },
    checkout: {
      alignItems: "center",
      backgroundColor: theme.deepBrand,
      borderRadius: 14,
      flexDirection: "row",
      gap: 8,
      justifyContent: "center",
      minHeight: 52,
      paddingHorizontal: 16,
    },
    checkoutDisabled: {
      backgroundColor: theme.surfaceMuted,
      borderColor: theme.border,
      borderWidth: 1,
    },
    controlDisabled: { opacity: 0.48 },
    checkoutText: {
      color: "#FFFFFF",
      fontFamily: theme.font.semibold,
      fontSize: 14.5,
      flexShrink: 1,
      paddingVertical: 10,
      textAlign: "center",
    },
    checkoutTextDisabled: { color: theme.textSubtle },
    paymentHelp: {
      color: theme.textMuted,
      fontFamily: theme.font.body,
      fontSize: 12.5,
      lineHeight: 18,
      marginTop: 9,
      textAlign: "center",
    },
  });
const styles = createStyles(theme);
