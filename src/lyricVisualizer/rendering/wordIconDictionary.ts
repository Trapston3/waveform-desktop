// src/lyricVisualizer/rendering/wordIconDictionary.ts
// Zero-allocation SF-Symbol-inspired monochrome geometric vector icon dictionary
// for Canvas2D kinetic lyric visualizers (120+ keyword & phrase mappings).

export type WordIconId =
  | 'hourglass'
  | 'clock'
  | 'heart'
  | 'brokenHeart'
  | 'fire'
  | 'moon'
  | 'sun'
  | 'rain'
  | 'star'
  | 'plane'
  | 'car'
  | 'money'
  | 'home'
  | 'phone'
  | 'music'
  | 'eye'
  | 'ghost'
  | 'crown'
  | 'skull'
  | 'lightning'
  | 'wave'
  | 'rose'
  | 'key'
  | 'lock'
  | 'world'
  | 'wings'
  | 'diamond'
  | 'rocket'
  | 'train'
  | 'bike'
  | 'ship'
  | 'glass'
  | 'butterfly'
  | 'mic'
  | 'headphones'
  | 'compass'
  | 'pin'
  | 'cloud'
  | 'snowflake'
  | 'camera'
  | 'book'
  | 'bell'
  | 'trophy'
  | 'shield'
  | 'infinity'
  | 'sparkle';

const PHRASE_ICON_RULES: readonly { readonly re: RegExp; readonly id: WordIconId }[] = [
  { re: /\b(broken\s+heart|heart\s*break|heart\s*ache)\b/i, id: 'brokenHeart' },
  { re: /\b(wait\s+a\s+(?:sec|second|minute)|one\s+minute|another\s+minute)\b/i, id: 'clock' },
  { re: /\b(running\s+out\s+of\s+time|out\s+of\s+time|pass(?:ing)?\s+time)\b/i, id: 'hourglass' },
  { re: /\b(late\s+night|after\s+midnight|full\s+moon|3\s*am)\b/i, id: 'moon' },
  { re: /\b(private\s+jet|paper\s+plane|first\s+class)\b/i, id: 'plane' },
  { re: /\b(raise\s+a\s+glass|champagne\s+toast|cheers\s+to)\b/i, id: 'glass' },
  { re: /\b(outer\s+space|blast\s+off)\b/i, id: 'rocket' },
  { re: /\b(midnight\s+train|subway\s+train)\b/i, id: 'train' },
  { re: /\b(shooting\s+star|falling\s+star)\b/i, id: 'star' },
];

const WORD_ICON_ENTRIES: readonly [string, WordIconId][] = [
  // Hourglass / waiting / patience (5)
  ['wait', 'hourglass'], ['waiting', 'hourglass'], ['waited', 'hourglass'], ['patience', 'hourglass'], ['sand', 'hourglass'],
  // Clock / minutes / time (11)
  ['time', 'clock'], ['minute', 'clock'], ['minutes', 'clock'], ['hour', 'clock'], ['hours', 'clock'],
  ['clock', 'clock'], ['second', 'clock'], ['alarm', 'clock'], ['tonight', 'clock'],
  ['slow', 'hourglass'], ['slowly', 'hourglass'],
  // Heart / love (8)
  ['heart', 'heart'], ['hearts', 'heart'], ['love', 'heart'], ['loved', 'heart'],
  ['loving', 'heart'], ['lover', 'heart'], ['kiss', 'heart'], ['forever', 'heart'],
  // Broken heart (7)
  ['broken', 'brokenHeart'], ['break', 'brokenHeart'], ['broke', 'brokenHeart'],
  ['heartbreak', 'brokenHeart'], ['shattered', 'brokenHeart'], ['crash', 'brokenHeart'],
  ['boom', 'sparkle'],
  // Fire / heat (7)
  ['fire', 'fire'], ['burn', 'fire'], ['burning', 'fire'], ['flame', 'fire'],
  ['flames', 'fire'], ['blaze', 'fire'], ['hot', 'fire'],
  // Moon / night (8)
  ['moon', 'moon'], ['moonlight', 'moon'], ['night', 'moon'], ['midnight', 'moon'],
  ['dark', 'moon'], ['sleep', 'moon'], ['dream', 'cloud'], ['dreams', 'cloud'],
  // Sun / day (6)
  ['sun', 'sun'], ['sunlight', 'sun'], ['sunshine', 'sun'], ['day', 'sun'],
  ['morning', 'sun'], ['sunrise', 'sun'],
  // Rain / tears (6)
  ['rain', 'rain'], ['raining', 'rain'], ['cry', 'rain'], ['crying', 'rain'],
  ['tears', 'rain'], ['storm', 'rain'],
  // Star / shine (6)
  ['star', 'star'], ['stars', 'star'], ['shine', 'star'], ['shining', 'star'], ['constellation', 'star'],
  ['fall', 'star'],
  // Sparkle / magic (5)
  ['sparkle', 'sparkle'], ['magic', 'sparkle'], ['glitter', 'sparkle'], ['glow', 'sparkle'], ['flash', 'sparkle'],
  // Plane / fly (4)
  ['plane', 'plane'], ['flight', 'plane'], ['airport', 'plane'], ['fly', 'plane'],
  // Car / drive (5)
  ['car', 'car'], ['drive', 'car'], ['driving', 'car'], ['highway', 'car'], ['road', 'car'],
  // Money / pay (8)
  ['money', 'money'], ['cash', 'money'], ['dollar', 'money'], ['dollars', 'money'],
  ['pay', 'money'], ['rich', 'money'], ['gold', 'money'], ['spend', 'money'],
  // Home (4)
  ['home', 'home'], ['house', 'home'], ['room', 'home'], ['door', 'home'],
  // Phone / call (6)
  ['phone', 'phone'], ['call', 'phone'], ['calling', 'phone'], ['ring', 'phone'], ['text', 'phone'], ['message', 'phone'],
  // Music / song (7)
  ['music', 'music'], ['song', 'music'], ['melody', 'music'], ['rhythm', 'music'], ['dance', 'music'], ['sing', 'music'],
  ['scream', 'mic'],
  // Eye / see (5)
  ['eye', 'eye'], ['eyes', 'eye'], ['see', 'eye'], ['look', 'eye'], ['watch', 'eye'],
  // Ghost (3)
  ['ghost', 'ghost'], ['phantom', 'ghost'], ['haunt', 'ghost'],
  // Crown / royal (4)
  ['crown', 'crown'], ['king', 'crown'], ['queen', 'crown'], ['royal', 'crown'],
  // Skull / danger (3)
  ['skull', 'skull'], ['dead', 'skull'], ['die', 'skull'],
  // Lightning / electric / speed (9)
  ['lightning', 'lightning'], ['thunder', 'lightning'], ['electric', 'lightning'], ['shock', 'lightning'], ['energy', 'lightning'],
  ['glitch', 'lightning'], ['run', 'rocket'], ['fast', 'rocket'],
  // Wave / ocean / echo (6)
  ['wave', 'wave'], ['waves', 'wave'], ['ocean', 'wave'], ['sea', 'wave'], ['water', 'wave'], ['echo', 'wave'],
  // Rose / flower (4)
  ['rose', 'rose'], ['roses', 'rose'], ['flower', 'rose'], ['bloom', 'rose'],
  // Key / unlock (2)
  ['key', 'key'], ['keys', 'key'],
  // Lock (3)
  ['lock', 'lock'], ['locked', 'lock'], ['secret', 'lock'],
  // World / earth (4)
  ['world', 'world'], ['earth', 'world'], ['planet', 'world'], ['city', 'world'],
  // Wings / angel (4)
  ['wings', 'wings'], ['angel', 'wings'], ['heaven', 'wings'], ['sky', 'wings'],
  // Diamond (4)
  ['diamond', 'diamond'], ['diamonds', 'diamond'], ['crystal', 'diamond'], ['ice', 'diamond'],
  // Rocket / space (3)
  ['rocket', 'rocket'], ['space', 'rocket'], ['orbit', 'rocket'],
  // Train / bike / ship (6)
  ['train', 'train'], ['subway', 'train'], ['bike', 'bike'], ['ride', 'bike'], ['ship', 'ship'], ['boat', 'ship'],
  // Glass / toast (3)
  ['glass', 'glass'], ['champagne', 'glass'], ['drink', 'glass'],
  // Butterfly (2)
  ['butterfly', 'butterfly'], ['butterflies', 'butterfly'],
  // Mic / headphones (5)
  ['mic', 'mic'], ['voice', 'mic'], ['whisper', 'mic'], ['headphones', 'headphones'], ['stereo', 'headphones'],
  // Compass / pin / travel (4)
  ['lost', 'compass'], ['direction', 'compass'], ['street', 'pin'], ['map', 'pin'],
  // Cloud / snow (5)
  ['cloud', 'cloud'], ['clouds', 'cloud'], ['snow', 'snowflake'], ['cold', 'snowflake'], ['freeze', 'snowflake'],
  // Camera / book / bell / trophy / shield / infinity (7)
  ['camera', 'camera'], ['picture', 'camera'], ['story', 'book'], ['bell', 'bell'],
  ['win', 'trophy'], ['safe', 'shield'], ['always', 'infinity'],

  // Multilingual & Hindi / Hinglish (Latin) semantic dictionary
  ['pyaar', 'heart'], ['pyar', 'heart'], ['ishq', 'heart'], ['mohabbat', 'heart'], ['mohobat', 'heart'],
  ['dil', 'heart'], ['dhadkan', 'heart'], ['jaan', 'heart'], ['jaanu', 'heart'], ['piya', 'heart'],
  ['sanam', 'heart'], ['saajan', 'heart'], ['sajna', 'heart'], ['sajni', 'heart'], ['maahi', 'heart'],
  ['mahi', 'heart'], ['chahat', 'heart'], ['chaahat', 'heart'], ['aashiqui', 'heart'], ['mehboob', 'heart'],
  ['dilbar', 'heart'], ['prem', 'heart'], ['dosti', 'heart'], ['dost', 'heart'], ['yaar', 'heart'],
  ['yaara', 'heart'], ['saath', 'heart'], ['sath', 'heart'], ['saathi', 'heart'], ['humsafar', 'heart'],
  ['raat', 'moon'], ['raatein', 'moon'], ['raataan', 'moon'], ['chaand', 'moon'], ['chand', 'moon'],
  ['chaandni', 'moon'], ['chandni', 'moon'], ['channa', 'moon'], ['andhera', 'moon'], ['neend', 'moon'],
  ['taare', 'star'], ['taara', 'star'], ['sitare', 'star'], ['sitaare', 'star'], ['roshni', 'star'],
  ['baarish', 'rain'], ['barish', 'rain'], ['saawan', 'rain'], ['sawan', 'rain'], ['aansu', 'rain'],
  ['aansoo', 'rain'], ['rona', 'rain'], ['baadal', 'cloud'], ['badal', 'cloud'],
  ['aankhein', 'eye'], ['aankhen', 'eye'], ['aankhon', 'eye'], ['aankh', 'eye'], ['naina', 'eye'],
  ['nain', 'eye'], ['nazar', 'eye'], ['nazrein', 'eye'],
  ['khuda', 'wings'], ['rab', 'wings'], ['rabba', 'wings'], ['dua', 'wings'], ['ibadat', 'wings'],
  ['jannat', 'wings'], ['aasman', 'wings'], ['aasmaan', 'wings'],
  ['safar', 'compass'], ['raasta', 'compass'], ['raaste', 'compass'], ['manzil', 'compass'], ['raah', 'compass'],
  ['khushi', 'sparkle'], ['khushiyan', 'sparkle'], ['muskaan', 'sparkle'], ['hasi', 'sparkle'],
  ['hansi', 'sparkle'], ['rang', 'sparkle'], ['kesariya', 'sparkle'], ['rangeen', 'sparkle'],
  ['gham', 'brokenHeart'], ['gum', 'brokenHeart'], ['dard', 'brokenHeart'], ['judaai', 'brokenHeart'],
  ['judai', 'brokenHeart'], ['tanhai', 'brokenHeart'], ['tanhaai', 'brokenHeart'], ['toota', 'brokenHeart'],
  ['toote', 'brokenHeart'], ['zakhm', 'brokenHeart'],
  ['yaad', 'clock'], ['yaadein', 'clock'], ['waqt', 'clock'], ['lamhe', 'clock'], ['lamha', 'clock'],
  ['pal', 'clock'], ['intezaar', 'hourglass'], ['intezar', 'hourglass'],
  ['sapne', 'cloud'], ['sapna', 'cloud'], ['sapno', 'cloud'], ['sapnon', 'cloud'], ['khwaab', 'cloud'], ['khwab', 'cloud'],
  ['zindagi', 'world'], ['jindagi', 'world'], ['duniya', 'world'], ['jahaan', 'world'], ['jahan', 'world'],
  ['aag', 'fire'], ['shola', 'fire'], ['junoon', 'fire'], ['tadap', 'fire'],
  ['hawa', 'wave'], ['hawaa', 'wave'], ['toofan', 'wave'], ['tufaan', 'wave'], ['samandar', 'wave'],
  ['dariya', 'wave'], ['nadi', 'wave'], ['lehrein', 'wave'], ['paani', 'wave'], ['pani', 'wave'],
  ['geet', 'music'], ['gaana', 'music'], ['sangeet', 'music'], ['dhun', 'music'], ['sur', 'music'],
  ['taal', 'music'], ['shayar', 'music'], ['shayari', 'music'],
  ['dhoop', 'sun'], ['suraj', 'sun'], ['sooraj', 'sun'], ['savera', 'sun'], ['subah', 'sun'], ['shaam', 'sun'],
  ['phool', 'rose'], ['gulab', 'rose'], ['gulaab', 'rose'], ['bahaar', 'rose'],
  ['raja', 'crown'], ['rani', 'crown'], ['badshah', 'crown'], ['taaj', 'crown'],
  ['bijli', 'lightning'], ['ghar', 'home'], ['shehar', 'home'], ['hamesha', 'infinity'], ['sada', 'infinity'],
  ['kahaani', 'book'], ['kahani', 'book'], ['kitaab', 'book'], ['tasveer', 'camera'],
  ['raaz', 'lock'], ['titli', 'butterfly'], ['heera', 'diamond'],

  // Devanagari Hindi semantic dictionary (both nukta and plain variants)
  ['प्यार', 'heart'], ['इश्क़', 'heart'], ['इश्क', 'heart'], ['मोहब्बत', 'heart'], ['दिल', 'heart'],
  ['धड़कन', 'heart'], ['जान', 'heart'], ['पिया', 'heart'], ['सनम', 'heart'], ['दोस्त', 'heart'],
  ['दोस्ती', 'heart'], ['साथ', 'heart'], ['यार', 'heart'], ['चाहत', 'heart'], ['प्रेम', 'heart'],
  ['रात', 'moon'], ['चाँद', 'moon'], ['चांद', 'moon'], ['चाँदनी', 'moon'], ['अँधेरा', 'moon'], ['नींद', 'moon'],
  ['तारे', 'star'], ['तारा', 'star'], ['सितारे', 'star'], ['रोशनी', 'star'],
  ['बारिश', 'rain'], ['सावन', 'rain'], ['आँसू', 'rain'], ['आंसू', 'rain'], ['बादल', 'cloud'],
  ['आँखें', 'eye'], ['आंखें', 'eye'], ['आँखों', 'eye'], ['नैना', 'eye'], ['नैन', 'eye'], ['नज़र', 'eye'], ['नजर', 'eye'],
  ['ख़ुदा', 'wings'], ['खुदा', 'wings'], ['रब', 'wings'], ['दुआ', 'wings'], ['आसमान', 'wings'], ['जन्नत', 'wings'],
  ['सफर', 'compass'], ['सफ़र', 'compass'], ['रास्ता', 'compass'], ['मंज़िल', 'compass'], ['मंजिल', 'compass'],
  ['ख़ुशी', 'sparkle'], ['खुशी', 'sparkle'], ['रंग', 'sparkle'], ['केसरिया', 'sparkle'], ['मुस्कान', 'sparkle'],
  ['ग़म', 'brokenHeart'], ['गम', 'brokenHeart'], ['दर्द', 'brokenHeart'], ['जुदाई', 'brokenHeart'],
  ['तन्हाई', 'brokenHeart'], ['टूटा', 'brokenHeart'],
  ['याद', 'clock'], ['यादें', 'clock'], ['वक़्त', 'clock'], ['वक्त', 'clock'], ['लम्हे', 'clock'], ['पल', 'clock'],
  ['इंतज़ार', 'hourglass'], ['इंतजार', 'hourglass'],
  ['सपने', 'cloud'], ['सपना', 'cloud'], ['ख़्वाब', 'cloud'], ['ख्वाब', 'cloud'],
  ['ज़िन्दगी', 'world'], ['जिन्दगी', 'world'], ['ज़िंदगी', 'world'], ['जिंदगी', 'world'],
  ['दुनिया', 'world'], ['जहाँ', 'world'], ['जहान', 'world'],
  ['आग', 'fire'], ['जुनून', 'fire'], ['शोला', 'fire'],
  ['हवा', 'wave'], ['तूफ़ान', 'wave'], ['तूफान', 'wave'], ['समंदर', 'wave'], ['दरिया', 'wave'], ['लहरें', 'wave'],
  ['गीत', 'music'], ['गाना', 'music'], ['संगीत', 'music'], ['धुन', 'music'], ['सुर', 'music'],
  ['सूरज', 'sun'], ['धूप', 'sun'], ['सुबह', 'sun'], ['सवेरा', 'sun'], ['शाम', 'sun'],
  ['फूल', 'rose'], ['गुलाब', 'rose'], ['बहार', 'rose'],
  ['राजा', 'crown'], ['रानी', 'crown'], ['ताज', 'crown'],
  ['घर', 'home'], ['शहर', 'home'], ['हमेशा', 'infinity'], ['सदा', 'infinity'],
  ['कहानी', 'book'], ['किताब', 'book'],

  // Spanish / French / Korean / Japanese / Arabic semantic dictionary
  ['amor', 'heart'], ['corazón', 'heart'], ['corazon', 'heart'], ['beso', 'heart'],
  ['noche', 'moon'], ['luna', 'moon'], ['estrella', 'star'], ['estrellas', 'star'],
  ['sol', 'sun'], ['lluvia', 'rain'], ['lágrimas', 'rain'], ['lagrimas', 'rain'],
  ['fuego', 'fire'], ['mar', 'wave'], ['olas', 'wave'], ['sueño', 'cloud'], ['sueños', 'cloud'], ['sueno', 'cloud'],
  ['tiempo', 'clock'], ['vida', 'world'], ['mundo', 'world'], ['ojos', 'eye'],
  ['música', 'music'], ['musica', 'music'], ['canción', 'music'], ['cancion', 'music'],
  ['casa', 'home'], ['flores', 'rose'], ['rosa', 'rose'], ['dolor', 'brokenHeart'], ['roto', 'brokenHeart'],
  ['cielo', 'wings'], ['alas', 'wings'], ['corona', 'crown'], ['rey', 'crown'], ['reina', 'crown'],
  ['diamante', 'diamond'], ['viento', 'wave'], ['camino', 'compass'], ['siempre', 'infinity'],
  ['amour', 'heart'], ['coeur', 'heart'], ['cœur', 'heart'], ['nuit', 'moon'], ['lune', 'moon'],
  ['étoile', 'star'], ['etoile', 'star'], ['soleil', 'sun'], ['pluie', 'rain'], ['larmes', 'rain'],
  ['feu', 'fire'], ['mer', 'wave'], ['rêve', 'cloud'], ['reve', 'cloud'], ['temps', 'clock'], ['yeux', 'eye'],
  ['사랑', 'heart'], ['사랑해', 'heart'], ['마음', 'heart'], ['심장', 'heart'],
  ['밤', 'moon'], ['달', 'moon'], ['달빛', 'moon'], ['별', 'star'], ['별빛', 'star'],
  ['비', 'rain'], ['눈물', 'rain'], ['불', 'fire'], ['불꽃', 'fire'],
  ['바다', 'wave'], ['파도', 'wave'], ['꿈', 'cloud'], ['시간', 'clock'], ['눈', 'eye'],
  ['노래', 'music'], ['음악', 'music'], ['집', 'home'], ['꽃', 'rose'], ['장미', 'rose'],
  ['하늘', 'wings'], ['날개', 'wings'], ['왕관', 'crown'], ['다이아몬드', 'diamond'],
  ['바람', 'wave'], ['길', 'compass'], ['영원', 'infinity'], ['이별', 'brokenHeart'],
  ['愛', 'heart'], ['恋', 'heart'], ['心', 'heart'], ['愛してる', 'heart'], ['好き', 'heart'],
  ['夜', 'moon'], ['月', 'moon'], ['星', 'star'], ['星空', 'star'],
  ['雨', 'rain'], ['涙', 'rain'], ['炎', 'fire'], ['火', 'fire'],
  ['海', 'wave'], ['波', 'wave'], ['夢', 'cloud'], ['時間', 'clock'], ['時', 'clock'],
  ['永遠', 'infinity'], ['目', 'eye'], ['瞳', 'eye'], ['歌', 'music'], ['音', 'music'],
  ['花', 'rose'], ['桜', 'rose'], ['空', 'wings'], ['翼', 'wings'], ['太陽', 'sun'],
  ['光', 'sparkle'], ['風', 'wave'], ['世界', 'world'], ['旅', 'compass'], ['家', 'home'], ['雪', 'snowflake'],
  ['حب', 'heart'], ['حبيبي', 'heart'], ['قلب', 'heart'], ['قلبي', 'heart'],
  ['ليل', 'moon'], ['قمر', 'moon'], ['نجوم', 'star'], ['مطر', 'rain'], ['دموع', 'rain'],
  ['نار', 'fire'], ['بحر', 'wave'], ['حلم', 'cloud'], ['وقت', 'clock'], ['عيون', 'eye'],
];

const WORD_ICON_MAP = new Map<string, WordIconId>(
  WORD_ICON_ENTRIES.map(([k, v]) => [k.normalize('NFC').toLowerCase(), v])
);
export const WORD_ICON_COUNT = WORD_ICON_MAP.size;

export function normalizeWordToken(raw: string): string {
  return (raw || '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{M}\p{N}]+$/gu, '')
    .trim();
}

export function resolveWordIcon(
  word: string,
  lineText?: string,
  translatedText?: string
): WordIconId | null {
  const token = normalizeWordToken(word);
  if (!token) return null;

  const direct = WORD_ICON_MAP.get(token);
  if (direct) {
    const contextText = [lineText, translatedText].filter(Boolean).join(' ');
    if (contextText) {
      for (let i = 0; i < PHRASE_ICON_RULES.length; i++) {
        const rule = PHRASE_ICON_RULES[i];
        const m = rule.re.exec(contextText);
        if (m && m[0].toLowerCase().includes(token)) {
          return rule.id;
        }
      }
    }
    return direct;
  }

  return null;
}

/**
 * Resolves a representative WordIconId from combined original + translated + romanized line text.
 */
export function resolveLineIconFromText(
  lineText?: string,
  translatedText?: string,
  romanizedText?: string
): WordIconId | null {
  const combined = [lineText, translatedText, romanizedText]
    .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    .join(' ');
  if (!combined) return null;

  for (let i = 0; i < PHRASE_ICON_RULES.length; i++) {
    if (PHRASE_ICON_RULES[i].re.test(combined)) {
      return PHRASE_ICON_RULES[i].id;
    }
  }

  const tokens = combined.split(/\s+/);
  for (let i = 0; i < tokens.length; i++) {
    const tok = normalizeWordToken(tokens[i]);
    if (!tok) continue;
    const hit = WORD_ICON_MAP.get(tok);
    if (hit) return hit;
  }

  return null;
}

/**
 * Draws a crisp SF-Symbol-inspired monochrome geometric vector icon centered at (cx, cy).
 * Zero allocations; uses caller's Canvas2D context directly.
 */
export function drawWordIcon(
  ctx: CanvasRenderingContext2D,
  iconId: WordIconId,
  cx: number,
  cy: number,
  size: number,
  color: string,
  scalePop = 1.0
): void {
  const r = Math.max(4, size * 0.46);
  const pop = Number.isFinite(scalePop) && scalePop > 0 ? scalePop : 1.0;

  ctx.save();
  ctx.translate(cx, cy);
  if (pop !== 1.0) ctx.scale(pop, pop);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = Math.max(1.4, size * 0.095);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  switch (iconId) {
    case 'hourglass': {
      ctx.beginPath();
      ctx.moveTo(-r * 0.7, -r * 0.9);
      ctx.lineTo(r * 0.7, -r * 0.9);
      ctx.moveTo(-r * 0.55, -r * 0.9);
      ctx.lineTo(r * 0.55, r * 0.9);
      ctx.moveTo(r * 0.55, -r * 0.9);
      ctx.lineTo(-r * 0.55, r * 0.9);
      ctx.moveTo(-r * 0.7, r * 0.9);
      ctx.lineTo(r * 0.7, r * 0.9);
      ctx.stroke();
      break;
    }
    case 'clock': {
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.92, 0, Math.PI * 2);
      ctx.moveTo(0, -r * 0.55);
      ctx.lineTo(0, 0);
      ctx.lineTo(r * 0.42, r * 0.2);
      ctx.stroke();
      break;
    }
    case 'heart': {
      ctx.beginPath();
      ctx.moveTo(0, r * 0.85);
      ctx.bezierCurveTo(-r * 1.1, r * 0.15, -r * 1.0, -r * 0.85, 0, -r * 0.25);
      ctx.bezierCurveTo(r * 1.0, -r * 0.85, r * 1.1, r * 0.15, 0, r * 0.85);
      ctx.fill();
      break;
    }
    case 'brokenHeart': {
      ctx.beginPath();
      ctx.moveTo(0, r * 0.85);
      ctx.bezierCurveTo(-r * 1.1, r * 0.15, -r * 1.0, -r * 0.85, 0, -r * 0.25);
      ctx.bezierCurveTo(r * 1.0, -r * 0.85, r * 1.1, r * 0.15, 0, r * 0.85);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.25);
      ctx.lineTo(-r * 0.18, r * 0.08);
      ctx.lineTo(r * 0.18, r * 0.34);
      ctx.lineTo(0, r * 0.82);
      ctx.stroke();
      break;
    }
    case 'fire': {
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.95);
      ctx.bezierCurveTo(r * 0.75, -r * 0.2, r * 0.8, r * 0.85, 0, r * 0.92);
      ctx.bezierCurveTo(-r * 0.85, r * 0.85, -r * 0.75, -r * 0.15, -r * 0.15, -r * 0.45);
      ctx.quadraticCurveTo(-r * 0.1, -r * 0.8, 0, -r * 0.95);
      ctx.stroke();
      break;
    }
    case 'moon': {
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.86, Math.PI * 0.35, Math.PI * 1.75);
      ctx.quadraticCurveTo(-r * 0.2, -r * 0.15, Math.cos(Math.PI * 0.35) * r * 0.86, Math.sin(Math.PI * 0.35) * r * 0.86);
      ctx.stroke();
      break;
    }
    case 'sun': {
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.45, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        ctx.moveTo(Math.cos(a) * r * 0.68, Math.sin(a) * r * 0.68);
        ctx.lineTo(Math.cos(a) * r * 0.96, Math.sin(a) * r * 0.96);
      }
      ctx.stroke();
      break;
    }
    case 'rain': {
      ctx.beginPath();
      ctx.arc(-r * 0.25, -r * 0.12, r * 0.38, Math.PI * 0.85, Math.PI * 1.95);
      ctx.arc(r * 0.22, -r * 0.18, r * 0.44, Math.PI * 1.15, Math.PI * 0.15);
      ctx.closePath();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-r * 0.35, r * 0.45);
      ctx.lineTo(-r * 0.5, r * 0.88);
      ctx.moveTo(r * 0.05, r * 0.45);
      ctx.lineTo(-r * 0.1, r * 0.88);
      ctx.moveTo(r * 0.42, r * 0.45);
      ctx.lineTo(r * 0.28, r * 0.88);
      ctx.stroke();
      break;
    }
    case 'star':
    case 'sparkle': {
      const spikes = iconId === 'sparkle' ? 4 : 5;
      const innerR = iconId === 'sparkle' ? r * 0.3 : r * 0.42;
      ctx.beginPath();
      for (let i = 0; i < spikes * 2; i++) {
        const rad = i % 2 === 0 ? r * 0.96 : innerR;
        const a = (i / (spikes * 2)) * Math.PI * 2 - Math.PI * 0.5;
        if (i === 0) ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
        else ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
      }
      ctx.closePath();
      ctx.stroke();
      break;
    }
    case 'lightning': {
      ctx.beginPath();
      ctx.moveTo(r * 0.15, -r * 0.95);
      ctx.lineTo(-r * 0.48, r * 0.05);
      ctx.lineTo(r * 0.05, r * 0.05);
      ctx.lineTo(-r * 0.18, r * 0.95);
      ctx.lineTo(r * 0.52, -r * 0.1);
      ctx.lineTo(0, -r * 0.1);
      ctx.closePath();
      ctx.stroke();
      break;
    }
    case 'music': {
      ctx.beginPath();
      ctx.arc(-r * 0.4, r * 0.55, r * 0.26, 0, Math.PI * 2);
      ctx.arc(r * 0.42, r * 0.4, r * 0.26, 0, Math.PI * 2);
      ctx.moveTo(-r * 0.14, r * 0.52);
      ctx.lineTo(-r * 0.14, -r * 0.68);
      ctx.lineTo(r * 0.68, -r * 0.84);
      ctx.lineTo(r * 0.68, r * 0.38);
      ctx.stroke();
      break;
    }
    case 'diamond': {
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.95);
      ctx.lineTo(r * 0.82, 0);
      ctx.lineTo(0, r * 0.95);
      ctx.lineTo(-r * 0.82, 0);
      ctx.closePath();
      ctx.stroke();
      break;
    }
    case 'wave': {
      ctx.beginPath();
      ctx.moveTo(-r * 0.9, -r * 0.18);
      ctx.bezierCurveTo(-r * 0.3, -r * 0.72, r * 0.3, r * 0.35, r * 0.9, -r * 0.18);
      ctx.moveTo(-r * 0.9, r * 0.36);
      ctx.bezierCurveTo(-r * 0.3, -r * 0.18, r * 0.3, r * 0.88, r * 0.9, r * 0.36);
      ctx.stroke();
      break;
    }
    case 'crown': {
      ctx.beginPath();
      ctx.moveTo(-r * 0.85, r * 0.58);
      ctx.lineTo(-r * 0.85, -r * 0.42);
      ctx.lineTo(-r * 0.35, r * 0.12);
      ctx.lineTo(0, -r * 0.68);
      ctx.lineTo(r * 0.35, r * 0.12);
      ctx.lineTo(r * 0.85, -r * 0.42);
      ctx.lineTo(r * 0.85, r * 0.58);
      ctx.closePath();
      ctx.stroke();
      break;
    }
    case 'eye': {
      ctx.beginPath();
      ctx.moveTo(-r * 0.96, 0);
      ctx.quadraticCurveTo(0, -r * 0.78, r * 0.96, 0);
      ctx.quadraticCurveTo(0, r * 0.78, -r * 0.96, 0);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.3, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'money': {
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.9, 0, Math.PI * 2);
      ctx.moveTo(0, -r * 0.55);
      ctx.lineTo(0, r * 0.55);
      ctx.moveTo(r * 0.28, -r * 0.28);
      ctx.bezierCurveTo(-r * 0.42, -r * 0.48, -r * 0.38, 0, 0, 0);
      ctx.bezierCurveTo(r * 0.42, 0, r * 0.42, r * 0.48, -r * 0.28, r * 0.28);
      ctx.stroke();
      break;
    }
    case 'home': {
      ctx.beginPath();
      ctx.moveTo(-r * 0.9, r * 0.05);
      ctx.lineTo(0, -r * 0.82);
      ctx.lineTo(r * 0.9, r * 0.05);
      ctx.moveTo(-r * 0.64, -r * 0.15);
      ctx.lineTo(-r * 0.64, r * 0.82);
      ctx.lineTo(r * 0.64, r * 0.82);
      ctx.lineTo(r * 0.64, -r * 0.15);
      ctx.stroke();
      break;
    }
    case 'plane':
    case 'rocket': {
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.95);
      ctx.lineTo(r * 0.78, r * 0.52);
      ctx.lineTo(0, r * 0.24);
      ctx.lineTo(-r * 0.78, r * 0.52);
      ctx.closePath();
      ctx.stroke();
      break;
    }
    case 'car':
    case 'train':
    case 'bike':
    case 'ship': {
      ctx.beginPath();
      ctx.roundRect?.(-r * 0.85, -r * 0.35, r * 1.7, r * 0.8, r * 0.25);
      if (!ctx.roundRect) ctx.rect(-r * 0.85, -r * 0.35, r * 1.7, r * 0.8);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(-r * 0.45, r * 0.62, r * 0.22, 0, Math.PI * 2);
      ctx.arc(r * 0.45, r * 0.62, r * 0.22, 0, Math.PI * 2);
      ctx.stroke();
      break;
    }
    case 'phone': {
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(-r * 0.5, -r * 0.9, r, r * 1.8, r * 0.2);
      else ctx.rect(-r * 0.5, -r * 0.9, r, r * 1.8);
      ctx.moveTo(-r * 0.16, r * 0.64);
      ctx.lineTo(r * 0.16, r * 0.64);
      ctx.stroke();
      break;
    }
    case 'pin':
    case 'compass': {
      ctx.beginPath();
      ctx.arc(0, -r * 0.2, r * 0.55, Math.PI * 0.85, Math.PI * 2.15);
      ctx.lineTo(0, r * 0.92);
      ctx.closePath();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, -r * 0.2, r * 0.18, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'lock':
    case 'key': {
      ctx.beginPath();
      ctx.arc(0, -r * 0.32, r * 0.42, Math.PI, 0);
      ctx.stroke();
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(-r * 0.65, -r * 0.05, r * 1.3, r * 0.92, r * 0.2);
      else ctx.rect(-r * 0.65, -r * 0.05, r * 1.3, r * 0.92);
      ctx.stroke();
      break;
    }
    case 'world':
    case 'infinity': {
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.86, 0, Math.PI * 2);
      ctx.moveTo(-r * 0.86, 0);
      ctx.lineTo(r * 0.86, 0);
      ctx.moveTo(0, -r * 0.86);
      ctx.bezierCurveTo(-r * 0.48, -r * 0.3, -r * 0.48, r * 0.3, 0, r * 0.86);
      ctx.moveTo(0, -r * 0.86);
      ctx.bezierCurveTo(r * 0.48, -r * 0.3, r * 0.48, r * 0.3, 0, r * 0.86);
      ctx.stroke();
      break;
    }
    default: {
      // Crisp geometric badge for remaining semantic symbols
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.78, 0, Math.PI * 2);
      ctx.moveTo(-r * 0.32, 0);
      ctx.lineTo(r * 0.32, 0);
      ctx.moveTo(0, -r * 0.32);
      ctx.lineTo(0, r * 0.32);
      ctx.stroke();
      break;
    }
  }

  ctx.restore();
}

export type SemanticWordFxKind =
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
  | 'love'
  | 'impact'
  | 'water'
  | 'ghost';

/**
 * Draws a tasteful pop-animated inline word icon beside/above a lyric word.
 * Zero allocations; uses caller's Canvas2D context directly.
 */
export function drawInlineWordIconPop(
  ctx: CanvasRenderingContext2D,
  iconId: WordIconId,
  wx: number,
  wy: number,
  wordW: number,
  wordH: number,
  color: string,
  wordProgress: number,
  isActive: boolean,
  reduceMotion: boolean
): void {
  const iconSize = Math.max(12, Math.min(24, Math.round(wordH * 0.56)));
  const p = wordProgress < 0 ? 0 : wordProgress > 1 ? 1 : wordProgress;
  let pop = 1.0;
  if (isActive && !reduceMotion) {
    const u = Math.min(1, p * 2.2);
    const s = 1 - u;
    pop = 0.72 + 0.42 * (1 - s * s * s);
  }
  const cx = wx + wordW * 0.5;
  const cy = wy - iconSize * 0.62;
  drawWordIcon(ctx, iconId, cx, cy, iconSize, color, pop);
}

/**
 * Zero-GC theme-authentic semantic micro-animations around active lyric words.
 */
export function drawSemanticWordMicroFx(
  ctx: CanvasRenderingContext2D,
  kind: SemanticWordFxKind,
  wx: number,
  wy: number,
  wordW: number,
  wordH: number,
  timeSeconds: number,
  accentPrimary: string,
  accentSecondary: string,
  motionScale: number
): void {
  if (motionScale <= 0) return;
  const w = Math.max(14, wordW);
  const h = Math.max(14, wordH);
  const t = timeSeconds || 0;

  ctx.save();
  if (kind === 'fire') {
    for (let i = 0; i < 3; i++) {
      const cyc = (t * (1.5 + i * 0.35) + i * 0.33) % 1;
      const px = wx + w * (0.18 + i * 0.32) + Math.sin(t * 7 + i * 2) * 3;
      const py = wy + h * 0.15 - cyc * 14;
      ctx.globalAlpha = (1 - cyc) * 0.85;
      ctx.fillStyle = i % 2 === 0 ? '#fde047' : '#fb923c';
      ctx.beginPath();
      ctx.arc(px, py, Math.max(1, (1 - cyc) * 2.6), 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (kind === 'ice') {
    ctx.strokeStyle = '#bae6fd';
    ctx.lineWidth = 1.3;
    ctx.globalAlpha = 0.75;
    for (let i = 0; i < 2; i++) {
      const cx = wx + (i === 0 ? 4 : w - 4);
      const cy = wy + h * (i === 0 ? 0.15 : 0.75);
      const r = 4.5 + Math.sin(t * 4 + i) * 1.2;
      ctx.beginPath();
      ctx.moveTo(cx - r, cy);
      ctx.lineTo(cx + r, cy);
      ctx.moveTo(cx, cy - r);
      ctx.lineTo(cx, cy + r);
      ctx.stroke();
    }
  } else if (kind === 'electric') {
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.5;
    ctx.globalAlpha = 0.88;
    const jx = Math.sin(t * 32) * 3;
    ctx.beginPath();
    ctx.moveTo(wx - 4, wy + h * 0.45);
    ctx.lineTo(wx + w * 0.3, wy - 4 + jx);
    ctx.lineTo(wx + w * 0.65, wy + h + 3 - jx);
    ctx.lineTo(wx + w + 4, wy + h * 0.4);
    ctx.stroke();
  } else if (kind === 'broken') {
    ctx.strokeStyle = '#fda4af';
    ctx.lineWidth = 1.4;
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.moveTo(wx + w * 0.42, wy - 2);
    ctx.lineTo(wx + w * 0.52, wy + h * 0.48);
    ctx.lineTo(wx + w * 0.4, wy + h + 2);
    ctx.stroke();
  } else if (kind === 'water') {
    ctx.strokeStyle = '#7dd3fc';
    ctx.lineWidth = 1.3;
    for (let i = 0; i < 3; i++) {
      const cyc = (t * 1.7 + i * 0.34) % 1;
      const rx = wx + w * (0.2 + i * 0.3);
      const ry = wy - 4 + cyc * (h + 12);
      ctx.globalAlpha = (1 - cyc) * 0.78;
      ctx.beginPath();
      ctx.moveTo(rx, ry);
      ctx.lineTo(rx - 2, ry + 6);
      ctx.stroke();
    }
  } else if (kind === 'shiny' || kind === 'sparkle' || kind === 'rainbow') {
    ctx.fillStyle = kind === 'shiny' ? '#fde047' : accentSecondary;
    for (let i = 0; i < 2; i++) {
      const pulse = 0.4 + 0.6 * Math.abs(Math.sin(t * 5.4 + i * 2.1));
      const sx = wx + (i === 0 ? -3 : w + 3);
      const sy = wy + (i === 0 ? 2 : h - 4);
      const r = 4.2 * pulse;
      ctx.globalAlpha = 0.85 * pulse;
      ctx.beginPath();
      ctx.moveTo(sx, sy - r);
      ctx.lineTo(sx + r * 0.35, sy);
      ctx.lineTo(sx, sy + r);
      ctx.lineTo(sx - r * 0.35, sy);
      ctx.closePath();
      ctx.fill();
    }
  } else if (kind === 'love' || kind === 'heartbeat') {
    const pulse = (t * 2.1) % 1;
    ctx.strokeStyle = accentPrimary;
    ctx.lineWidth = 1.4;
    ctx.globalAlpha = (1 - pulse) * 0.65;
    ctx.beginPath();
    ctx.ellipse(wx + w * 0.5, wy + h * 0.5, w * 0.56 + pulse * 10, h * 0.58 + pulse * 6, 0, 0, Math.PI * 2);
    ctx.stroke();
  } else if (kind === 'impact' || kind === 'glitch') {
    ctx.strokeStyle = accentSecondary;
    ctx.lineWidth = 1.5;
    ctx.globalAlpha = 0.72;
    const off = Math.sin(t * 36) * 2.5;
    ctx.beginPath();
    ctx.moveTo(wx - 6 + off, wy + 2);
    ctx.lineTo(wx - 2 + off, wy + h * 0.5);
    ctx.moveTo(wx + w + 6 - off, wy + 2);
    ctx.lineTo(wx + w + 2 - off, wy + h * 0.5);
    ctx.stroke();
  } else if (kind === 'time') {
    ctx.strokeStyle = accentPrimary;
    ctx.lineWidth = 1.3;
    ctx.globalAlpha = 0.68;
    const ang = (t * 3.0) % (Math.PI * 2);
    ctx.beginPath();
    ctx.arc(wx + w + 8, wy + h * 0.5, 5, ang, ang + Math.PI * 1.25);
    ctx.stroke();
  } else {
    // float / fall / spin / neon / whisper / ghost: crisp soft underline aura
    ctx.strokeStyle = accentPrimary;
    ctx.lineWidth = 1.4;
    ctx.globalAlpha = 0.55 + 0.25 * Math.sin(t * 4);
    ctx.beginPath();
    ctx.moveTo(wx, wy + h + 2);
    ctx.lineTo(wx + w, wy + h + 2);
    ctx.stroke();
  }
  ctx.restore();
}
