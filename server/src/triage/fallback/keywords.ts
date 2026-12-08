// Keyword lists and patterns for the rule backup (used when AI is off or failing).
// English, Hindi, Bengali and romanized forms; edit here to tune the backup.

export const DEVANAGARI_REGEX = /[\u0900-\u097F]/;
export const BENGALI_REGEX = /[\u0980-\u09FF]/;

export const DEVANAGARI_ZERO = 0x0966;
export const BENGALI_ZERO = 0x09e6;

export const NUMBER_WORDS: Readonly<Record<string, number>> = {
  zero: 0,
  one: 1,
  ek: 1,
  एक: 1,
  এক: 1,
  two: 2,
  do: 2,
  dui: 2,
  du: 2,
  दो: 2,
  দুই: 2,
  দু: 2,
  three: 3,
  teen: 3,
  tin: 3,
  तीन: 3,
  তিন: 3,
  four: 4,
  char: 4,
  chaar: 4,
  चार: 4,
  চার: 4,
  five: 5,
  paanch: 5,
  panch: 5,
  pach: 5,
  पांच: 5,
  पाँच: 5,
  পাঁচ: 5,
  six: 6,
  chhe: 6,
  chhah: 6,
  choy: 6,
  chhoy: 6,
  छह: 6,
  छः: 6,
  ছয়: 6,
  ছয়: 6,
  seven: 7,
  saat: 7,
  sat: 7,
  सात: 7,
  সাত: 7,
  eight: 8,
  aath: 8,
  aat: 8,
  at: 8,
  आठ: 8,
  আট: 8,
  nine: 9,
  nau: 9,
  noy: 9,
  नौ: 9,
  নয়: 9,
  নয়: 9,
  ten: 10,
  das: 10,
  dosh: 10,
  दस: 10,
  দশ: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20
};

export const COUNT_UNITS = [
  "people",
  "persons",
  "log",
  "लोग",
  "jon",
  "জন",
  "जन",
  "fishermen",
  "fisherman",
  "crew",
  "workers",
  "worker",
  "मज़दूरों",
  "मजदूरों",
  "मज़दूर",
  "কর্মী",
  "members",
  "family",
  "families",
  "children",
  "kids",
  "boys",
  "men",
  "women"
] as const;

export const INJURY_PHRASE_RE =
  /(?<![\p{L}\p{M}\p{N}])(?:bleeding|injured|fracture|snake\s*bite|fits|seizures?|burns?|rokto|chot|ghayal|रक्त|खून|খুন|রক্ত)(?![\p{L}\p{M}\p{N}])/giu;

export const NEGATION_RE =
  /\b(?:nobody\s+injured|no\s+one\s+hurt|no\s+injuries|koi\s+ghayal\s+nahi|keu\s+ahoto\s+noy)\b/iu;
export const STATUS_UPDATE_RE =
  /\b(?:under\s+control|rain\s+stopped|roads?\s+clear|just\s+informing)\b/iu;

export const ROAD_BLOCKED_CAUSE_RE =
  /(?:\b(?:tree\s+fell|tree\s+fallen|fallen\s+tree|pole\s+fell|pole\s+fallen|ped\s+gir\s+gaya|gaach\s+poreche|roads?\s+blocked)\b|पेड़\s*गिर|গাছ\s*পড়)/iu;
export const MEDICAL_TRANSPORT_CONTEXT_RE = /\b(?:ambulance|hospital)\b/iu;

export const FLOOD_CAMP_RE = /\bflood\s+(?:relief\s+)?camp\b/gi;

export const LANGUAGE_MARKERS = {
  bengali: [
    "ache",
    "achi",
    "atke",
    "amader",
    "amar",
    "barite",
    "jol",
    "khub",
    "hobe",
    "jon",
    "chai",
    "pathan",
    "taratari",
    "kothay",
    "bhenge",
    "geche",
    "poreche",
    "hoyeche",
    "korchi",
    "bachao"
  ],
  hindi: [
    "hai",
    "hain",
    "nahi",
    "mein",
    "ke",
    "ka",
    "ki",
    "paas",
    "bachao",
    "log",
    "gaya",
    "gayi",
    "pani",
    "madad",
    "jaldi",
    "ghar",
    "raha",
    "rahe",
    "kripya"
  ],
  englishCommon: [
    "water",
    "help",
    "people",
    "need",
    "near",
    "road",
    "please",
    "house",
    "flood",
    "trapped",
    "boat"
  ]
} as const;

export const PLACE_SUFFIXES = [
  "hospital road",
  "refinery gate",
  "bus stand",
  "block office",
  "township",
  "station",
  "market",
  "school",
  "coast",
  "dock",
  "ghat"
] as const;

export const CRITICAL_KEYWORDS = [
  "trapped",
  "atke",
  "drowning",
  "dub",
  "breathing",
  "saans",
  "unconscious",
  "behosh",
  "bleeding",
  "khoon",
  "fire",
  "aag",
  "pregnant",
  "missing",
  "washed away",
  "capsized",
  "nikhonj",
  "not returned",
  "no radio contact"
] as const;

export const HIGH_KEYWORDS = [
  "injured",
  "chot",
  "elderly",
  "buro",
  "sick",
  "water rising",
  "jal dhuke",
  "fits",
  "seizure",
  "convulsion",
  "insulin",
  "oxygen",
  "dialysis",
  "concentrator",
  "ventilator",
  "live wire",
  "sparks",
  "electric pole fallen"
] as const;

export const MEDIUM_KEYWORDS = [
  "food",
  "khana",
  "khabar",
  "water",
  "pani",
  "jol",
  "shelter"
] as const;

export const STUCK_OR_STRANDED_RE = /\b(?:stuck|stranded)\b/i;
export const ROOF_SURFACE_RE = /\b(?:roof|chad|chhat|terrace)\b/i;
export const WATER_PRESENT_RE = /\b(?:water|flood|jol|jal|pani|dube)\b|জল|पानी/iu;
export const SEIZURE_NATIVE_RE = /\b(?:fits|seizure|convulsion)\b|খিঁচুনি|दौरा/iu;
export const CHILD_OR_NO_HOSPITAL_RE =
  /\b(?:baby|babies|child|children|kids|kid|bachha|bachcha|shishu)\b|cannot\s+reach\s+(?:the\s+)?hospital|বাচ্চা|শিশু|बच्चा|बच्चे/iu;
export const ELECTRIC_HAZARD_NATIVE_RE =
  /\b(?:live\s+wire|wires?\s+(?:on\s+)?(?:the\s+)?road|sparks?|electric\s+pole\s+fallen)\b|तार|चिंगारी|बिजली\s+का\s+खंभा|তার/iu;
export const ELECTRIC_CONTACT_OR_INJURY_RE =
  /\b(?:touch(?:ed|ing)?|electrocut(?:ed|ion)|shock|injured|injury|chot|burn(?:ed|t|s)?)\b|करंट|झटका/iu;

export const BOAT_CAPSIZED_STRICT_RE =
  /\b(?:capsized|naav\s+palat|nauka\s+palat|boat\s+ulte|boats?\s+not\s+returned)\b|নৌকা|नाव\s*पलट/iu;
