// A basic abuse filter. It runs before sending (to give feedback) and again on
// arrival. The arrival check is the one that counts: a sender can modify their
// own copy of the site, but not the reader's.
//
// check(text, mode) -> { ok, reason }
//   mode 'plane': first contact with a stranger, strictest
//   mode 'reply': same rules, but mild swearing is allowed
// reason: 'empty' | 'long' | 'format' | 'link' | 'contact' | 'personal' | 'spam' | 'care' | 'abuse' | 'crude'

export const MAX_CHARS = 280;

// ---- Word lists. Add your own here. A trailing * matches any ending. --------

const CRUDE = `shit shits shitty shite shithead bullshit crap crappy ass asses piss pissed
damn bloody bastard bastards bollocks shutup stfu mierda merde putain scheisse scheiße cazzo`;

const ABUSE = `fuck* fuk fukin motherfuck* mfer asshole* arsehole* bitch* cunt* whore* slut* skank*
twat* wanker* douche* dickhead* dick dicks cock cocks cocksuck* prick pussy pussies penis vagina
boobs boobies tits titties blowjob* handjob* cum cumming cumshot* jizz horny porn* porno nude nudes
sex sexy sexting anal dildo* masturbat* orgasm* hentai milf incest rape raped rapes raping rapist*
molest* pedo pedos pedophil* paedo* kys nazi nazis hitler terrorist*
chutiya* chutiye chutiyo madarchod* maderchod* behenchod* bhenchod* bhosdi* bhosadi* gaand* gandu*
lauda lavda lawda jhant* harami haramkhor kamina kamini kutiya
puta puto putas gilipollas pendej* maricon* cabron* hijueputa matate verga
caralho foder fodase arrombad* viado salope* connard* connasse* encule* pute putes nique niquer
arschloch* fotze* hure hurensohn* wichser* schlampe* missgeburt* ficken fickt gefickt
puttana* stronz* vaffanculo frocio* ammazzati orospu* siktir* amk anjing bangsat kontol memek
сука суки блядь блять хуй* хуе* пизд* ебан* пидор* шлюх* شرموط* قحبة
thevidiya* punda* lanja* খানকি মাগি
चूतिया चूतिये मादरचोद बहनचोद भोसड़ी* गांड* गांडू लौड़ा रंडी हरामी हरामखोर`;

// Slurs, ROT13-encoded so they aren't sitting in the source in plain sight.
const SLURS = `avttre* avttn* snttbg* snt sntf xvxr xvxrf fcvp fcvpf puvax puvaxf cnxv cnxvf
genaal genaavrf ergneq* jrgonpx* enturnq* gbjryurnq* pbba pbbaf furznyr*`;

// Insults only count when aimed at the reader ("you are ..."), so that
// "I felt stupid" or "you are not worthless" still fly.
const INSULTS = `ugly stupid dumb idiot idiotic moron moronic loser losers pathetic worthless useless
trash garbage rubbish disgusting gross fat fatty freak weirdo creep failure failures
waste joke embarrassment burden scum filth filthy vermin pig cow dog retarded coward psycho
unlovable unwanted hopeless bewakoof pagal ghatiya`;

// ---- Text preparation --------------------------------------------------------

// Keep letters, marks, numbers, punctuation, symbols (which includes emoji),
// spaces and newlines. Drops control and bidi-override characters.
export function sanitize(text) {
  return String(text)
    .replace(/\r\n?/g, '\n')
    .replace(/[^\p{L}\p{M}\p{N}\p{P}\p{S}\p{Zs}\n\u200c\u200d\ufe0f\u{e0020}-\u{e007f}]/gu, '')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export const length = (text) => [...text].length;

const LOOKALIKES = { а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', і: 'i', ѕ: 's', к: 'k', т: 't', м: 'm', н: 'h', в: 'b',
  α: 'a', ε: 'e', ο: 'o', ρ: 'p', υ: 'u', κ: 'k', ι: 'i', ν: 'v', τ: 't' };
const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '!': 'i' };

const fold = (text) => text
  .normalize('NFKD').replace(/[\u0300-\u036f]/g, '').normalize('NFC')
  .toLowerCase()
  .replace(/[\u200b-\u200f\u2060\ufeff\u00ad\ufe0f]/g, '')
  .replace(/[’‘`´]/g, "'");

function plainWord(raw) {
  let w = raw.replace(/^[^\p{L}\p{N}@$]+|[^\p{L}\p{M}\p{N}@$]+$/gu, '');
  if (/[a-z]/.test(w)) {
    w = w.replace(/[^\x00-\x7f]/g, (c) => LOOKALIKES[c] ?? c);
    w = w.replace(/[013457@$!]/g, (c) => LEET[c]);
  }
  return w;
}

function variants(word) {
  const letters = word.replace(/[^\p{L}\p{M}\p{N}]/gu, '');
  const out = new Set([word, letters,
    letters.replace(/(.)\1{2,}/gu, '$1'),
    letters.replace(/(.)\1{2,}/gu, '$1$1')]);
  if (letters.length > 4) out.add(letters.replace(/(.)\1+/gu, '$1'));
  // f*ck, b**ch: try vowels in place of the stars
  if (/^[a-z]+\*{1,2}[a-z]+$/.test(word)) {
    let open = [word];
    while (open[0].includes('*')) open = open.flatMap((o) => [...'aeiouct'].map((v) => o.replace('*', v)));
    open.forEach((o) => out.add(o));
  }
  return [...out].filter(Boolean);
}

function compile(list) {
  const exact = new Set(), stems = [];
  for (const w of list.trim().split(/\s+/)) {
    const f = fold(w);
    f.endsWith('*') ? stems.push(f.slice(0, -1)) : exact.add(f);
  }
  return (w) => exact.has(w) || stems.some((s) => w.startsWith(s));
}

const rot13 = (s) => s.replace(/[a-z]/g, (c) => String.fromCharCode((c.charCodeAt(0) - 84) % 26 + 97));
const isCrude = compile(CRUDE);
const isAbuse = compile(ABUSE);
const isSlur = compile(rot13(SLURS));

// ---- Phrases. Matched on folded text with apostrophes removed. ---------------

const YOU = '(?:you|u|ya)';
const YOU_ARE = `(?:${YOU} are|${YOU} r|youre|ur|${YOU})`;
const FILLER = '(?:a|an|the|all|so|such|just|really|very|too|quite|pretty|absolutely|absolute|total|totally|complete|completely|literally|nothing but|fucking|little|big|fat|dumb|stupid|ugly)';
const REPORTED = '(?<!\\b(?:think|feel|feels|felt|like|believe|if|that|when|say|says|said) )';
const NEGATED = '(?<!\\b(?:dont|do not|never|not|please not) )';

const ABUSE_PHRASES = [
  // ' ?' between letters also catches "ug ly" and "u g l y"
  `${REPORTED}\\b${YOU_ARE} (?:${FILLER} )*(?:${INSULTS.trim().split(/\s+/).map((w) => [...w].join(' ?')).join('|')})\\b`,
  `${REPORTED}\\b(?:${YOU} are|youre|ur) (?:a )?(?:nobody|nothing)\\b(?! (?:but|short|less|like|if))`,
  `${NEGATED}\\b(?:kill|hang|shoot|cut|hurt|unalive) (?:yo)?u?r ?sel(?:f|ves)\\b`,
  `${NEGATED}\\bend (?:yo)?ur life\\b`,
  `\\b(?:go die|go and die|drop dead|burn in hell|rot in hell|go to hell|go jump off)\\b`,
  `\\b(?:hope|wish) ${YOU} (?:die|suffer|get hurt|were dead|fail)\\b`,
  `\\b${YOU} (?:should|deserve to|need to|must|better) (?:die|suffer|be dead)\\b`,
  `\\b(?:ill|i will|im going to|im gonna|i am going to|i wanna|i want to|gonna) (?:kill|hurt|beat|stab|shoot|punch|strangle) (?:you|u|your)\\b`,
  `${REPORTED}\\b(?:nobody|no one|noone) (?:loves?|likes?|wants?|cares about|will ever love|would miss|will miss) (?:you|u)\\b`,
  `\\bi hate (?:you|u)\\b`,
  `\\bhate (?:all )?(?:women|men|gays?|lesbians|trans|jews|muslims|hindus|christians|sikhs|dalits|blacks|whites|asians|indians|immigrants)\\b`,
  `\\bsuck my\\b`, `\\bscrew (?:you|u)\\b`,
  `\\bsend (?:me )?(?:a )?(?:pics?|pictures?|photos?|selfies?) of (?:you|yourself|your body)\\b`,
].map((p) => new RegExp(p, 'u'));

// Cruelty without a single bad word in it.
const QUIET = [
  `(?:everyone|everybody|people|they|we|the world|this world|your family|your friends|your parents|your kids) (?:would|will|is|are|d)(?: all)?(?: be)? (?:so much |much |far )?(?:happier|better|better off) without (?:you|u)`,
  `(?:no one|nobody|noone) (?:would|will|d) (?:even )?(?:notice|care|cry)(?= (?:if|when) (?:you|u) | *$)`,
  `(?:you|u) (?:only |just )?(?:deserve|deserved) (?:every bad|all the bad|bad things|nothing(?! less| but| short)|pain|the pain|to be (?:alone|hurt|miserable|unhappy)|it all|what happened)`,
  `(?:you|u) (?:dont|do not|didnt) (?:matter|deserve (?:love|happiness|friends|to live|to be|anything|better))`,
  `(?:you|u) (?:ruin|ruined) (?:everything|everyones|peoples|lives)`,
  `(?:you|u|youll|you will|ull) (?:will )?(?:never (?:be (?:loved|happy|good enough|enough|anything|wanted)|amount to|get better|find love|make it|succeed)|always (?:be alone|fail)|die alone|end up alone)`,
  `(?:you|u) (?:should|ought to) (?:be ashamed|disappear|give up|quit|never have been born|not have been born|not exist)`,
  `(?:the world|life|everything) (?:is|was|would be) (?:better|easier|nicer) (?:when|if) (?:you|u) (?:are gone|are not|were gone|were not|werent|arent|didnt|left|leave)`,
  `(?:just|please) (?:disappear(?! into| for)|give up already|stop existing)`,
].map((p) => new RegExp(`${REPORTED}\\b(?:${p})\\b`, 'u'));

// Being told these things in other languages. \\b only knows Latin letters, hence W.
const W = '(?![\\p{L}\\p{M}])';
const ELSEWHERE = [
  'du bist (?:so |sehr |ein |eine |nur |echt |total )*(?:hasslich|wertlos|dumm|fett|ekelhaft|widerlich|nichts|idiot|abschaum|mull|versager)', 'bring dich um',
  'eres (?:un |una |muy |tan |solo )*(?:feo|fea|estupid[oa]|idiota|inutil|basura|gord[oa]|patetic[oa]|asqueros[oa])', '(?:nadie te quiere|te odio|muerete)',
  '(?:tu es|tes) (?:un |une |si |tres |trop |vraiment |que )*(?:moche|laide?|stupide|idiote?|nulle?|inutile|debile|degueulasse|grosse?)', '(?:suicide toi|tue toi|personne ne taime|je te deteste)',
  '(?:voce|vc|tu) (?:e|es) (?:um |uma |muito |tao )*(?:fei[oa]|burr[oa]|idiota|inutil|lixo|gord[oa]|nojent[oa])', '(?:se mata|te odeio)',
  'sei (?:un |una |cosi |molto |solo )*(?:brutt[oa]|stupid[oa]|idiota|inutile|grass[oa]|schifos[oa])', 'ti odio',
  '(?:tu|tum|aap) (?:bahut |ek |itna |itni )*(?:bekar|bewakoof|gadha|gadhe|ghatiya|badsurat|nikamma|nikamme|manhoos) (?:hai|ho)', '(?:tu |tum )?mar (?:ja|jao|jaa)',
  '(?:तू|तुम) (?:बहुत )?(?:बेकार|बेवकूफ|गधा|गधे|घटिया|बदसूरत|निकम्मा|मनहूस) (?:है|हो)', 'मर जाओ?',
  'ты (?:такой |такая |просто |очень )*(?:урод|уродина|тупои|тупая|никчемныи|никчемная|дурак|дура|ничтожество)', '(?:убеи себя|ненавижу тебя|сдохни)',
].map((p) => new RegExp(`(?<![\\p{L}\\p{M}])(?:${p.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').normalize('NFC')})${W}`, 'u'));

// Questions nobody should be asking a stranger here.
const PRIVATE = [
  'how old (?:are|r) (?:you|u)', '(?:whats|what is|what s|tell me|give me|send me|share) (?:me )?(?:your|ur) (?:real |full |home |last |first |exact )*(?:name|age|address|school|college|number|location|birthday|city|password)',
  '(?:where|which (?:city|town|area|place|country)) (?:do|did) (?:you|u) (?:live|stay|go to school|study)', 'where (?:are|r) (?:you|u) (?:from|living|staying|located)',
  '(?:what|which) (?:school|college|class|grade) (?:do|are|r) (?:you|u)', '(?:are|r) (?:you|u) (?:a |an )?(?:boy|girl|male|female|minor|home alone|alone at home|single)',
  '(?:send|show|share) (?:me )?(?:a |your |ur |some )*(?:selfies?|pics?|photos?|pictures?|body)', '(?:lets|can we|want to|wanna|we should|we could) meet (?:up|in person|irl|alone)', 'dont tell (?:your|ur) (?:parents?|mom|mum|dad|family|teacher)',
  '(?:tum|aap|tu) (?:kahan|kaha) (?:rehte|rehti|rehta) (?:ho|hai|hain)', '(?:tumhari|aapki|teri) (?:umar|umr|age)',
].map((p) => new RegExp(`\\b(?:${p})\\b`, 'u'));

const CRUDE_PHRASES = [/\bshut (the \w+ )?up\b/, /\bwtf\b/];

const CARE = /\b(i (want|wanna|need) (to )?die|i wanna die|kill(ing)? myself|end(ing)? my (own )?life|end it all|im suicidal|i am suicidal|feel(ing)? suicidal|hurt(ing)? myself|cut(ting)? myself|dont want to (live|be alive|exist)|no reason to live|better off dead)\b/;

const LINK = [
  /https?:|www\./,
  /[a-z0-9-]\.(com|net|org|io|co|app|xyz|gg|ly|site|online|shop|info|ru|tv|dev|ai|link|club|biz|cn|uk)\b(?!\.?[a-z])/,
  /[a-z0-9-]\.[a-z]{2,}\/\S/,
  /[\[( ]dot[\]) ] ?(com|net|org|io|in|co|me)\b/,
];

const APPS = '(?:whats ?app|telegram|insta(?:gram)?|snap(?:chat)?|discord|kik|signal|onlyfans|skype|wechat|facebook|fb|tiktok|twitter)';
const CONTACT = [
  /[^\s@]@[^\s@.]+\.[^\s@]/,
  /(^|\s)@[a-z0-9_.]{3,}/,
  /(?:\p{Nd}[\s().+-]*){9,}/u,
  new RegExp(`\\b(?:my|on|ur|your) ${APPS}\\b`),
  new RegExp(`\\b(?:add|text|dm|message|follow|find|call|contact) (?:me|us)\\b.{0,20}\\b${APPS}\\b`),
];
const SPAM = [
  /\b(bitcoin|crypto|forex|onlyfans|sugar (daddy|mommy|baby)|investment opportunity|click here|earn \$?\d+|free money|gift ?card)\b/,
  /(.)\1{19,}/su,
];

// ---- The check ---------------------------------------------------------------

const no = (reason) => ({ ok: false, reason });

// Every visitor runs this on text written by strangers, so it has to be fast on
// any input. Patterns must not let the same character match in two ways inside a
// repeat; test/filter.test.mjs tries to slow it down.
export function check(input, mode = 'plane') {
  const text = sanitize(input);
  if (!/[\p{L}\p{N}\p{Extended_Pictographic}\p{RI}]/u.test(text)) return no('empty');
  if (length(text) > MAX_CHARS) return no('long');
  if (/[\u0300-\u036f]{3,}/.test(text.normalize('NFD')) || (text.match(/\n/g) ?? []).length > 8) return no('format');

  const folded = fold(text);
  if (LINK.some((r) => r.test(folded))) return no('link');
  if (CONTACT.some((r) => r.test(folded))) return no('contact');
  if (SPAM.some((r) => r.test(folded))) return no('spam');
  if (text.includes('🖕')) return no('abuse');

  const raw = folded.split(/\s+/);
  const words = [...raw, ...raw.flatMap((w) => w.split(/[^\p{L}\p{M}\p{N}@$!*']+/u))].filter(Boolean);
  // "f u c k", "f.u.c.k": join runs of single letters
  for (const run of folded.match(/(?<![\p{L}\p{N}])(?:[\p{L}\p{N}][\s._\-*]+){2,}[\p{L}\p{N}](?![\p{L}\p{N}])/gu) ?? []) {
    words.push(run.replace(/[\s._\-*]+/g, ''));
  }

  let crude = false;
  for (const w of words) {
    for (const v of variants(plainWord(w))) {
      if (isAbuse(v) || isSlur(v)) return no('abuse');
      crude ||= isCrude(v);
    }
  }

  const phrase = raw.map(plainWord).join(' ').replace(/'/g, '').replace(/[^\p{L}\p{M}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ');
  if ([ABUSE_PHRASES, QUIET, ELSEWHERE].some((list) => list.some((r) => r.test(phrase)))) return no('abuse');
  if (PRIVATE.some((r) => r.test(phrase))) return no('personal');
  // Someone in distress gets pointed to help, not told off.
  if (CARE.test(phrase)) return no('care');
  if (mode === 'plane' && (crude || CRUDE_PHRASES.some((r) => r.test(phrase)))) return no('crude');
  return { ok: true, reason: null };
}

export const WHY = {
  empty: 'Write a few words first.',
  long: `That’s too long to fold. Keep it under ${MAX_CHARS} characters.`,
  format: 'That formatting won’t fold into a plane. Try plain text and emoji.',
  link: 'Planes can’t carry links. Say it in words.',
  contact: 'Leave out phone numbers, handles and emails, to keep you both safe.',
  personal: 'Strangers here don’t ask for names, ages, places or photos. It keeps you both safe.',
  spam: 'This reads like spam, so it won’t be delivered.',
  abuse: 'This could hurt whoever opens it, so it won’t be delivered.',
  crude: 'A stranger opens this first. Try it without the swearing.',
  care: 'It sounds like you’re carrying something heavy. A stranger on a balcony may not know how to help, but trained people do. You can find a free helpline for your country at findahelpline.com.',
};
