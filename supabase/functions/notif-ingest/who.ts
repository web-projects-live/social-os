// "Who to @": which group chat messages are worth John @'ing someone about, and a friendly
// opener he can paste. Patterns only, no AI call (free, no tokens). Tuned on real Radiate event
// chat messages (Dec 2026): people write short, lowercase, with "like and hey me", "$50", "GA".
// Messages about drugs or substances are filtered out before this runs (see SUBSTANCES in index.ts).

export type WhoKind = "solo" | "new" | "going" | "afters" | "hosting" | "selling" | "buying";
export type WhoHit = { kind: WhoKind; why: string; opener: string };

const TIX = String.raw`(?:tix|tixs|tickets?|ga'?s?|vip'?s?|passe?s?|wristbands?|day ?passes?|3 ?days?|2 ?days?)`;
const re = (s: string) => new RegExp(s, "i");

const SOLO = re(String.raw`\b(going|rolling|pulling up|heading|coming|flying|driving) (solo|alone|by myself|on my own)\b|\bsolo (rave|raving|raver|this|tonight|to)\b|\bi'?m solo\b|\bno ?one to go with\b|\bnobody to go with\b|\bdon'?t (really )?know anyone\b|\b(my )?(friends?|crew|group|squad|people) (bailed|flaked|dipped|backed out|can'?t (go|make it)|ditched me)\b|\b(looking for|need|want|find) (some )?(people|friends|a group|a crew|a squad|rave (fam|buddies|buddy|friends|family)|buddies|a buddy|someone|somebody|ppl) (to|2) (go|roll|rave|link|hang|meet|pull up|kick it|vibe)\b|\b(rave|festival|fest) (buddy|buddies|bestie|fam) wanted\b|\banyone (want|wanna|trying) (to )?(link|meet|meet up|link up|go together|roll together|hang|kick it|vibe)\b|\b(link|meet) up (with|at) (anyone|someone|people)\b|\badd me\b.{0,20}\b(friends?|crew|squad)\b`);
const NEW = re(String.raw`\bnew (here|to (the )?(scene|raving|edm|florida|fl|orlando|tampa|miami|jax|this|the area|town|the state))\b|\bjust moved (to|here|down)\b|\bmy first (rave|festival|fest|show|edm|time)\b|\bfirst (rave|festival|fest) ever\b|\bfirst time (at|going|raving|in florida|in fl)\b|\btesting the waters for (florida|fl)\b|\bnot from (here|florida|fl)\b|\bcoming (down )?from out of (state|town)\b`);
const GOING = re(String.raw`\b(who(?:'?s| is| here is| all| else is)?|anyone|any1|anybody|y'?all|who here)\b[^.?!\n]{0,25}\b(going|headed|hitting|pulling up|coming|attending|rolling through|gonna be at|be at)\b`);
const AFTERS = re(String.raw`\b(afters|after ?party|after ?parties|afterparty|after-?hours|pre-?game|pregame|pregaming|pre-?gaming|pre ?party|kickback|kick back|house ?part(y|ies)|tailgate|tailgating)\b|\bwhat'?s (the move|everyone doing|good) (after|tonight|later)\b|\bwhere'?s (the|everyone)( going)? (party|after|move)\b`);
const HOSTING = re(String.raw`\b(i'?m|we'?re|i am|we are|gonna be|will be) (throwing|hosting|having) (an? |the |some )?(afters|after ?party|kickback|kick back|house ?party|party|pregame|pre-?game)\b|\b(afters|after ?party|kickback|pregame|pre-?game|party) (at|@) (my|our) (place|crib|spot|house|apt|apartment|airbnb|room|hotel)\b|\b(my|our) (place|crib|spot|house|airbnb|room) (after|afterwards|for afters)\b`);
const SELL_VERB = re(String.raw`\b(selling|sell(ing)? my|for sale|wts|fs|giving away|got (an? )?(extra|spare)|have (an? )?(extra|spare)|extra|spare|available|left|still have)\b`);
const BUY = re(String.raw`\b(looking for|lf|iso|in search of|need(ing)?|buying|want(ing)? to buy|tryna (buy|get|cop)|anyone (selling|got|have|has)|who'?s selling|still looking|if (you'?re |ur |anyone'?s? |anyone is |any1 )?selling|hey me if)\b`);
const TIXRE = re(String.raw`\b${TIX}\b`);
const PRICE = /\$\s?\d{2,4}\b|\b\d{2,4}\s?(\$|bucks|dollars|each|ea|a piece|apiece|obo)\b|\bfor \d{2,4}\b|\bface( value)?\b|\bat cost\b/i;
const COUNT_TIX = re(String.raw`\b\d+\s?x?\s?${TIX}\b`);
const HEY_ME = /\b(like (and|&|n) hey( me)?|hey me|super hey me|lmk|dm me|message me)\b/i;
const OFFER = re(String.raw`\banyone (want|need|wanna buy|interested in)\b[^.?!]{0,25}\b${TIX}\b`);
const PARKING_ONLY = /\bparking\b/i;

// "Cyclops Cove Official Chat" -> "Cyclops Cove"; "12/31 ETERNAL NYE" -> "ETERNAL NYE"
export function eventName(chat: string): string {
  return chat.replace(/^\s*\d{1,2}\/\d{1,2}(\/\d{2,4})?\s+/, "").replace(/\s*(official\s+)?(group\s+)?chat\s*$/i, "").trim() || chat;
}

// The show someone asked about: "Who here is going to Forbidden Kingdom I super excited" -> "Forbidden Kingdom"
function goingTo(t: string): string | null {
  const m = t.match(/\b(?:going|headed|heading|pulling up|coming) to ((?:[A-Z0-9][\w'&.]*\s?){1,5})/);
  if (!m) return null;
  return m[1].replace(/\s+(I|Im|I'm|And|Or|This|Tonight|Tomorrow)\s*$/, "").trim() || null;
}

// Someone who was hunting a ticket says they got one: their "needs a ticket" row is done.
export const GOT_TICKET = /\b(bought|got|found|copped|scored|grabbed) (mine|one|it|a (ticket|pass|ga|tix)|my (ticket|pass|ga|tix))\b|\bappreciate the (ticket|tix|pass)\b/i;

const first = (s: string) => s.trim().split(/\s+/)[0] || s;
const CREW = "everydroplive.com/crew";

export function whoFor(msg: string, sender: string, chat: string, about: string | null): WhoHit[] {
  const t = msg.replace(/[‘’′]/g, "'").replace(/\s+/g, " ").trim();
  if (t.length < 6) return [];
  const n = first(sender);
  const ev = eventName(chat);
  const out: WhoHit[] = [];

  if (SOLO.test(t)) {
    out.push({ kind: "solo", why: "going solo or looking for people to go with",
      opener: `Hey ${n}! Saw you're looking for people to roll with at ${ev}. I run everydrop, a crew of Florida ravers who link up at shows. Come meet everyone: ${CREW}` });
  }
  if (NEW.test(t)) {
    out.push({ kind: "new", why: "new to raving or to the Florida scene",
      opener: `Welcome to the Florida scene ${n}! I run everydrop, a crew of FL ravers who meet up at shows and look out for each other. Come link with us: ${CREW}` });
  }
  if (!out.length && GOING.test(t) && /\?|going to [A-Z]|excited|hype|who here/i.test(t) && !TIXRE.test(t)) {
    const show = (about ?? goingTo(t) ?? ev).replace(/\s*\([^)]*\)/g, "").trim();
    out.push({ kind: "going", why: `asking who's going to ${show}`,
      opener: `Hey ${n}! Saw you asking who's going to ${show}. I run everydrop, a Florida rave crew that links up at shows. Come meet the crew: ${CREW}` });
  }
  if (HOSTING.test(t)) {
    out.push({ kind: "hosting", why: "mentioned throwing afters, a pregame or a house party",
      opener: `Hey ${n}! Your afters sounds like a vibe. I run everydrop, a Florida rave crew. Cool if I let the crew know about it?` });
  } else if (AFTERS.test(t)) {
    out.push({ kind: "afters", why: "talking afters, a pregame or a house party",
      opener: `Hey ${n}! Saw you talking afters. I run everydrop, a Florida rave crew, and we share afters and meetups in our crew app: ${CREW}` });
  }

  // Tickets: sellers (cheap passes feed the $0 raving posts) and people still hunting one.
  const tix = TIXRE.test(t) || COUNT_TIX.test(t);
  const parkingOnly = PARKING_ONLY.test(t) && !/\b(ga|vip|tix|tickets?|wristbands?)\b/i.test(t);
  if (!parkingOnly) {
    const buying = BUY.test(t) && (tix || /\bselling\b/i.test(t)) && !/^\s*selling\b/i.test(t);
    const selling = !buying && tix && (SELL_VERB.test(t) || PRICE.test(t) || HEY_ME.test(t) || COUNT_TIX.test(t) || OFFER.test(t));
    if (selling) {
      const price = t.match(/\$\s?\d{2,4}(\s?(each|ea|a piece|apiece)\b)?|\bfor \d{2,4}(\s?(each|ea|a piece|apiece)\b)?|\b\d{2,4}\s?(each|ea|a piece|apiece)\b/i)?.[0];
      const p = price ? price.replace(/^for\s*/i, "").replace(/^(?!\$)/, "$").replace(/\$\s+/, "$") : "";
      out.push({ kind: "selling", why: `selling tickets${p ? ` (${p})` : ""}, for your $0 raving posts`,
        opener: `Hey ${n}! Love seeing fair prices in here, that's real PLUR 🙌 I run everydrop, a Florida rave crew that shares cheap tix and meetups. Come through: ${CREW}` });
    } else if (buying) {
      out.push({ kind: "buying", why: "still looking for a ticket",
        opener: `Hey ${n}! Did you find one? A few people in here are selling, worth a hey. I run everydrop, a Florida rave crew where we share cheap tix and meetups: ${CREW}` });
    }
  }
  return out;
}
