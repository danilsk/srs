import { sync } from './drive.js';
import { generateAudio } from './llm.js';
import { prefs } from './prefs.js';
import { pcmToWav } from './util.js';

const urls = new Map();
const said = new Map();
const SAID_MAX = 60;
const SAVED = 'srs-said', SAVED_MAX = 500;
let el = null, unlocked = false, seq = 0;

export function urlFor(key, blob) {
  if (!urls.has(key)) urls.set(key, URL.createObjectURL(blob));
  return urls.get(key);
}

const player = () => (el ||= new Audio());

function play(url) {
  const a = player();
  a.pause();
  a.src = url;
  return a.play().catch(() => {});
}

// iOS lets an audio element play later without a tap only if a tap started it once.
function unlock() {
  if (unlocked) return;
  unlocked = true;
  const a = player();
  a.src = URL.createObjectURL(pcmToWav(new Uint8Array(3200), 16000));
  a.play().catch(() => {});
}

export async function playCard(card) {
  const n = ++seq;
  const blob = await sync.ensureAudio(card);
  if (!blob || n !== seq) return false;
  await play(urlFor(card.audio.key, blob));
  return true;
}

export function playBlob(blob) {
  ++seq;
  const url = URL.createObjectURL(blob);
  play(url);
  setTimeout(() => URL.revokeObjectURL(url), 60e3);
}

const sayKey = (deck, text) => [prefs.get('ttsModel'), deck.targetLang, deck.tts?.voice, deck.tts?.instructions, text].join('\n');
const savedBox = () => (globalThis.caches ? caches.open(SAVED).catch(() => null) : null);

async function savedUrl(k) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(k));
  return new URL('said/' + [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join(''), location.origin).href;
}

async function savedOrNew(deck, text, k) {
  const box = await savedBox();
  const url = box && await savedUrl(k);
  const hit = box && await box.match(url);
  if (hit) return hit.blob();
  const blob = await generateAudio(deck, text);
  if (box) {
    box.put(url, new Response(blob)).then(async () => {
      const keys = await box.keys();
      for (const r of keys.slice(0, Math.max(0, keys.length - SAVED_MAX))) await box.delete(r);
    }).catch(console.warn);
  }
  return blob;
}

export const forgetAllSentences = () => globalThis.caches?.delete(SAVED);

export async function forgetSentence(deck, text) {
  const k = sayKey(deck, text);
  said.get(k)?.then(URL.revokeObjectURL, () => {});
  said.delete(k);
  const box = await savedBox();
  if (box) await box.delete(await savedUrl(k));
}

export async function say(deck, text) {
  const n = ++seq;
  unlock();
  const k = sayKey(deck, text);
  if (!said.has(k)) {
    const p = savedOrNew(deck, text, k).then((blob) => URL.createObjectURL(blob));
    said.set(k, p);
    p.catch(() => said.delete(k));
    if (said.size > SAID_MAX) {
      const [old, url] = said.entries().next().value;
      said.delete(old);
      url.then(URL.revokeObjectURL, () => {});
    }
  }
  const url = await said.get(k);
  if (n === seq) await play(url);
}
