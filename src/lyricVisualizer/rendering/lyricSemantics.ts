// Context-aware lyric semantics engine:
// - Phrase-first (15) + Concrete Noun (8-10) + Generic Verb (1-3) weighted emoji scorer
// - Full iOS 18+ Tapback library (35 reactions)
// - 15 Magic Word effect categories (+ legacy compatibility aliases)
// - Rich iOS Embed Card detection

import type { LyricLine } from '../core/models';

export const IOS18_TAPBACK_LIBRARY = [
  '❤️', '👍', '👎', '😂', '‼️', '❓', '🔥', '😭', '💀', '✨',
  '🥹', '🤯', '🫶', '👀', '💔', '🎵', '🥂', '🥀', '⚡', '🦋',
  '👑', '👻', '🌙', '☀️', '🌊', '🌧️', '✈️', '🛳️', '🚗', '🚀',
  '🏍️', '🚆', '🌹', '💎', '⏰',
] as const;

export type TapbackKind = (typeof IOS18_TAPBACK_LIBRARY)[number] | '♥' | '!!' | '?' | (string & {});

export type MagicWordKind =
  | 'rainbow'
  | 'sparkle'
  | 'shiny'
  | 'fire'
  | 'ice'
  | 'electric'
  | 'heartbeat'
  | 'broken'
  | 'glitch'
  | 'float'
  | 'fall'
  | 'spin'
  | 'neon'
  | 'whisper'
  | 'time'
  // Compatibility aliases preserved for existing contracts
  | 'love'
  | 'impact'
  | 'water'
  | 'ghost';

export type LyricEmbedCardKind =
  | 'maps'
  | 'voiceMemo'
  | 'missedCall'
  | 'linkPreview'
  | 'timeWeather';

export interface LyricEmbedCard {
  readonly kind: LyricEmbedCardKind;
  readonly title: string;
  readonly subtitle: string;
  readonly badge?: string;
  readonly domain?: string;
}

interface SemanticRule {
  readonly regex: RegExp;
  readonly emoji: string;
  readonly weight: number;
}

// Tier 1: Multi-word Phrases & Idioms (weight 15)
const PHRASE_RULES: readonly SemanticRule[] = [
  { regex: /\b(ride\s+a\s+cruise|on\s+a\s+cruise|cruise\s+ship)\b/i, emoji: '🛳️', weight: 15 },
  { regex: /\b(ride\s+(?:a|the)\s+waves?|riding\s+(?:a|the)\s+waves?|tidal\s+wave|ocean\s+wave)\b/i, emoji: '🌊', weight: 15 },
  { regex: /\b(ride\s+a\s+horse|wild\s+horses?|white\s+horse)\b/i, emoji: '🐎', weight: 15 },
  { regex: /\b(ride\s+a\s+bike|dirt\s+bike|motor\s*bike)\b/i, emoji: '🏍️', weight: 15 },
  { regex: /\b(ride\s+or\s+die|set\s+on\s+fire|watch\s+it\s+burn)\b/i, emoji: '🔥', weight: 15 },
  { regex: /\b(private\s+jet|paper\s+(?:air)?plane|flying\s+on\s+a\s+plane|first\s+class)\b/i, emoji: '✈️', weight: 15 },
  { regex: /\b(shooting\s+star|falling\s+star|wish\s+upon\s+a\s+star)\b/i, emoji: '🌠', weight: 15 },
  { regex: /\b(broken\s+heart|break\s+my\s+heart|broke\s+my\s+heart|heart\s*break|heart\s*ache|shattered\s+heart)\b/i, emoji: '💔', weight: 15 },
  { regex: /\b(late\s+night|3\s*am|after\s+midnight|all\s+night|full\s+moon|crescent\s+moon)\b/i, emoji: '🌙', weight: 15 },
  { regex: /\b(red\s+light|green\s+light|traffic\s+light|stop\s+light)\b/i, emoji: '🚦', weight: 15 },
  { regex: /\b(raise\s+a\s+glass|champagne\s+toast|pop\s+(?:the\s+)?champagne|cheers\s+to)\b/i, emoji: '🥂', weight: 15 },
  { regex: /\b(wilted\s+rose|dead\s+rose|withered\s+rose|dying\s+rose)\b/i, emoji: '🥀', weight: 15 },
  { regex: /\b(mind\s+blown|blow\s+my\s+mind|blew\s+my\s+mind)\b/i, emoji: '🤯', weight: 15 },
  { regex: /\b(tears\s+of\s+joy|laughing\s+so\s+hard|dying\s+laughing)\b/i, emoji: '😂', weight: 15 },
  { regex: /\b(holding\s+back\s+tears|tearing\s+up|almost\s+cried)\b/i, emoji: '🥹', weight: 15 },
  { regex: /\b(all\s+eyes|look\s+at\s+me|eyes\s+on)\b/i, emoji: '👀', weight: 15 },
  { regex: /\b(outer\s+space|blast\s+off|to\s+the\s+moon)\b/i, emoji: '🚀', weight: 15 },
  { regex: /\b(lightning\s+bolt|thunder\s*storm|electric\s+shock)\b/i, emoji: '⚡', weight: 15 },
  { regex: /\b(midnight\s+train|subway\s+train|bullet\s+train)\b/i, emoji: '🚆', weight: 15 },
  { regex: /\b(love\s+you|in\s+love|whole\s+heart)\b/i, emoji: '❤️', weight: 15 },
  // Multilingual & Hindi / Hinglish / Bollywood multi-word phrases
  { regex: /\b(tera\s+ishq|tera\s+pya?ar|mera\s+dil|dil\s+sambhal|ishq\s+hai|pya?ar\s+hai|mohabbat\s+hai|te\s+amo|te\s+quiero|mi\s+amor)\b/i, emoji: '❤️', weight: 15 },
  { regex: /(तेरा\s+इश्क़|तेरा\s+इश्क|मेरा\s+दिल|사랑해|愛してる)/u, emoji: '❤️', weight: 15 },
  { regex: /\b(toota\s+dil|dil\s+toota|coraz[oó]n\s+roto)\b/i, emoji: '💔', weight: 15 },
  { regex: /(टूटा\s+दिल)/u, emoji: '💔', weight: 15 },
  { regex: /\b(chaand\s+taare|chand\s+taare|raat\s+bhar|aaj\s+ki\s+raat|raataan\s+lambiyan)\b/i, emoji: '🌙', weight: 15 },
  { regex: /(चाँद\s+तारे|चांद\s+तारे)/u, emoji: '🌙', weight: 15 },
  { regex: /\b(baarish\s+mein|barish\s+mein|saawan\s+mein)\b/i, emoji: '🌧️', weight: 15 },
  { regex: /(बारिश\s+में)/u, emoji: '🌧️', weight: 15 },
];

// Tier 2: High-Specificity Concrete Nouns (weights 8-10)
const CONCRETE_NOUN_RULES: readonly SemanticRule[] = [
  { regex: /\b(cruise|cruises|ship|ships|yacht|ferry|boat|boats|sail|sailing)\b/i, emoji: '🛳️', weight: 10 },
  { regex: /\b(plane|planes|airplane|airplanes|jet|jets|flight|flights|airport|runway)\b/i, emoji: '✈️', weight: 10 },
  { regex: /\b(horse|horses|stallion|mustang|saddle)\b/i, emoji: '🐎', weight: 10 },
  { regex: /\b(motorcycle|motorcycles|motorbike|chopper|bike|bikes|harley)\b/i, emoji: '🏍️', weight: 10 },
  { regex: /\b(train|trains|subway|metro|rail|railroad|station)\b/i, emoji: '🚆', weight: 9 },
  { regex: /\b(rocket|rockets|spaceship|orbit|galaxy|astronaut)\b/i, emoji: '🚀', weight: 9 },
  { regex: /\b(car|cars|sedan|coupe|highway|freeway|lamborghini|ferrari|porsche|convertible)\b/i, emoji: '🚗', weight: 9 },
  { regex: /\b(champagne|toast|prosecco|cheers|cocktail|martini)\b/i, emoji: '🥂', weight: 9 },
  { regex: /\b(diamond|diamonds|crystal|emerald|sapphire|jewel|bling|heera|diamante)\b/i, emoji: '💎', weight: 9 },
  { regex: /\b(butterfly|butterflies|titli|mariposa)\b/i, emoji: '🦋', weight: 9 },
  { regex: /\b(crown|king|queen|royal|royalty|throne|tiara|raja|rani|badshah|taaj|rey|reina|corona)\b/i, emoji: '👑', weight: 9 },
  { regex: /\b(ghost|ghosts|phantom|haunt|haunted|haunting)\b/i, emoji: '👻', weight: 9 },
  { regex: /\b(unicorn|unicorns)\b/i, emoji: '🦄', weight: 10 },
  { regex: /\b(rainbow|rainbows|prism|spectrum)\b/i, emoji: '🌈', weight: 9 },
  { regex: /\b(rose|roses|flower|flowers|bloom|petal|petals|phool|gulaab|gulab|rosa|flores)\b/i, emoji: '🌹', weight: 9 },
  { regex: /\b(wave|waves|ocean|oceans|sea|tsunami|surf|beach|tide|samandar|dariya|lehrein|hawa|hawaa|olas|mar)\b/i, emoji: '🌊', weight: 9 },
  { regex: /\b(rain|raining|raindrop|raindrops|storm|drizzle|downpour|showers|baarish|barish|saawan|sawan|lluvia|pluie)\b/i, emoji: '🌧️', weight: 9 },
  { regex: /\b(lightning|thunder|electric|electricity|volt|voltage|bijli|toofan|tufaan)\b/i, emoji: '⚡', weight: 9 },
  { regex: /\b(skull|skulls|skeleton|grave)\b/i, emoji: '💀', weight: 9 },
  { regex: /\b(heartbreak|heartache|gham|gum|dard|judaai|judai|tanhai|tanhaai|dolor)\b/i, emoji: '💔', weight: 10 },
  { regex: /\b(moon|moonlight|midnight|lunar|raat|raatein|chaand|chand|chaandni|channa|noche|luna|nuit|lune)\b/i, emoji: '🌙', weight: 8 },
  { regex: /\b(sun|sunlight|sunshine|sunrise|sunset|daylight|dhoop|suraj|sooraj|savera|subah|sol|soleil)\b/i, emoji: '☀️', weight: 8 },
  { regex: /\b(clock|alarm|ticking|curfew|waqt|yaad|yaadein|lamhe|tiempo|temps)\b/i, emoji: '⏰', weight: 8 },
  { regex: /\b(music|song|songs|radio|melody|tune|guitar|piano|vinyl|geet|gaana|sangeet|dhun|m[uú]sica|canci[oó]n)\b/i, emoji: '🎵', weight: 8 },
  { regex: /\b(fire|fires|flame|flames|blaze|inferno|wildfire|aag|shola|junoon|fuego|feu)\b/i, emoji: '🔥', weight: 8 },
  { regex: /\b(phone|facetime|voicemail|dial)\b/i, emoji: '📱', weight: 8 },
  { regex: /\b(money|cash|dollar|dollars|rich|bills)\b/i, emoji: '💸', weight: 8 },
  { regex: /\b(home|house|harbor|harbour|ghar|casa)\b/i, emoji: '🏠', weight: 8 },
  { regex: /\b(space)\b/i, emoji: '🚀', weight: 8 },
  // Hindi / Hinglish / Multilingual high-signal nouns & emotions
  { regex: /\b(pyaar|pyar|ishq|mohabbat|mohobat|dil|dhadkan|jaan|jaanu|piya|sanam|saajan|sajna|maahi|mahi|amor|coraz[oó]n|amour|c[oœ]ur)\b/i, emoji: '❤️', weight: 9 },
  { regex: /\b(aansu|aansoo|rona|l[aá]grimas|larmes)\b/i, emoji: '😭', weight: 9 },
  { regex: /\b(aankhein|aankhen|aankhon|naina|nain|nazar|nazrein|ojos|yeux)\b/i, emoji: '👀', weight: 8 },
  { regex: /\b(dosti|dost|yaar|yaara|saath|sath|humsafar|amigos)\b/i, emoji: '🫶', weight: 8 },
  { regex: /\b(taare|taara|sitare|sitaare|kesariya|rang|khushi|khushiyan|khuda|rab|rabba|sapne|sapna|khwaab|khwab|zindagi|jindagi|estrellas?|sue[nñ]os?)\b/i, emoji: '✨', weight: 8 },
  { regex: /\b(safar|raasta|raaste|manzil|camino)\b/i, emoji: '🚗', weight: 8 },
  // Devanagari, Korean, Japanese & Arabic Unicode-native rules (no ASCII \b)
  { regex: /(प्यार|इश्क़|इश्क|मोहब्बत|दिल|धड़कन|जान|पिया|सनम|사랑|심장|마음|愛|恋|心|好き|حبيبي|قلب)/u, emoji: '❤️', weight: 9 },
  { regex: /(ग़म|गम|दर्द|जुदाई|तन्हाई|टूटा|이별)/u, emoji: '💔', weight: 10 },
  { regex: /(आँसू|आंसू|눈물|涙|دموع)/u, emoji: '😭', weight: 9 },
  { regex: /(बारिश|सावन|雨|مطر)/u, emoji: '🌧️', weight: 9 },
  { regex: /(रात|चाँद|चांद|चाँदनी|달|밤|夜|月|ليل|قمر)/u, emoji: '🌙', weight: 8 },
  { regex: /(तारे|तारा|सितारे|ख़ुशी|खुशी|रंग|केसरिया|ख़ुदा|खुदा|रब|सपने|सपना|ज़िन्दगी|जिन्दगी|ज़िंदगी|जिंदगी|별|꿈|星|夢|光)/u, emoji: '✨', weight: 8 },
  { regex: /(आग|जुनून|शोला|불꽃|炎|火|نار)/u, emoji: '🔥', weight: 8 },
  { regex: /(आँखें|आंखें|आँखों|नैना|नैन|नज़र|瞳|目|عيون)/u, emoji: '👀', weight: 8 },
  { regex: /(दोस्त|दोस्ती|साथ|यार|友達)/u, emoji: '🫶', weight: 8 },
  { regex: /(गीत|गाना|संगीत|धुन|노래|음악|歌|音)/u, emoji: '🎵', weight: 8 },
  { regex: /(सफर|सफ़र|रास्ता|मंज़िल|旅)/u, emoji: '🚗', weight: 8 },
  { regex: /(हवा|समंदर|दरिया|लहरें|바다|파도|海|波|風|بحر)/u, emoji: '🌊', weight: 9 },
  { regex: /(सूरज|धूप|सुबह|सवेरा|太陽)/u, emoji: '☀️', weight: 8 },
  { regex: /(याद|यादें|वक़्त|वक्त|लम्हे|시간|時間)/u, emoji: '⏰', weight: 8 },
  { regex: /(फूल|गुलाब|बहार|꽃|장미|花|桜)/u, emoji: '🌹', weight: 9 },
  { regex: /(तूफ़ान|तूफान|雷)/u, emoji: '⚡', weight: 9 },
  { regex: /(राजा|रानी|ताज|왕관)/u, emoji: '👑', weight: 9 },
  { regex: /(다이아몬드)/u, emoji: '💎', weight: 9 },
  { regex: /(나비|蝶)/u, emoji: '🦋', weight: 9 },
];

// Tier 3: Low-Specificity Generic Verbs & Modifiers (weights 1-3)
const GENERIC_VERB_RULES: readonly SemanticRule[] = [
  { regex: /\b(ride|riding|drive|driving)\b/i, emoji: '🚗', weight: 2 },
  { regex: /\b(fly|flying)\b/i, emoji: '✈️', weight: 2 },
  { regex: /\b(burn|burning|hot|heat)\b/i, emoji: '🔥', weight: 2 },
  { regex: /\b(cry|crying|tears|tear|sob|weeping)\b/i, emoji: '😭', weight: 3 },
  { regex: /\b(dead|dying|death)\b/i, emoji: '💀', weight: 2 },
  { regex: /\b(broken|shattered|hurt|pain)\b/i, emoji: '💔', weight: 3 },
  { regex: /\b(love|loving|kiss|kisses|heart|hearts|darling|baby)\b/i, emoji: '❤️', weight: 2 },
  { regex: /\b(laugh|laughing|haha|funny|smile|joy)\b/i, emoji: '😂', weight: 2 },
  { regex: /\b(sparkle|sparkles|magic|magical|glitter|shine|shining|star|stars|glow)\b/i, emoji: '✨', weight: 2 },
  { regex: /\b(look|eyes|watching|stare|see)\b/i, emoji: '👀', weight: 2 },
  { regex: /\b(time|hour|hours|minute|late)\b/i, emoji: '⏰', weight: 2 },
  { regex: /\b(call|calling|ring|ringing)\b/i, emoji: '📱', weight: 2 },
  { regex: /\b(hug|hold|together|forever|care)\b/i, emoji: '🫶', weight: 2 },
  { regex: /\b(yes|yeah|good|great|okay|ready)\b/i, emoji: '👍', weight: 1 },
  { regex: /\b(no|nah|bad|wrong|never)\b/i, emoji: '👎', weight: 1 },
];

const ALL_SEMANTIC_RULES: readonly SemanticRule[] = [
  ...PHRASE_RULES,
  ...CONCRETE_NOUN_RULES,
  ...GENERIC_VERB_RULES,
];

export interface EmojiScoreResult {
  readonly emoji: string;
  readonly score: number;
}

export type SemanticLineInput =
  | string
  | Pick<LyricLine, 'text' | 'translatedText' | 'romanizedText'>;

function buildCombinedSemanticText(
  input: SemanticLineInput,
  translatedText?: string | null,
  romanizedText?: string | null
): string {
  const parts: string[] = [];
  if (typeof input === 'string') {
    if (input.trim()) parts.push(input.trim());
  } else if (input && typeof input === 'object') {
    if (typeof input.text === 'string' && input.text.trim()) parts.push(input.text.trim());
    if (typeof input.translatedText === 'string' && input.translatedText.trim()) {
      parts.push(input.translatedText.trim());
    }
    if (typeof input.romanizedText === 'string' && input.romanizedText.trim()) {
      parts.push(input.romanizedText.trim());
    }
  }
  if (typeof translatedText === 'string' && translatedText.trim()) {
    parts.push(translatedText.trim());
  }
  if (typeof romanizedText === 'string' && romanizedText.trim()) {
    parts.push(romanizedText.trim());
  }
  return parts.join(' ').normalize('NFC').trim();
}

export function scoreContextualEmojis(
  text: SemanticLineInput,
  translatedText?: string | null,
  romanizedText?: string | null
): EmojiScoreResult[] {
  const cleaned = buildCombinedSemanticText(text, translatedText, romanizedText);
  if (!cleaned) return [];

  const totals = new Map<string, number>();
  for (let i = 0; i < ALL_SEMANTIC_RULES.length; i++) {
    const rule = ALL_SEMANTIC_RULES[i];
    if (rule.regex.test(cleaned)) {
      totals.set(rule.emoji, (totals.get(rule.emoji) ?? 0) + rule.weight);
    }
  }

  const out: EmojiScoreResult[] = [];
  for (const [emoji, score] of totals.entries()) {
    out.push({ emoji, score });
  }
  out.sort((a, b) => b.score - a.score);
  return out;
}

export function resolveContextualEmoji(
  text: SemanticLineInput,
  seed = 0,
  translatedText?: string | null,
  romanizedText?: string | null
): string | null {
  const scored = scoreContextualEmojis(text, translatedText, romanizedText);
  if (scored.length === 0) return null;
  const maxScore = scored[0].score;
  let tiedCount = 1;
  while (tiedCount < scored.length && scored[tiedCount].score === maxScore) {
    tiedCount++;
  }
  if (tiedCount === 1) return scored[0].emoji;
  const idx = Math.abs(Math.trunc(Number.isFinite(seed) ? seed : 0)) % tiedCount;
  return scored[idx].emoji;
}

// ---------------------------------------------------------------------------
// 15 Magic Word Categories (+ legacy compatibility aliases)
// ---------------------------------------------------------------------------

const MAGIC_WORD_MAP: Readonly<Record<string, MagicWordKind>> = {
  // 1. rainbow
  rainbow: 'rainbow', rainbows: 'rainbow', unicorn: 'rainbow', unicorns: 'rainbow',
  color: 'rainbow', colors: 'rainbow', colour: 'rainbow', colours: 'rainbow',
  prism: 'rainbow', spectrum: 'rainbow',
  // 2. sparkle
  sparkle: 'sparkle', sparkles: 'sparkle', sparkling: 'sparkle', star: 'sparkle',
  stars: 'sparkle', starlight: 'sparkle', magic: 'sparkle', magical: 'sparkle',
  glitter: 'sparkle', twinkle: 'sparkle', fairy: 'sparkle',
  // 3. shiny
  shiny: 'shiny', shine: 'shiny', shining: 'shiny', gleam: 'shiny',
  gold: 'shiny', golden: 'shiny', diamond: 'shiny', diamonds: 'shiny',
  glow: 'shiny', glowing: 'shiny', bright: 'shiny', sun: 'shiny',
  sunlight: 'shiny', light: 'shiny', crown: 'shiny', royal: 'shiny',
  // 4. fire
  fire: 'fire', fires: 'fire', burn: 'fire', burning: 'fire',
  burned: 'fire', flame: 'fire', flames: 'fire', hot: 'fire',
  heat: 'fire', blaze: 'fire', inferno: 'fire', wildfire: 'fire',
  // 5. ice
  ice: 'ice', icy: 'ice', cold: 'ice', freeze: 'ice',
  freezing: 'ice', frozen: 'ice', snow: 'ice', snowing: 'ice',
  winter: 'ice', chill: 'ice', frost: 'ice',
  // 6. electric
  electric: 'electric', electricity: 'electric', lightning: 'electric', thunder: 'electric',
  volt: 'electric', voltage: 'electric', shock: 'electric', zap: 'electric',
  wire: 'electric', sparks: 'electric',
  // 7. heartbeat (+ legacy 'love' for 'heart')
  heartbeat: 'heartbeat', pulse: 'heartbeat', pulsing: 'heartbeat', throb: 'heartbeat',
  beating: 'heartbeat', chest: 'heartbeat', alive: 'heartbeat', breath: 'heartbeat',
  breathe: 'heartbeat', breathing: 'heartbeat',
  love: 'love', loving: 'love', loved: 'love', heart: 'love',
  hearts: 'love', kiss: 'love', kisses: 'love', darling: 'love', baby: 'love',
  // 8. broken
  broken: 'broken', shatter: 'broken', shattered: 'broken', crack: 'broken',
  cracked: 'broken', split: 'broken', torn: 'broken', apart: 'broken',
  heartbreak: 'broken', fracture: 'broken',
  // 9. glitch (+ legacy 'impact' for 'boom')
  glitch: 'glitch', glitching: 'glitch', static: 'glitch', error: 'glitch',
  corrupt: 'glitch', virus: 'glitch', distort: 'glitch', distortion: 'glitch',
  boom: 'impact', crash: 'impact', shake: 'impact', shaking: 'impact',
  scream: 'impact', screaming: 'impact', crazy: 'impact', wild: 'impact',
  loud: 'impact', run: 'impact', running: 'impact', fast: 'impact',
  faster: 'impact', rush: 'impact', speed: 'impact',
  // 10. float (+ legacy 'water' for 'ocean')
  float: 'float', floating: 'float', drift: 'float', drifting: 'float',
  fly: 'float', flying: 'float', cloud: 'float', clouds: 'float',
  heaven: 'float', sky: 'float', wings: 'float', soar: 'float', levitate: 'float',
  dream: 'float', dreams: 'float', dreaming: 'float',
  ocean: 'water', wave: 'water', waves: 'water', water: 'water',
  waters: 'water', rain: 'water', raining: 'water', tears: 'water',
  tear: 'water', cry: 'water', crying: 'water', swim: 'water', swimming: 'water',
  // 11. fall
  fall: 'fall', falling: 'fall', fell: 'fall', drop: 'fall',
  dropping: 'fall', sink: 'fall', sinking: 'fall', down: 'fall',
  collapse: 'fall', gravity: 'fall',
  // 12. spin
  spin: 'spin', spinning: 'spin', dizzy: 'spin', around: 'spin',
  carousel: 'spin', orbit: 'spin', whirl: 'spin', spiral: 'spin',
  twist: 'spin', turn: 'spin', turning: 'spin',
  // 13. neon
  neon: 'neon', laser: 'neon', lasers: 'neon', club: 'neon',
  disco: 'neon', strobe: 'neon', flash: 'neon', flashing: 'neon',
  cyber: 'neon', ultraviolet: 'neon', night: 'neon',
  // 14. whisper (+ legacy 'ghost' for 'shadow')
  whisper: 'whisper', whispers: 'whisper', whispering: 'whisper', hush: 'whisper',
  quiet: 'whisper', quietly: 'whisper', silent: 'whisper', silence: 'whisper',
  secret: 'whisper', secrets: 'whisper', softly: 'whisper', murmur: 'whisper',
  echo: 'whisper', echoes: 'whisper', echoing: 'whisper',
  ghost: 'ghost', ghosts: 'ghost', fade: 'ghost', fading: 'ghost',
  faded: 'ghost', shadow: 'ghost', shadows: 'ghost', disappear: 'ghost', alone: 'ghost',
  // 15. time
  time: 'time', clock: 'time', midnight: 'time', forever: 'time',
  tick: 'time', ticking: 'time', wait: 'time', waiting: 'time',
  second: 'time', seconds: 'time', hour: 'time', hours: 'time',
  minute: 'time', minutes: 'time', moment: 'time', eternity: 'time',
  slow: 'time', slowly: 'time',
  // Multilingual & Hindi / Hinglish / Devanagari Magic Words
  rang: 'rainbow', kesariya: 'rainbow', rangeen: 'rainbow', 'रंग': 'rainbow', 'केसरिया': 'rainbow',
  taare: 'sparkle', sitare: 'sparkle', khushi: 'sparkle', 'तारे': 'sparkle', 'ख़ुशी': 'sparkle', 'खुशी': 'sparkle',
  aag: 'fire', junoon: 'fire', shola: 'fire', 'आग': 'fire', fuego: 'fire', '炎': 'fire', '불꽃': 'fire',
  pyaar: 'love', pyar: 'love', ishq: 'love', mohabbat: 'love', dil: 'love', jaan: 'love', piya: 'love',
  'प्यार': 'love', 'इश्क़': 'love', 'इश्क': 'love', 'दिल': 'love', amor: 'love', '사랑': 'love', '사랑해': 'love', '愛': 'love',
  dhadkan: 'heartbeat', 'धड़कन': 'heartbeat',
  gham: 'broken', dard: 'broken', toota: 'broken', judai: 'broken', 'ग़म': 'broken', 'दर्द': 'broken',
  baarish: 'water', barish: 'water', aansu: 'water', samandar: 'water', 'बारिश': 'water', 'आँसू': 'water', lluvia: 'water', '雨': 'water', '涙': 'water',
  raat: 'neon', chaand: 'neon', chand: 'neon', 'रात': 'neon', 'चाँद': 'neon', noche: 'neon', luna: 'neon',
  sapne: 'float', khwaab: 'float', 'सपने': 'float', '夢': 'float', '꿈': 'float',
  waqt: 'time', yaad: 'time', hamesha: 'time', 'याद': 'time', 'वक़्त': 'time', tiempo: 'time', '時間': 'time',
  bijli: 'electric', toofan: 'electric',
};

export function detectMagicWordEffect(word: string): MagicWordKind | null {
  if (!word || typeof word !== 'string') return null;
  const cleaned = word
    .normalize('NFC')
    .toLowerCase()
    .replace(/^[^\p{L}\p{N}']+|[^\p{L}\p{M}\p{N}']+$/gu, '');
  if (!cleaned) return null;
  const direct = MAGIC_WORD_MAP[cleaned];
  if (direct) return direct;
  const plain = cleaned.replace(/[^\p{L}\p{M}]/gu, '');
  return plain ? (MAGIC_WORD_MAP[plain] ?? null) : null;
}

// ---------------------------------------------------------------------------
// Smart iOS 18+ Tapback Selector
// ---------------------------------------------------------------------------

export function chooseSmartTapback(
  line: LyricLine | string,
  idx: number,
  side: 'left' | 'right',
  seed: number,
  translatedText?: string | null,
  romanizedText?: string | null
): TapbackKind | null {
  const rawText = (typeof line === 'string' ? line : line.text || '').trim();
  const combined = buildCombinedSemanticText(line, translatedText, romanizedText);
  if (!combined) return null;

  const transTrim = (
    translatedText ?? (typeof line === 'string' ? '' : line.translatedText || '')
  ).trim();

  if (rawText.endsWith('?') || rawText.endsWith('؟') || transTrim.endsWith('?')) return '?';
  if (rawText.endsWith('!') || transTrim.endsWith('!') || /\b(boom|crash|scream|loud|wild)\b/i.test(combined)) return '‼️';
  if (/\b(broken\s+heart|heartbreak|heartache|shattered|toota\s+dil|gham|dard|judaai|judai)\b/i.test(combined) || /(टूटा\s+दिल|ग़म|दर्द|जुदाई|이별)/u.test(combined)) return '💔';
  if (/\b(cry|crying|tears|sob|weeping|aansu|aansoo|rona|l[aá]grimas)\b/i.test(combined) || /(आँसू|आंसू|눈물|涙)/u.test(combined)) return '😭';
  if (/\b(mind\s+blown|crazy|insane|unbelievable)\b/i.test(combined)) return '🤯';
  if (/\b(fire|burn|burning|flames|blaze|aag|junoon|fuego)\b/i.test(combined) || /(आग|जुनून|炎|불꽃)/u.test(combined)) return '🔥';
  if (/\b(skull|dead|dying|kill)\b/i.test(combined)) return '💀';
  if (/\b(tearing\s+up|holding\s+back\s+tears|so\s+proud|khushi|muskaan)\b/i.test(combined) || /(ख़ुशी|खुशी|मुस्कान)/u.test(combined)) return '🥹';
  if (/\b(laugh|smile|haha|funny|joy|happy|hansi)\b/i.test(combined)) return '😂';
  if (/\b(electric|lightning|thunder|volt|shock|bijli|toofan)\b/i.test(combined) || /(तूफ़ान|雷)/u.test(combined)) return '⚡';
  if (/\b(watch|eyes|looking|stare|aankhein|aankhon|naina|nazar|ojos)\b/i.test(combined) || /(आँखें|आंखें|नैना|瞳)/u.test(combined)) return '👀';
  if (/\b(hold|hug|forever|together|care|dosti|dost|yaar|saath|humsafar)\b/i.test(combined) || /(दोस्त|दोस्ती|साथ)/u.test(combined)) return '🫶';
  if (/\b(love|heart|starlight|dream|kiss|darling|baby|pyaar|pyar|ishq|mohabbat|dil|dhadkan|jaan|piya|sanam|amor|coraz[oó]n)\b/i.test(combined) || /(प्यार|इश्क़|इश्क|मोहब्बत|दिल|धड़कन|사랑|愛|恋|心)/u.test(combined)) return '❤️';
  if (/\b(no|nah|wrong|hate|worst)\b/i.test(combined)) return '👎';
  if (/\b(yes|yeah|good|great|ready|steady|guide|right|true)\b/i.test(combined)) return '👍';

  const contextual = resolveContextualEmoji(combined, seed + idx * 13);
  if (contextual && (IOS18_TAPBACK_LIBRARY as readonly string[]).includes(contextual)) {
    return contextual;
  }

  if (side === 'left' && idx % 4 === 2) {
    const cycle: readonly TapbackKind[] = ['❤️', '👍', '😂', '✨', '🔥', '🥹', '🫶'];
    return cycle[(idx + seed) % cycle.length];
  }
  if (side === 'right' && idx % 5 === 3) {
    const cycle: readonly TapbackKind[] = ['❤️', '👍', '✨', '👀'];
    return cycle[(idx + seed) % cycle.length];
  }
  return null;
}

// ---------------------------------------------------------------------------
// Rich iOS Embed Card Detector
// ---------------------------------------------------------------------------

const MAPS_PLACE_REGEX =
  /\b(home|highway|bridge|ocean|hotel|new york|tokyo|la|l\.a\.|los angeles|downtown|street|city|harbor|harbour|road|avenue|boulevard|airport|station|beach|coast|bay|paris|london|mumbai|delhi|shehar|safar|manzil)\b/i;

const MISSED_CALL_REGEX = /\b(call me|phone|missed|facetime|dial|ring)\b/i;
const VOICE_MEMO_REGEX = /\b(voicemail|song|radio|listen|voice|audio|melody|record|geet|sangeet|dhun)\b/i;
const LINK_PHOTO_REGEX = /\b(link|website|picture|photo|polaroid|camera|snapshot|url|tasveer)\b/i;
const TIME_WEATHER_REGEX = /\b(midnight|3\s*am|rain|summer|winter|storm|snow|morning|sunset|sunrise|baarish|barish|saawan|raat|subah|shaam|mausam)\b/i;

function extractMatchedTitle(text: string, regex: RegExp, fallback: string): string {
  const match = regex.exec(text);
  if (!match || !match[1]) return fallback;
  const raw = match[1].trim();
  return raw
    .split(/\s+/)
    .map((part) => (part.length <= 2 ? part.toUpperCase() : part[0].toUpperCase() + part.slice(1).toLowerCase()))
    .join(' ');
}

export function detectLyricEmbedCard(
  text: string,
  translatedText?: string | null,
  romanizedText?: string | null
): LyricEmbedCard | null {
  const cleaned = buildCombinedSemanticText(text, translatedText, romanizedText);
  if (!cleaned) return null;

  if (MAPS_PLACE_REGEX.test(cleaned)) {
    const place = extractMatchedTitle(cleaned, MAPS_PLACE_REGEX, 'Marked Location');
    return {
      kind: 'maps',
      title: place,
      subtitle: 'Marked Location · 0.8 mi',
      badge: 'MAPS',
    };
  }

  if (MISSED_CALL_REGEX.test(cleaned)) {
    const isFaceTime = /\bfacetime\b/i.test(cleaned);
    return {
      kind: 'missedCall',
      title: isFaceTime ? 'Missed FaceTime Audio' : 'Missed Audio Call',
      subtitle: 'Tap to call back',
      badge: 'MISSED',
    };
  }

  if (VOICE_MEMO_REGEX.test(cleaned)) {
    const label = extractMatchedTitle(cleaned, VOICE_MEMO_REGEX, 'Voice Memo');
    return {
      kind: 'voiceMemo',
      title: `${label} · Audio Clip`,
      subtitle: '0:18',
      badge: 'AUDIO',
    };
  }

  if (LINK_PHOTO_REGEX.test(cleaned)) {
    const isPhoto = /\b(picture|photo|polaroid|camera|snapshot)\b/i.test(cleaned);
    return {
      kind: 'linkPreview',
      title: isPhoto ? 'Shared Memory Attachment' : 'Shared Link Preview',
      subtitle: cleaned.length > 42 ? `${cleaned.slice(0, 39)}...` : cleaned,
      domain: isPhoto ? 'photos.local' : 'waveform.audio',
      badge: isPhoto ? 'PHOTO' : 'LINK',
    };
  }

  if (TIME_WEATHER_REGEX.test(cleaned)) {
    const term = extractMatchedTitle(cleaned, TIME_WEATHER_REGEX, 'Tonight');
    return {
      kind: 'timeWeather',
      title: term,
      subtitle: /\b(rain|storm|snow)\b/i.test(cleaned) ? '62° · Showers' : 'Clear Night',
      badge: 'LIVE',
    };
  }

  return null;
}
