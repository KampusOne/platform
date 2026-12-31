/** Which school a piece of news is about, and where every school lies. No model decides this, so the same words always reach the same students. */
export type Place = { id: string; name: string; slug?: string };

export const zones = {
  SOUTH_WEST: ["Lagos", "Ogun", "Oyo", "Osun", "Ondo", "Ekiti"],
  SOUTH_EAST: ["Abia", "Anambra", "Ebonyi", "Enugu", "Imo"],
  SOUTH_SOUTH: ["Akwa Ibom", "Bayelsa", "Cross River", "Delta", "Edo", "Rivers"],
  NORTH_CENTRAL: ["Benue", "Kogi", "Kwara", "Nasarawa", "Niger", "Plateau", "FCT"],
  NORTH_EAST: ["Adamawa", "Bauchi", "Borno", "Gombe", "Taraba", "Yobe"],
  NORTH_WEST: ["Jigawa", "Kaduna", "Kano", "Katsina", "Kebbi", "Sokoto", "Zamfara"],
} as const;
export type Zone = keyof typeof zones;
export const states: readonly string[] = Object.values(zones).flat();

/** Towns that appear in names of schools, and schools whose name does not say where they are. The first match wins. */
const towns: [string, RegExp][] = [
  ["Akwa Ibom", /akwa ibom|uyo\b|ikot|mkpatak|obong|obio-akpa|\boron\b/i],
  ["Cross River", /cross river|calabar|havilla|akamkpa|ikom\b/i],
  ["Niger", /\bniger state|minna|bida\b|kontagora|lapai|mokwa|suleja|newgate/i],
  ["Kaduna", /kaduna|zaria|kachia|nigerian defence|greenfield/i],
  ["Kano", /\bkano\b|wudil|bayero|maitama sule|kabo\b/i],
  ["Katsina", /katsina|dutsin-?ma|daura|umar musa/i],
  ["Jigawa", /jigawa|dutse|babura|kafin hausa|sule lamido|majia/i],
  ["Kebbi", /kebbi|aliero|zuru/i], ["Sokoto", /sokoto|danfodiyo|shehu shagari/i], ["Zamfara", /zamfara|gusau|tsafe/i],
  ["Borno", /borno|bornu|maiduguri|\bbiu\b/i], ["Yobe", /yobe|gashua|damaturu/i], ["Adamawa", /adamawa|yola|mubi|modibbo|american university of nigeria/i],
  ["Bauchi", /bauchi|azare|tafawa balewa|gadau/i], ["Gombe", /gombe|kashere/i], ["Taraba", /taraba|wukari|jalingo|gembu|kwararafa/i],
  ["Benue", /benue|makurdi|otukpo|ihugh|mkar\b|tarka/i], ["Kogi", /kogi|lokoja|anyigba|kabba|osara|ankpa|abubakar audu/i], ["Kwara", /kwara|ilorin|offa\b|omu-aran|landmark/i],
  ["Nasarawa", /nasarawa|keffi|lafia\b|karu\b|bingham|masaka/i], ["Plateau", /plateau|\bjos\b|bokkos|pankshin|\bvom\b|kwall/i],
  ["Edo", /\bedo\b|benin\b|ekpoma|iyamho|okada\b|igbinedion|irrua|igarra|evbu|evbo|ogwa\b/i],
  ["Delta", /(?<!niger )\bdelta\b|abraka|asaba|effurun|ozoro|agbor|oghara|okerenkoko|ogume|ibusa|sapele|kaigbodo|edwin clark|ibru|idumuje|kwale/i],
  ["Rivers", /rivers|port harcourt|rumuolumeni|ignatius ajuru|obeama/i], ["Bayelsa", /bayelsa|niger delta|yenagoa|otuoke|toru.?orua|bassam/i],
  ["Abia", /\babia\b|uturu|umudike|okpara|umuahia|nneochi|owerrinta/i],
  ["Imo", /\bimo\b|owerri|umudi\b|ogboko|umuagwo|mbaise|nekede|amaigbo|omuma/i],
  ["Anambra", /anambra|awka|okija|\buli\b|umunya|onitsha|umuchukwu|achina|ojukwu|azikiwe/i],
  ["Ebonyi", /ebonyi|abakaliki|uburu|alike|akaeze|evangel|oferekpe|\bezza\b/i],
  ["Enugu", /enugu|nsukka|^university of nigeria\b|caritas|renaissance|okoye|igbo-eno|mgbowo|ekwegbe/i],
  ["Ekiti", /ekiti|ikere\b|afe babalola|okemisi/i],
  ["Osun", /\bosun\b|ile-?ife|awolowo|osogbo|oshogbo|\bede\b|iwo\b|ilesa|ikirun|ila orangun|ikeji|ipetumodu|ode omu|iragbuji|oke ila|redeemer|adeleke|fountain|joseph ayo/i],
  ["Ondo", /\bondo\b|akure|akungba|okitipupa|\bowo\b|ilara-mokin|elizade|achievers|ikare|igbotako|\bwesley\b/i],
  ["Oyo", /\boyo\b|ibadan|ogbomoso|okeho|kola daisi|lead city|ajayi crowther|ladoke|dominican|first technical/i],
  ["Ogun", /\bogun\b|abeokuta|ijebu|ijebi|ago.?iwoye|\bota\b|otta\b|ilishan|babcock|covenant|\bbells\b|crawford|igbesa|chrisland|crescent|mountain top|mowe\b|onabanjo|solarin|oku owa|mcpherson|sotayo/i],
  ["Lagos", /lagos|\bepe\b|ikorodu|ijanikin|\bojo\b|yaba|pan-atlantic|augustine|anchor|caleb|ayobo|maranatha/i],
  ["FCT", /abuja|\bfct\b|gwagwalada|kuje\b|kwali|duboyi|\bbaze\b|\bnile\b|veritas|cosmopolitan|aviation and aerospace|open university of nigeria/i],
];
export const stateOf = (name: string): string | null => towns.find(([, pattern]) => pattern.test(name))?.[0] ?? null;
export const zoneOf = (state: string | null) => (state ? (Object.entries(zones).find(([, list]) => (list as readonly string[]).includes(state))?.[0] as Zone | undefined) ?? null : null);

/**
 * Short names. A long one such as "Uniben" counts however it is written. A short one such as "AAU" or "UI"
 * counts only in capitals, because it could be an ordinary word.
 */
const short: [RegExp, string[]][] = [
  [/^university of benin\b/i, ["UNIBEN"]], [/^university of lagos\b/i, ["UNILAG"]], [/^university of ibadan\b/i, ["UNIBADAN", "UI"]], [/^obafemi awolowo\b/i, ["OAU"]], [/^university of nigeria\b/i, ["UNN"]],
  [/^ahmadu bello\b/i, ["ABU", "ABU ZARIA"]], [/^university of ilorin\b/i, ["UNILORIN"]], [/^university of port harcourt\b/i, ["UNIPORT"]], [/^lagos state university,? ojo|^lagos state university$/i, ["LASU"]], [/^lagos state university of education/i, ["LASUED"]],
  [/^lagos state university of science/i, ["LASUSTECH"]], [/^federal university of technology,? akure/i, ["FUTA"]], [/^federal university of technology,? owerri/i, ["FUTO"]], [/^federal university of technology,? minna/i, ["FUTMINNA"]],
  [/^university of abuja\b/i, ["UNIABUJA"]], [/^university of calabar\b/i, ["UNICAL"]], [/^university of cross river\b/i, ["UNICROSS"]], [/^university of uyo\b/i, ["UNIUYO"]], [/^university of jos\b/i, ["UNIJOS"]], [/^university of maiduguri\b/i, ["UNIMAID"]],
  [/^bayero\b/i, ["BUK"]], [/^nnamdi azikiwe\b/i, ["UNIZIK"]], [/^ambrose alli\b/i, ["AAU"]], [/^adekunle ajasin\b/i, ["AAUA"]], [/^delta state university\b/i, ["DELSU"]], [/^ekiti state university\b/i, ["EKSU"]], [/^enugu state university\b/i, ["ESUT"]],
  [/^ebonyi state university,/i, ["EBSU"]], [/^abia state\b/i, ["ABSU"]], [/^imo state\b/i, ["IMSU"]], [/^edo state\b/i, ["EDSU"]], [/^osun state\b/i, ["UNIOSUN"]], [/^kwara state university,/i, ["KWASU"]], [/^kaduna state\b/i, ["KASU"]], [/^rivers state\b/i, ["RSU"]],
  [/^niger delta\b/i, ["NDU"]], [/^nasarawa state\b/i, ["NSUK"]], [/^gombe state\b/i, ["GSU"]], [/^plateau state\b/i, ["PLASU"]], [/^taraba state university,? jalingo/i, ["TASU"]], [/^olabisi onabanjo\b/i, ["OOU"]], [/^ladoke akintola\b/i, ["LAUTECH"]],
  [/^federal university of agriculture,? abeokuta/i, ["FUNAAB"]], [/^michael okpara\b/i, ["MOUAU"]], [/^joseph sarwuan\b/i, ["JOSTUM", "FUAM"]], [/^federal university of petroleum\b/i, ["FUPRE"]], [/oye-ekiti/i, ["FUOYE"]], [/lokoja, kogi state/i, ["FULOKOJA"]],
  [/^federal university,? lafia/i, ["FULAFIA"]], [/^federal university,? dutse\b/i, ["FUD"]], [/dutsin-ma/i, ["FUDMA"]], [/^federal university,? otuoke/i, ["FUOTUOKE"]], [/^alex ekwueme\b/i, ["AE-FUNAI", "FUNAI"]], [/^chukwuemeka odumegwu\b/i, ["COOU"]],
  [/^abubakar tafawa\b/i, ["ATBU"]], [/^modibbo adama\b/i, ["MAUTECH"]], [/danfodiyo/i, ["UDUS", "UDUSOK"]], [/^umar musa\b/i, ["UMYU"]], [/maitama sule/i, ["YUMSUK"]], [/^ibrahim badamasi\b/i, ["IBBU", "IBBUL"]], [/^tai solarin\b/i, ["TASUED", "TASFUED"]],
  [/^national open university\b/i, ["NOUN"]], [/^nigerian defence academy/i, ["NDA"]], [/^nigerian maritime\b/i, ["NMU"]], [/^ignatius ajuru\b/i, ["IAUE"]], [/^olusegun agagu\b/i, ["OAUSTECH"]], [/^dennis osadeb/i, ["DOU"]], [/^university of delta\b/i, ["UNIDEL"]],
  [/^delta university of science/i, ["DSUST"]], [/^university of medical sciences, ondo/i, ["UNIMED"]], [/^afe babalola\b/i, ["ABUAD"]], [/^prince abubakar audu\b/i, ["PAAU", "KSU"]], [/^bamidele olumilua\b/i, ["BOUESTI"]], [/^air force institute\b/i, ["AFIT"]], [/^american university of nigeria/i, ["AUN"]],
  [/^benson idahosa\b/i, ["BIU"]], [/^moshood abiola\b/i, ["MAUSTECH"]], [/^aliko dangote\b/i, ["ADUSTECH", "KUST"]], [/^maryam abacha\b/i, ["MAAUN"]], [/^sule lamido\b/i, ["SLU"]], [/^adamawa state\b/i, ["ADSU"]], [/^university of ilesa\b/i, ["UNILESA"]],
];
/** "UNIBEN" for the University of Benin. Empty when a school has no well-known short name. */
export const shortNames = (school: Place) => short.filter(([pattern]) => pattern.test(school.name)).flatMap(([, codes]) => codes);
const flat = (value: string) => " " + value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\d]+/gu, " ").trim() + " ";
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** "Federal University, Lafia, Nasarawa State" is known as "Federal University Lafia". "Federal University" alone names nobody. */
function namesOf(school: Place) {
  const parts = school.name.split(",").map((part) => part.trim()).filter(Boolean), first = parts[0] ?? school.name, vague = /^(?:federal|state) university(?: of (?:technology|agriculture|education|health sciences|agriculture and technology|science and technology|health science and technology))?$/i.test(first);
  return [vague ? parts.slice(0, 2).join(" ") : first, ...(vague && parts[1] ? [first + " of " + parts[1], first + " " + parts[1]] : [])].map(flat).filter((name) => name.trim().length > 4);
}
type Known = { school: Place; names: string[]; tokens: RegExp[]; state: string | null };
const kept = new WeakMap<readonly Place[], Known[]>();
function known(schools: readonly Place[]) {
  const had = kept.get(schools);
  if (had) return had;
  const list = schools.map((school): Known => {
    const names = namesOf(school);
    const tokens = shortNames(school).map((code) => code === "UI" ? /(?<![\p{L}\d])UI(?=[’'\s]+(?:s\s+)?(?:students?|lecturers?|management|VC|SU|SUG|alumni|graduates?|professors?|ranked|senate|undergraduates?|hostels?|convocation|matriculat))|\(UI\)/u : new RegExp("(?<![\\p{L}\\d])" + escape(code) + "(?![\\p{L}\\d])", code.length > 4 ? "iu" : "u"));
    return { school, names, tokens, state: stateOf(school.name) };
  });
  kept.set(schools, list);
  return list;
}

/** "Federal University" alone is not a name that anybody would recognise. */
export const titleOf = (school: Place) => { const parts = school.name.split(",").map((part) => part.trim()); return parts[1] && /^(?:federal|state) university|^northwest university$/i.test(parts[0]!) ? parts.slice(0, 2).join(", ") : parts[0]!; };

/**
 * Schools that the text names, in full or by their short name. The longest name is taken first and leaves the text,
 * so "Lagos State University of Education" never counts as "Lagos State University" as well.
 */
export function schoolsIn(text: string, schools: readonly Place[]) {
  const list = known(schools), found = new Set<string>(), names = list.flatMap((item) => item.names.map((name) => ({ name, item }))).sort((a, b) => b.name.length - a.name.length);
  let words = flat(text);
  for (let index = 0; index < names.length; index++) {
    const { name } = names[index]!;
    if (!words.includes(name)) continue;
    const same = names.filter((entry) => entry.name === name).map((entry) => entry.item), told = same.filter((item) => item.state && new RegExp("(?<![\\p{L}])" + escape(item.state) + "(?![\\p{L}])", "iu").test(text));
    // Two schools can share a name. The state decides when the text gives it.
    for (const item of same.length > 1 && told.length ? told : same) found.add(item.school.id);
    words = words.replaceAll(name, " | ");
  }
  for (const item of list) if (item.tokens.some((token) => token.test(text))) found.add(item.school.id);
  return [...found];
}
const codeOf = new Map(short.flatMap(([pattern, codes]) => codes.map((code) => [code, pattern] as const))), headings = new WeakMap<readonly Place[], [string, Place][]>();
/** The one school on a heading such as "UNIVERSITY OF BENIN, BENIN CITY" or "UNILAG PAST QUESTIONS". Whole documents are read with it, so it looks up only what the line could hold. */
export function headingSchool(line: string, schools: readonly Place[]): Place | null {
  for (const code of line.match(/\b[A-Z][A-Z-]{1,11}\b/g) ?? []) {
    const pattern = codeOf.get(code);
    if (pattern && (code.length > 2 || /past|question|exam|session|semester/i.test(line))) { const found = schools.find((school) => pattern.test(school.name)); if (found) return found; }
  }
  if (!/universit|polytechnic|college|institute|academy/i.test(line)) return null;
  let list = headings.get(schools);
  if (!list) headings.set(schools, list = schools.flatMap((school) => namesOf(school).map((name): [string, Place] => [name, school])).sort((a, b) => b[0].length - a[0].length));
  const words = flat(line), found = list.find(([name]) => words.includes(name));
  // Two schools can share a name. Then the line does not say which one it is.
  return found && !list.some(([name, school]) => name === found[0] && school !== found[1]) ? found[1] : null;
}
export const schoolsOf = (schools: readonly Place[], wanted: { states?: readonly string[]; zones?: readonly Zone[] }) => {
  const all = new Set([...(wanted.states ?? []), ...(wanted.zones ?? []).flatMap((zone) => zones[zone] ?? [])]);
  return known(schools).filter((item) => item.state && all.has(item.state)).map((item) => item.school.id);
};

const zoneWords: [RegExp, Zone[]][] = [
  [/south[- ]?west(?:ern)?|western nigeria|yoruba states/i, ["SOUTH_WEST"]], [/south[- ]?east(?:ern)?|eastern nigeria|igbo states/i, ["SOUTH_EAST"]], [/south[- ]?south|niger[- ]delta region/i, ["SOUTH_SOUTH"]],
  [/north[- ]?central|middle belt/i, ["NORTH_CENTRAL"]], [/north[- ]?east(?:ern)?/i, ["NORTH_EAST"]], [/north[- ]?west(?:ern)?/i, ["NORTH_WEST"]], [/northern (?:nigeria|universities|states|students)|in the north\b/i, ["NORTH_CENTRAL", "NORTH_EAST", "NORTH_WEST"]], [/southern (?:nigeria|universities|states|students)|in the south\b/i, ["SOUTH_WEST", "SOUTH_EAST", "SOUTH_SOUTH"]],
];
const campus = /universit|student|campus|undergraduate|lecturer|varsit|polytechnic|school|matric|admission|tertiary/i;
const nation = /\bASUU\b|\bNASU\b|\bSSANU\b|\bNELFUND\b|\bJAMB\b|\bUTME\b|\bNUC\b|\bNANS\b|\bTETFUND\b|\bNYSC\b|\bWAEC\b|\bNECO\b|nigerian (?:universities|students|undergraduates|varsities)|(?:all|federal|public|private|state(?:-owned)?|tertiary|our) (?:universities|varsities|institutions|tertiary institutions)|(?:universities|varsities|students|undergraduates|lecturers|institutions|campuses|graduates) (?:nationwide|in nigeria|across (?:nigeria|the country|the nation))|tertiary institutions|federal government|education minist|student loans?/i;

export type Audience = { reach: "SCHOOLS" | "EVERYONE"; schools: string[]; why: string };
/**
 * Named schools first. Then a region or a state, when the news speaks of its schools or students.
 * Then the whole country. Null means that nothing in the words says who it is for.
 */
export function audienceOf(text: string, schools: readonly Place[]): Audience | null {
  const named = schoolsIn(text, schools), names = new Map(schools.map((school) => [school.id, titleOf(school)]));
  if (named.length && named.length <= 12) return { reach: "SCHOOLS", schools: named, why: "It names " + named.slice(0, 3).map((id) => names.get(id)).join(", ") + (named.length > 3 ? " and " + (named.length - 3) + " more" : "") + "." };
  if (campus.test(text)) {
    const regions = zoneWords.filter(([pattern]) => pattern.test(text)).flatMap(([, list]) => list);
    if (regions.length) { const found = schoolsOf(schools, { zones: regions }); if (found.length) return { reach: "SCHOOLS", schools: found, why: "It is about schools in the " + [...new Set(regions)].map((zone) => zone.toLowerCase().replace("_", "-")).join(" and ") + "." }; }
    if (!nation.test(text)) {
      // "Oyo State government", "students in Kano". The bare word "Niger" or "Delta" is not enough.
      const where = states.filter((state) => new RegExp("(?<![\\p{L}])" + state.replace(" ", "[- ]") + (["Niger", "Delta", "Plateau", "Rivers", "Imo"].includes(state) ? " (?:state|students?|gov(?:ernmen)?t|varsit|universit|polytechnic|indigenes|undergraduates)" : "") + (["Niger", "Delta", "Plateau", "Rivers", "Imo"].includes(state) ? "" : "(?![\\p{L}])"), "iu").test(text));
      if (where.length && where.length <= 3) { const found = schoolsOf(schools, { states: where }); if (found.length) return { reach: "SCHOOLS", schools: found, why: "It is about schools in " + where.map((state) => state === "FCT" ? "Abuja" : state + " State").join(" and ") + "." }; }
    }
  }
  if (nation.test(text)) return { reach: "EVERYONE", schools: [], why: "It is about students in the whole country." };
  return null;
}
