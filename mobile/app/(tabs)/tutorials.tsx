import { WorkspaceButton } from "@/src/components/creator-access";
import { Pagination } from '@/src/components/pagination';
import { LEARNING_PAGE_SIZE, learningRows, type PageInfo } from '@/src/lib/pagination';
import { matchesLearningSearch } from '../../../packages/contracts/src/learning-search';
import { MaterialRow } from "@/src/components/learning-feed";
import { TutorDirectory } from "@/src/components/tutor-directory";
import { DiscountCodeField } from "@/src/components/discount-code-field";
import { InlineLoading, SkeletonBlock } from "@/src/components/skeleton";
import { useThemeStyles, type Theme } from "@/src/lib/appearance";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "@/src/lib/haptics";
import { randomUUID } from "expo-crypto";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  FlatList,
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { CreateAction } from "@/src/components/create-action";

import { CatalogueFilter } from "@/src/components/catalogue-filter";
import { SearchField } from "@/src/components/product-ui";
import { ApiError, api } from "@/src/lib/api";
import { useToast } from "@/src/components/toast";
import { shareItem } from "@/src/lib/share-content";
import { theme } from "@/src/theme";

const tutorialsEmptyIllustration = require("@/assets/illustrations/tutorials-empty-v2.png");

type Availability = {
  id: string;
  starts_at: string;
  ends_at: string;
  capacity: number;
  booked_spaces: number;
};
type Listing = {
  package_days?: number | null;
  id: string;
  course_code: string;
  title: string;
  description: string;
  format: string;
  price_kobo: number;
  pricing_ready?: boolean;
  capacity: number;
  tutor_profile_id: string | null;
  tutor_name: string;
  tutor_biography: string | null;
  lecture_house_name?: string | null;
  lecture_house_address?: string | null;
  tutor_verified: boolean;
  rating: number;
  review_count: number;
  completed_sessions: number;
  is_demo: boolean;
  location_text: string | null;
  availability: Availability[];
};
type Resource = {
  cover_url?:string|null;subject?:string;created_at?:string;parts?:{mediaId:string;title:string}[];
  id: string;
  listing_id: string | null;
  course_code: string;
  title: string;
  description: string;
  resource_type: "PAST_QUESTION" | "NOTE" | "PDF" | "AUDIOBOOK" | "VIDEO";
  access_model: "FREE" | "BOOKING_INCLUDED" | "PAID";
  price_kobo: number;
  level_code: string | null;
  batch_label: string | null;
  publisher_name: string;
  tutor_name?: string;
  publisher_verified: boolean;
  preview_text: string | null;
  file_url: string | null;
  media_object_id?: string | null;
  page_count: number | null;
  duration_seconds: number | null;
  download_count: number;
  is_demo: boolean;
};

const learningCategories = [
  "All",
  "Tutors",
  "Past Questions",
  "Notes",
  "PDFs",
  "Audiobooks",
  "Videos",
];

const resourceCategory: Record<Resource["resource_type"], string> = {
  PAST_QUESTION: "Past Questions",
  NOTE: "Notes",
  PDF: "PDFs",
  AUDIOBOOK: "Audiobooks",
  VIDEO: "Videos",
};

function naira(kobo: number) {
  return new Intl.NumberFormat("en-NG", {
    currency: "NGN",
    maximumFractionDigits: 0,
    style: "currency",
  }).format(kobo / 100);
}

function displayFormat(value: string) {
  const words = value.replace(/_/g, " ").trim().toLowerCase();
  return words
    ? `${words.charAt(0).toUpperCase()}${words.slice(1)}`
    : "Tutorial";
}

function formatWindow(window: Availability) {
  const date = new Date(window.starts_at);
  if (Number.isNaN(date.getTime())) return "Time to be confirmed";
  return new Intl.DateTimeFormat("en-NG", {
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    month: "short",
    weekday: "short",
  }).format(date);
}

function VerificationBadge() {
  const { theme, styles } = useThemeStyles(createStyles);

  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.verifiedBadge}
    >
      <Ionicons color={theme.verificationMark} name="checkmark" size={9} />
    </View>
  );
}

function TutorialCard({
  busy,
  disabled,
  listing,
  onBook,
  onSelect,
  selectedId,
}: {
  busy: boolean;
  disabled: boolean;
  listing: Listing;
  onBook: () => void;
  onSelect: (id: string) => void;
  selectedId: string | undefined;
}) {
  const { theme, styles } = useThemeStyles(createStyles);
  const toast = useToast();

  const selected =
    listing.availability.find((window) => window.id === selectedId) ??
    listing.availability[0];
  const spaces = selected
    ? Math.max(0, selected.capacity - selected.booked_spaces)
    : 0;

  return (
    <View style={styles.listingCard}>
      <View style={styles.listingTop}>
        <View style={styles.courseTile}>
          <Ionicons color={theme.accentText} name="school-outline" size={21} />
          <Text numberOfLines={1} style={styles.courseCode}>
            {listing.course_code}
          </Text>
        </View>
        <View style={styles.listingCopy}>
          <View style={styles.listingMetaRow}>
            <Pressable accessibilityRole="button" accessibilityLabel={`Share ${listing.title}`} onPress={()=>void shareItem("tutorial",listing.id,listing.title).catch(()=>toast("Sharing could not open.","error"))} style={{minWidth:44,minHeight:44,justifyContent:"center",alignItems:"center"}}><Ionicons name="share-outline" color={theme.brand} size={19}/></Pressable>
            <View style={styles.formatChip}>
              <Text style={styles.formatChipText}>
                {displayFormat(listing.format)}
              </Text>
            </View>
            <Text style={styles.price}>
              {naira(Number(listing.price_kobo))}
            </Text>
          </View>
          <Text style={styles.listingTitle}>{listing.title}</Text>
          <View style={styles.listingTutorRow}>
            <Text
              accessibilityLabel={`By ${listing.tutor_name}${listing.tutor_verified ? ", verified tutor" : listing.is_demo ? ", demo tutor" : ""}`}
              numberOfLines={1}
              style={styles.listingTutor}
            >
              By {listing.tutor_name}
            </Text>
            {listing.tutor_verified ? (
              <VerificationBadge />
            ) : listing.is_demo ? (
              <Text style={styles.demoLabel}>Demo</Text>
            ) : null}
          </View>
        </View>
      </View>

      <Text numberOfLines={3} style={styles.listingDescription}>
        {listing.description}
      </Text>

      <View style={styles.listingTrustRow}>
        <Ionicons color={theme.statusAttention} name="star" size={14} />
        <Text style={styles.listingTrustText}>
          {Number(listing.review_count) > 0
            ? `${Number(listing.rating).toFixed(1)} · ${listing.review_count} reviews`
            : "New tutorial"}
        </Text>
        <View style={styles.trustDot} />
        <Text style={styles.listingTrustText}>
          {listing.location_text ?? displayFormat(listing.format)}
        </Text>
      </View>

      <View style={styles.timeHeader}>
        <Text style={styles.timeLabel}>Choose a tutorial time</Text>
        <Text style={styles.spaces}>
          {selected
            ? `${spaces} ${spaces === 1 ? "space" : "spaces"} left`
            : "No times yet"}
        </Text>
      </View>

      {listing.availability.length ? (
        <ScrollView
          contentContainerStyle={styles.windows}
          horizontal
          showsHorizontalScrollIndicator={false}
        >
          {listing.availability.map((window) => {
            const active = selected?.id === window.id;
            return (
              <Pressable
                accessibilityRole="radio"
                accessibilityState={{ checked: active }}
                key={window.id}
                onPress={() => onSelect(window.id)}
                style={({ pressed }) => [
                  styles.window,
                  active && styles.windowSelected,
                  pressed && styles.pressed,
                ]}
              >
                <Ionicons
                  color={active ? "#FFFFFF" : theme.brandPressed}
                  name="calendar-outline"
                  size={14}
                />
                <Text
                  style={[
                    styles.windowText,
                    active && styles.windowTextSelected,
                  ]}
                >
                  {formatWindow(window)}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : (
        <View style={styles.noWindows}>
          <Ionicons color={theme.textMuted} name="time-outline" size={16} />
          <Text style={styles.noWindowsText}>
            {listing.package_days
              ? `${listing.package_days} days of tutor access, starting after payment.`
              : "This tutor has not published a bookable time."}
          </Text>
        </View>
      )}

      <Pressable
        accessibilityLabel={`Book ${listing.title} with ${listing.tutor_name}`}
        accessibilityRole="button"
        accessibilityState={{
          busy,
          disabled:
            disabled ||
            (!selected && !listing.package_days) ||
            listing.pricing_ready === false,
        }}
        disabled={
          disabled ||
          (!selected && !listing.package_days) ||
          listing.pricing_ready === false
        }
        onPress={onBook}
        style={({ pressed }) => [
          styles.bookButton,
          (disabled ||
            (!selected && !listing.package_days) ||
            listing.pricing_ready === false) &&
            styles.bookButtonDisabled,
          pressed && !disabled && styles.bookButtonPressed,
        ]}
      >
        {busy ? (
          <InlineLoading color="#FFFFFF" />
        ) : (
          <>
            <Text style={styles.bookButtonText}>
              {listing.pricing_ready === false
                ? "Booking temporarily unavailable"
                : listing.package_days
                  ? `Get ${listing.package_days}-day package`
                  : "Book tutorial"}
            </Text>
            <Ionicons color="#FFFFFF" name="arrow-forward" size={17} />
          </>
        )}
      </Pressable>
    </View>
  );
}

function TutorialsEmptyState({ filtered }: { filtered: boolean }) {
  const { theme, styles } = useThemeStyles(createStyles);

  return (
    <View style={styles.emptyState}>
      <Image
        accessible={false}
        accessibilityElementsHidden
        accessibilityIgnoresInvertColors
        importantForAccessibility="no-hide-descendants"
        resizeMode="contain"
        source={tutorialsEmptyIllustration}
        style={styles.emptyIllustration}
      />
      <Text style={styles.emptyTitle}>
        {filtered ? "No tutorials match" : "No tutorials published yet"}
      </Text>
      <Text style={styles.emptyBody}>
        {filtered
          ? "Try another course, tutor name or session format."
          : "Approved tutor listings for your university will appear here."}
      </Text>
    </View>
  );
}

export default function TutorialsScreen() {
  const { listing: focusedListing } = useLocalSearchParams<{
    listing?: string;
  }>();
  useFocusEffect(
    useCallback(
      () => () => {
        if (focusedListing) router.setParams({ listing: undefined });
      },
      [focusedListing],
    ),
  );
  const { theme, styles } = useThemeStyles(createStyles);

  const { width } = useWindowDimensions();
  const [listings, setListings] = useState<Listing[]>([]);
  const [resources, setResources] = useState<Resource[]>([]);
  const [query, setQuery] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSearchTerm(query.trim().toLowerCase()), 220);
    return () => clearTimeout(timer);
  }, [query]);
  const searchPending = query.trim().toLowerCase() !== searchTerm;
  const [selectedCategory, setSelectedCategory] = useState("All");
  const [selectedFormat, setSelectedFormat] = useState("All");
  const [cost, setCost] = useState('All prices');
  const [subject, setSubject] = useState('All subjects');
  const [subjects, setSubjects] = useState<string[]>([]);
  const [pagination, setPagination] = useState<PageInfo | null>(null);
  const [pageSelection, setPageSelection] = useState({ key: '', page: 1 });
  const catalogueList = useRef<FlatList<Listing | Resource[]>>(null);
  const filterKey = JSON.stringify([searchTerm, selectedCategory, selectedFormat, cost, subject, focusedListing]);
  const currentPage = pageSelection.key === filterKey ? pageSelection.page : 1;
  const readParams = new URLSearchParams({ page: String(currentPage), category: selectedCategory });
  if (searchTerm) readParams.set('q', searchTerm);
  const resourceType = Object.entries(resourceCategory).find(([, label]) => label === selectedCategory)?.[0];
  if (resourceType) readParams.set('resourceType', resourceType);
  if (selectedFormat !== 'All' && (selectedCategory === 'All' || selectedCategory === 'Tutors')) readParams.set('format', selectedFormat.toUpperCase().replace(/ /g, '_'));
  if (cost === 'Free' || cost === 'Paid') readParams.set('cost', cost);
  if (subject !== 'All subjects') readParams.set('subject', subject);
  if (focusedListing) readParams.set('listing', focusedListing);
  const cataloguePath = '/v1/student/tutorials?' + readParams;
  const [loadedPath, setLoadedPath] = useState('');
  const pageLoading = loadedPath !== cataloguePath;
  const changePage = (next: number) => {
    setPageSelection({ key: filterKey, page: next });
    catalogueList.current?.scrollToOffset({ offset: 0, animated: false });
  };
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [selectedWindows, setSelectedWindows] = useState<
    Record<string, string>
  >({});
  const [discountCodes,setDiscountCodes]=useState<Record<string,string>>({});
  const bookingLock = useRef(false);
  const bookingRequest = useRef<{ fingerprint: string; id: string } | null>(
    null,
  );

  const readRequest = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    readRequest.current?.abort();
    const controller = new AbortController(); readRequest.current = controller;
    try {
      setLoading(true);
      setLoadError("");
      const catalogue = await api<{
        listings: Listing[];
        resources?: Resource[];
        pagination?: PageInfo;
        subjects?: string[];
      }>(cataloguePath, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setPagination(catalogue.pagination ?? null);
      setSubjects(catalogue.subjects ?? [...new Set((catalogue.resources ?? []).map(resource => resource.subject || resource.course_code).filter(Boolean))]);
      setLoadedPath(cataloguePath);
      if (catalogue.pagination && currentPage > catalogue.pagination.totalPages) setPageSelection({ key: filterKey, page: catalogue.pagination.totalPages });
      const safeListings = Array.isArray(catalogue?.listings)
        ? catalogue.listings
        : [];
      setListings(
        safeListings
          .filter(
            (listing) =>
              Boolean(listing) &&
              typeof listing.id === "string" &&
              !listing.is_demo,
          )
          .map((listing) => ({
            ...listing,
            availability: Array.isArray(listing.availability)
              ? listing.availability.filter(
                  (window) =>
                    Boolean(window) &&
                    typeof window.id === "string" &&
                    typeof window.starts_at === "string",
                )
              : [],
            completed_sessions: Number(listing.completed_sessions ?? 0),
            course_code:
              typeof listing.course_code === "string"
                ? listing.course_code
                : "Tutorial",
            description:
              typeof listing.description === "string"
                ? listing.description
                : "",
            format:
              typeof listing.format === "string" ? listing.format : "IN_PERSON",
            is_demo: Boolean(listing.is_demo),
            location_text: listing.location_text ?? null,
            rating: Number(listing.rating ?? 0),
            review_count: Number(listing.review_count ?? 0),
            title:
              typeof listing.title === "string" ? listing.title : "Tutorial",
            tutor_name:
              typeof listing.tutor_name === "string"
                ? listing.tutor_name
                : "KampusOne tutor",
            tutor_verified: Boolean(listing.tutor_verified),
          })),
      );
      setResources(
        (Array.isArray(catalogue?.resources) ? catalogue.resources : []).filter(
          (resource) =>
            Boolean(resource) &&
            typeof resource.id === "string" &&
            !resource.is_demo,
        ),
      );
    } catch (caught) {
      if (controller.signal.aborted) return;
      setLoadError(
        caught instanceof ApiError
          ? caught.message
          : "Tutorials could not be loaded.",
      );
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [cataloguePath, currentPage, filterKey]);

  useFocusEffect(
    useCallback(() => {
      void load();
      return () => readRequest.current?.abort();
    }, [load]),
  );

  const formats = useMemo(() => {
    const availableFormats = Array.from(
      new Set(listings.map((listing) => displayFormat(listing.format))),
    );
    return [...new Set(["All", "In person", "Online", "Hybrid", ...availableFormats, selectedFormat])];
  }, [listings, selectedFormat]);
  const activeFormat = formats.includes(selectedFormat)
    ? selectedFormat
    : "All";

  const filtered = useMemo(
    () =>
      listings.filter((item) => {
        const matchesQuery = matchesLearningSearch(item, searchTerm);
        const matchesFormat =
          activeFormat === "All" || displayFormat(item.format) === activeFormat;
        return focusedListing
          ? item.id === focusedListing
          : matchesQuery && matchesFormat;
      }),
    [activeFormat, listings, searchTerm, focusedListing],
  );

  const filteredResources = useMemo(
    () =>
      resources.filter((item) => {
        const matchesQuery = matchesLearningSearch(item, searchTerm);
        const matchesCategory =
          selectedCategory === "All" ||
          resourceCategory[item.resource_type] === selectedCategory;
        return matchesQuery && matchesCategory;
      }),
    [searchTerm, resources, selectedCategory],
  );

  const showListings =
    selectedCategory === "All" || selectedCategory === "Tutors";

  const totalResults = pagination?.total ?? filteredResources.length + (showListings ? filtered.length : 0);
  const pageInfo = pagination ?? { page: currentPage, pageSize: LEARNING_PAGE_SIZE, total: totalResults, totalPages: Math.max(1, Math.ceil(totalResults / LEARNING_PAGE_SIZE)) };
  const pageOffset = pagination ? 0 : (currentPage - 1) * LEARNING_PAGE_SIZE;
  const pageResources = selectedCategory === 'Tutors' ? [] : filteredResources.slice(pageOffset, pageOffset + LEARNING_PAGE_SIZE);
  // Keep sessions full width and paginate individual resources before pairing covers.
  const materialRows = learningRows(pageResources);
  const pageListings = showListings ? filtered.slice(Math.max(0, pageOffset - filteredResources.length), Math.max(0, pageOffset - filteredResources.length) + LEARNING_PAGE_SIZE - pageResources.length) : [];

  const book = useCallback(
    async (listing: Listing) => {
      if (bookingLock.current) return;
      bookingLock.current = true;
      setBusy(listing.id);
      setActionError("");
      setNotice("");
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      let savedBookingId: string | null = null;

      try {
        const rememberedWindowId = selectedWindows[listing.id];
        const availabilityWindowId = listing.availability.some(
          (window) => window.id === rememberedWindowId,
        )
          ? rememberedWindowId
          : listing.availability[0]?.id;
        if (!availabilityWindowId)
          throw new ApiError(
            409,
            "CONFLICT",
            "Choose an available tutorial time.",
          );
        const fingerprint = JSON.stringify([
          listing.id,
          availabilityWindowId,
          listing.price_kobo,
          discountCodes[listing.id] ?? "",
        ]);
        if (bookingRequest.current?.fingerprint !== fingerprint)
          bookingRequest.current = { fingerprint, id: randomUUID() };
        const booking = await api<{
          id: string;
          status: string;
          amountKobo: number;
        }>("/v1/student/tutorial-bookings", {
          body: JSON.stringify({
            availabilityWindowId,
            listingId: listing.id,
            requestId: bookingRequest.current!.id,
            expectedPriceKobo: listing.price_kobo,
            ...(discountCodes[listing.id]?{discountCode:discountCodes[listing.id]}:{}),
          }),
          method: "POST",
        });
        savedBookingId = booking.id;
        if (booking.status === "CONFIRMED" || booking.amountKobo === 0) {
          const message =
            "Your free tutorial is booked. Open Purchases to see the session details.";
          setNotice(message);
          AccessibilityInfo.announceForAccessibility(message);
          await load();
          return;
        }
        router.push({
          pathname: "/payment-review",
          params: { id: booking.id, type: "TUTORIAL_BOOKING" },
        });
      } catch (caught) {
        if (savedBookingId) {
          const providerUnavailable =
            caught instanceof ApiError &&
            caught.code === "PROVIDER_UNAVAILABLE";
          const message = providerUnavailable
            ? "Your booking was saved, but secure payment is not configured yet. It remains unpaid and no money was taken. Open Purchases to review it."
            : "Your booking was saved, but payment could not be opened. Open Purchases to resume safely.";
          setNotice(message);
          AccessibilityInfo.announceForAccessibility(message);
        } else {
          const message =
            caught instanceof ApiError
              ? caught.message
              : "The tutorial could not be booked.";
          setActionError(message);
          AccessibilityInfo.announceForAccessibility(message);
        }
      } finally {
        bookingLock.current = false;
        setBusy("");
      }
    },
    [load, selectedWindows, discountCodes],
  );

  const selectWindow = useCallback((listingId: string, windowId: string) => {
    void Haptics.selectionAsync();
    setSelectedWindows((current) => ({ ...current, [listingId]: windowId }));
  }, []);

  const hasActiveFilter =
    Boolean(query.trim()) ||
    activeFormat !== "All" ||
    selectedCategory !== "All" || cost !== "All prices" || subject !== "All subjects";
  const canShowEmpty =
    Boolean(listings.length || resources.length) || (!loading && !loadError);

  return (
    <SafeAreaView edges={["top"]} style={styles.screen}>
      <FlatList
        ref={catalogueList}
        accessibilityLabel="Tutorial content"
        contentContainerStyle={styles.listContent}
        data={!pageLoading ? [...materialRows, ...pageListings] : []}
        ListFooterComponent={<Pagination {...pageInfo} label="Tutorials" onChange={changePage} disabled={Boolean(busy) || loading || pageLoading || searchPending} />}
        initialNumToRender={4}
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        keyExtractor={(item) => Array.isArray(item) ? "materials:"+item.map(r=>r.id).join(":") : "session:"+item.id}
        ListEmptyComponent={
          canShowEmpty && !pageLoading && !loading && !searchPending && selectedCategory !== 'Tutors' ? (
            <TutorialsEmptyState filtered={hasActiveFilter} />
          ) : null
        }
        ListHeaderComponent={
          <>
            <View style={{flexDirection:"row",alignItems:"center",justifyContent:"space-between",marginBottom:16}}>
              <Text accessibilityRole="header" style={{fontFamily:theme.font.displayStrong,fontSize:29,letterSpacing:-0.7,color:theme.text}}>Tutorials</Text>
              <WorkspaceButton role="TUTOR"/>
              <Pressable onPress={()=>router.push("/saved-learning")} accessibilityRole="button" accessibilityLabel="My learning library"
                style={({pressed})=>({flexDirection:"row",alignItems:"center",gap:6,minHeight:44,paddingHorizontal:6,opacity:pressed?0.6:1})}>
                <Ionicons name="bookmark-outline" size={18} color={theme.accentText}/>
                <Text style={{fontFamily:theme.font.semibold,color:theme.accentText,fontSize:13}}>Library</Text>
              </Pressable>
            </View>
            <View style={{flexDirection:'row',gap:10,alignItems:'center'}}>
              <CatalogueFilter label="Filter tutorials and materials" groups={[
                {key:'category',label:'Show',value:selectedCategory,options:learningCategories},
                {key:'format',label:'Session format',value:selectedFormat,options:formats,sessionOnly:true},
                {key:'cost',label:'Price',value:cost,options:['All prices','Free','Paid']},
                {key:'subject',label:'Subject',value:subject,materialOnly:true,options:[...new Set(['All subjects',...subjects,subject])]},
              ]} onApply={next=>{
                setSelectedCategory(next.category??'All');
                setSelectedFormat(next.format??'All');
                setCost(next.cost??'All prices');
                setSubject(next.subject??'All subjects');
                setPageSelection({key:'',page:1});
              }}/>
              <View style={{flex:1}}>
                <SearchField onChangeText={setQuery} placeholder={width<360?"Tutors and materials":"Search tutors and materials"} value={query}/>
              </View>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled"
              contentContainerStyle={{alignItems:"center",gap:19,paddingTop:5}}>
              {["All", "Videos", "PDFs", "Notes", "Audiobooks", "Past Questions", "Tutors"].map(category=>{
                const active=selectedCategory===category;
                return <Pressable key={category} accessibilityRole="tab" accessibilityState={{selected:active}}
                  onPress={()=>{setSelectedCategory(category);setPageSelection({ key:"",page:1 });}}
                  style={({pressed})=>({minHeight:46,justifyContent:"center",borderBottomWidth:2,borderBottomColor:active?theme.accentText:"transparent",opacity:pressed?0.65:1})}>
                    <Text style={{fontFamily:active?theme.font.bold:theme.font.medium,fontSize:13,color:active?theme.accentText:theme.textMuted}}>{category}</Text>
                </Pressable>;
              })}
            </ScrollView>
            {query.trim()?<View accessibilityLiveRegion="polite" style={{flexDirection:"row",alignItems:"center",gap:9,paddingVertical:10}}>
              <Ionicons name="search-outline" size={17} color={theme.brand}/>
              <Text style={{fontFamily:theme.font.medium,color:theme.textMuted,fontSize:12,flex:1}}>
                {searchPending || loading ? "Searching tutors and materials…" : `${totalResults} matching sessions and materials`}
              </Text>
            </View>:null}
            {notice ? (
              <View style={styles.notice}>
                <Ionicons
                  accessible={false}
                  color={theme.statusAttention}
                  name="information-circle-outline"
                  size={19}
                  style={styles.alertIcon}
                />
                <View style={styles.noticeCopy}>
                  <Text
                    accessibilityLiveRegion="polite"
                    accessibilityRole="alert"
                    style={styles.noticeText}
                  >
                    {notice}
                  </Text>
                  <Pressable
                    accessibilityLabel="Open purchases to review the saved booking"
                    accessibilityRole="button"
                    onPress={() => router.push("/purchases")}
                    style={({ pressed }) => [
                      styles.noticeAction,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={styles.noticeActionText}>Open purchases</Text>
                    <Ionicons
                      color={theme.statusAttention}
                      name="arrow-forward"
                      size={16}
                    />
                  </Pressable>
                </View>
                <Pressable
                  accessibilityLabel="Dismiss booking notice"
                  accessibilityRole="button"
                  onPress={() => setNotice("")}
                  style={({ pressed }) => [
                    styles.dismissButton,
                    pressed && styles.pressed,
                  ]}
                >
                  <Ionicons color={theme.textSubtle} name="close" size={19} />
                </Pressable>
              </View>
            ) : null}

            {actionError ? (
              <View style={styles.actionError}>
                <Ionicons
                  accessible={false}
                  color={theme.accentText}
                  name="alert-circle-outline"
                  size={19}
                  style={styles.alertIcon}
                />
                <Text
                  accessibilityLiveRegion="assertive"
                  accessibilityRole="alert"
                  style={styles.actionErrorText}
                >
                  {actionError}
                </Text>
                <Pressable
                  accessibilityLabel="Dismiss tutorial error"
                  accessibilityRole="button"
                  onPress={() => setActionError("")}
                  style={({ pressed }) => [
                    styles.dismissButton,
                    pressed && styles.pressed,
                  ]}
                >
                  <Ionicons color={theme.textSubtle} name="close" size={19} />
                </Pressable>
              </View>
            ) : null}

            {loadError ? (
              <Pressable
                accessibilityLabel={`Tutorials are unavailable. ${loadError}. Retry`}
                accessibilityRole="button"
                onPress={() => {
                  setLoading(true);
                  void load();
                }}
                style={({ pressed }) => [
                  styles.loadError,
                  pressed && styles.pressed,
                ]}
              >
                <Ionicons
                  color={theme.accentText}
                  name="cloud-offline-outline"
                  size={20}
                />
                <View style={styles.loadErrorCopy}>
                  <Text style={styles.loadErrorTitle}>
                    Tutorials are unavailable
                  </Text>
                  <Text style={styles.loadErrorText}>
                    {loadError} Tap to retry.
                  </Text>
                </View>
              </Pressable>
            ) : null}

            {showListings && !focusedListing && subject==='All subjects' && activeFormat==='All' && cost==='All prices' ?
              <TutorDirectory query={searchTerm} expanded={selectedCategory==='Tutors'}
                onExpand={()=>setSelectedCategory('Tutors')}
                onPageChange={()=>catalogueList.current?.scrollToOffset({offset:0,animated:false})}/> : null}
            {pageLoading && !loadError ? <View accessibilityLabel="Loading learning resources" accessibilityState={{busy:true}} style={{paddingTop:22,gap:14}}>
              <SkeletonBlock height={20} width="48%"/>
              {selectedCategory!=="Videos" && selectedCategory!=="Tutors" && <View style={{flexDirection:"row",gap:14}}>
                {[0,1].map(i=><View key={i} style={{flex:1,gap:9}}>
                  <SkeletonBlock height={194} radius={14}/><SkeletonBlock width="86%"/><SkeletonBlock width="56%" height={11}/>
                </View>)}
              </View>}
              <SkeletonBlock height={190} radius={14}/><SkeletonBlock width="85%"/><SkeletonBlock width="52%" height={11}/>
            </View> : null}
            {pageResources.length>0 && !pageLoading ? <View style={styles.availableHeader}>
              <Text style={styles.sectionTitle}>{selectedCategory==='All'?'Study materials':selectedCategory}</Text>
              {hasActiveFilter ? <Pressable accessibilityRole="button" accessibilityLabel="Clear learning filters" onPress={()=>{
                setQuery(''); setSelectedCategory('All'); setSelectedFormat('All'); setSubject('All subjects'); setCost('All prices');
              }} style={{minHeight:44,justifyContent:'center'}}><Text style={{color:theme.accentText,fontFamily:theme.font.semibold,fontSize:13}}>Clear</Text></Pressable> : null}
            </View> : null}
            {!pageLoading && !pageListings.length && selectedCategory==='Tutors' && !loadError ?
              <Text style={styles.loadingText}>No sessions match these filters.</Text> : null}
          </>
        }
        maxToRenderPerBatch={6}
        removeClippedSubviews={Platform.OS === "android"}
        renderItem={({ item: listing, index }) => Array.isArray(listing) ? (
          <View style={{ flexDirection: "row", gap: 14, marginBottom: 22 }}>
            {listing.map(material => <MaterialRow key={material.id} resource={material}
              onOpen={()=>router.push({pathname:"/learning-preview",params:{id:material.id}})}/>)}
            {listing.length===1 && listing[0]?.resource_type !== "VIDEO" ? <View style={{ flex: 1 }}/> : null}
          </View>
        ) : (
          <View style={styles.listingItem}>
            {index===materialRows.length ? <View style={[styles.availableHeader,{marginBottom:12}]}><Text style={styles.sectionTitle}>Book a session</Text></View> : null}
            {Number(listing.price_kobo)>0?<DiscountCodeField scope="TUTORIAL" disabled={Boolean(busy)} onApply={code=>setDiscountCodes(current=>({...current,[listing.id]:code}))}/>:null}
            <TutorialCard
              busy={busy === listing.id}
              disabled={Boolean(busy)}
              listing={listing}
              onBook={() =>
                listing.package_days
                  ? router.push({
                      pathname: "/learning-checkout",
                      params: { listingId: listing.id },
                    })
                  : void book(listing)
              }
              onSelect={(id) => selectWindow(listing.id, id)}
              selectedId={
                selectedWindows[listing.id] ?? listing.availability[0]?.id
              }
            />
          </View>
        )}
        showsVerticalScrollIndicator={false}
        style={[styles.catalogue, { width: Math.min(width, 540) }]}
        windowSize={7}
      />
      <CreateAction role="TUTOR" />
    </SafeAreaView>
  );
}

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    screen: { backgroundColor: theme.canvas, flex: 1 },
    catalogue: { alignSelf: "center" },
    listContent: { paddingBottom: 118, paddingHorizontal: 20, paddingTop: 10 },
    notice: {
      alignItems: "flex-start",
      backgroundColor: theme.surfaceSoft,
      borderRadius: 15,
      flexDirection: "row",
      gap: 8,
      marginTop: 13,
      paddingBottom: 4,
      paddingLeft: 13,
      paddingRight: 4,
      paddingTop: 4,
    },
    alertIcon: { marginTop: 10 },
    noticeCopy: { flex: 1, paddingTop: 8 },
    noticeText: {
      color: theme.statusAttention,
      flex: 1,
      fontFamily: theme.font.medium,
      fontSize: 11.5,
      lineHeight: 17,
    },
    noticeAction: {
      alignItems: "center",
      alignSelf: "flex-start",
      flexDirection: "row",
      gap: 5,
      minHeight: 44,
    },
    noticeActionText: {
      color: theme.statusAttention,
      fontFamily: theme.font.bold,
      fontSize: 11.5,
      textDecorationLine: "underline",
    },
    dismissButton: {
      alignItems: "center",
      height: 44,
      justifyContent: "center",
      width: 44,
    },
    actionError: {
      alignItems: "flex-start",
      backgroundColor: theme.surfaceSoft,
      borderRadius: 15,
      flexDirection: "row",
      gap: 8,
      marginTop: 13,
      paddingBottom: 4,
      paddingLeft: 13,
      paddingRight: 4,
      paddingTop: 4,
    },
    actionErrorText: {
      color: theme.accentText,
      flex: 1,
      fontFamily: theme.font.medium,
      fontSize: 11.5,
      lineHeight: 17,
    },
    loading: { alignItems: "center", gap: 9, paddingVertical: 20 },
    loadingText: {
      color: theme.textMuted,
      fontFamily: theme.font.body,
      fontSize: 12.5,
    },
    loadError: {
      alignItems: "center",
      backgroundColor: theme.surfaceSoft,
      borderRadius: 18,
      flexDirection: "row",
      gap: 11,
      marginTop: 18,
      minHeight: 72,
      padding: 14,
    },
    loadErrorCopy: { flex: 1 },
    loadErrorTitle: {
      color: theme.accentText,
      fontFamily: theme.font.semibold,
      fontSize: 13,
    },
    loadErrorText: {
      color: theme.textMuted,
      fontFamily: theme.font.body,
      fontSize: 11.5,
      lineHeight: 17,
      marginTop: 2,
    },
    sectionHeader: {
      alignItems: "flex-end",
      flexDirection: "row",
      justifyContent: "space-between",
      marginTop: 24,
    },
    sectionTitle: {
      color: theme.text,
      fontFamily: theme.font.displayStrong,
      fontSize: 20,
    },
    sectionSubtitle: {
      color: theme.textMuted,
      fontFamily: theme.font.body,
      fontSize: 11,
      marginTop: 3,
    },
    approvedKey: {
      alignItems: "center",
      flexDirection: "row",
      gap: 5,
      paddingBottom: 2,
    },
    approvedKeyText: {
      color: theme.brandPressed,
      fontFamily: theme.font.medium,
      fontSize: 9.5,
    },
    verifiedBadge: {
      alignItems: "center",
      backgroundColor: theme.brand,
      borderRadius: 7,
      height: 14,
      justifyContent: "center",
      width: 14,
    },
    demoLabel: {
      color: theme.brandPressed,
      fontFamily: theme.font.bold,
      fontSize: 8.5,
      letterSpacing: 0.35,
      textTransform: "uppercase",
    },
    availableHeader: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
      marginTop: 20, marginBottom:14,
    },
    availableCount: {
      color: theme.brandPressed,
      fontFamily: theme.font.medium,
      fontSize: 10.5,
    },
    listingItem: { marginTop: 13 },
    listingCard: {
      backgroundColor: theme.surfaceRaised,
      borderColor: theme.border,
      borderRadius: 22,
      borderWidth: 1,
      padding: 14,
      ...theme.shadow,
    },
    listingTop: { flexDirection: "row" },
    courseTile: {
      alignItems: "center",
      backgroundColor: theme.surfaceMuted,
      borderRadius: 16,
      height: 72,
      justifyContent: "center",
      width: 72,
    },
    courseCode: {
      color: theme.accentText,
      fontFamily: theme.font.bold,
      fontSize: 10.5,
      marginTop: 5,
      maxWidth: 62,
    },
    listingCopy: { flex: 1, marginLeft: 12 },
    listingMetaRow: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
    },
    formatChip: {
      backgroundColor: "rgba(241,223,200,.62)",
      borderRadius: 8,
      paddingHorizontal: 7,
      paddingVertical: 4,
    },
    formatChipText: {
      color: theme.brandPressed,
      fontFamily: theme.font.bold,
      fontSize: 8.5,
      letterSpacing: 0.35,
    },
    price: {
      color: theme.text,
      fontFamily: theme.font.displayStrong,
      fontSize: 16,
    },
    listingTitle: {
      color: theme.text,
      fontFamily: theme.font.semibold,
      fontSize: 16,
      lineHeight: 20,
      marginTop: 7,
    },
    listingTutorRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 5,
      marginTop: 5,
    },
    listingTutor: {
      color: theme.textMuted,
      flexShrink: 1,
      fontFamily: theme.font.medium,
      fontSize: 10.5,
    },
    listingDescription: {
      color: theme.textMuted,
      fontFamily: theme.font.body,
      fontSize: 11.5,
      lineHeight: 17,
      marginTop: 11,
    },
    listingTrustRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 5,
      marginTop: 9,
    },
    listingTrustText: {
      color: theme.textMuted,
      flexShrink: 1,
      fontFamily: theme.font.medium,
      fontSize: 9.5,
    },
    trustDot: {
      backgroundColor: "rgba(41,35,31,.24)",
      borderRadius: 2,
      height: 3,
      marginHorizontal: 2,
      width: 3,
    },
    timeHeader: {
      alignItems: "center",
      borderTopColor: theme.border,
      borderTopWidth: 1,
      flexDirection: "row",
      justifyContent: "space-between",
      marginTop: 12,
      paddingTop: 12,
    },
    timeLabel: {
      color: theme.text,
      fontFamily: theme.font.semibold,
      fontSize: 11.5,
    },
    spaces: {
      color: theme.textSubtle,
      fontFamily: theme.font.body,
      fontSize: 9.5,
    },
    windows: { gap: 7, paddingRight: 3, paddingTop: 8 },
    window: {
      alignItems: "center",
      backgroundColor: theme.surfaceMuted,
      borderColor: theme.border,
      borderRadius: 11,
      borderWidth: 1,
      flexDirection: "row",
      gap: 5,
      minHeight: 44,
      paddingHorizontal: 10,
    },
    windowSelected: {
      backgroundColor: theme.deepBrand,
      borderColor: theme.deepBrand,
    },
    windowText: {
      color: theme.textMuted,
      fontFamily: theme.font.semibold,
      fontSize: 9,
    },
    windowTextSelected: { color: "#FFFFFF" },
    noWindows: {
      alignItems: "center",
      backgroundColor: theme.surfaceMuted,
      borderRadius: 11,
      flexDirection: "row",
      gap: 7,
      marginTop: 8,
      minHeight: 42,
      paddingHorizontal: 10,
    },
    noWindowsText: {
      color: theme.textMuted,
      flex: 1,
      fontFamily: theme.font.body,
      fontSize: 10,
    },
    bookButton: {
      alignItems: "center",
      alignSelf: "flex-end",
      backgroundColor: theme.deepBrand,
      borderRadius: 14,
      flexDirection: "row",
      gap: 7,
      height: 46,
      justifyContent: "center",
      marginTop: 13,
      minWidth: 146,
      paddingHorizontal: 16,
    },
    bookButtonDisabled: { opacity: 0.5 },
    bookButtonPressed: { opacity: 0.84, transform: [{ scale: 0.97 }] },
    bookButtonText: {
      color: "#FFFFFF",
      fontFamily: theme.font.bold,
      fontSize: 11.5,
    },
    emptyState: {
      alignItems: "center",
      minHeight: 530,
      paddingHorizontal: 20,
      paddingTop: 74,
    },
    emptyIllustration: { height: 245, width: "100%" },
    emptyTitle: {
      color: theme.text,
      fontFamily: theme.font.display,
      fontSize: 24,
      marginTop: 18,
      textAlign: "center",
    },
    emptyBody: {
      color: theme.textMuted,
      fontFamily: theme.font.body,
      fontSize: 14,
      lineHeight: 21,
      marginTop: 8,
      maxWidth: 330,
      textAlign: "center",
    },
    pressed: { opacity: 0.72, transform: [{ scale: 0.97 }] },
  });
const styles = createStyles(theme);
