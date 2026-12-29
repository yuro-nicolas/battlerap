// Small Gemini client. Gemini opens public YouTube links itself, so no video or audio is
// ever downloaded here (YouTube's API policies don't allow that).
const base = () => process.env.GEMINI_API_BASE || 'https://generativelanguage.googleapis.com/v1beta';
// The free tier counts requests per model per day (20 for the main one), so work moves down these
// lists as models run out. Listening goes to the stronger models, plain text questions to the light ones.
const listOf = (value, fallback) => (value || fallback).split(',').map((m) => m.trim()).filter(Boolean);
const models = (video) => (video
  ? listOf(process.env.GEMINI_MODEL, 'gemini-3.8-flash,gemini-3.6-flash,gemini-3-flash-preview')
  : listOf(process.env.GEMINI_TEXT_MODEL, 'gemini-3.5-flash-lite,gemini-3.1-flash-lite'));
const usedUp = new Set(); // for this run: out of requests today, or not available to this key
let lastUsed = null;
/** The model that did the last listening, stored with each transcript. */
export const geminiModel = () => lastUsed ?? models(true)[0];
const ROUNDS = 5;

/** `stop`: the whole run should end (bad key, unknown model, quota used up), not just this battle. */
export class GeminiError extends Error {
  constructor(message, { stop = false, quota = false } = {}) {
    super(message);
    this.stop = stop;
    this.quota = quota; // out of free usage or overloaded: try again next run, not a fault
  }
}

// Battle rap is insults by design; the default filters would blank out ordinary verses.
const SAFETY = ['HARASSMENT', 'HATE_SPEECH', 'SEXUALLY_EXPLICIT', 'DANGEROUS_CONTENT']
  .map((c) => ({ category: `HARM_CATEGORY_${c}`, threshold: 'BLOCK_NONE' }));

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** Asks about seconds [start, end) of a YouTube video, or only about the prompt's text, and returns the parsed JSON answer. */
export async function askVideo({ videoId, start, end, prompt, schema }) {
  const body = JSON.stringify({
    contents: [{ role: 'user', parts: [
      ...(videoId ? [{ fileData: { fileUri: `https://www.youtube.com/watch?v=${videoId}` }, videoMetadata: { startOffset: `${start}s`, endOffset: `${end}s` } }] : []),
      { text: prompt },
    ] }],
    safetySettings: SAFETY,
    generationConfig: { responseMimeType: 'application/json', responseSchema: schema, mediaResolution: 'MEDIA_RESOLUTION_LOW', maxOutputTokens: 65536 },
  });
  const wait = Number(process.env.GEMINI_RETRY_MS ?? 20000);
  let problem = 'no model available';
  for (let round = 1; round <= ROUNDS; round += 1) {
    for (const model of models(Boolean(videoId))) {
      if (usedUp.has(model)) continue;
      let res;
      let data;
      try {
        res = await fetch(`${base()}/models/${model}:generateContent`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
          body,
          signal: AbortSignal.timeout(300_000),
        });
        data = await res.json().catch(() => ({}));
      } catch (err) {
        problem = `couldn't reach Gemini: ${err.message}`;
        continue;
      }
      if (res.ok) {
        if (videoId) lastUsed = model;
        const c = data.candidates?.[0];
        const text = (c?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? '').join('');
        const reason = c?.finishReason || data.promptFeedback?.blockReason || 'no answer';
        if (reason !== 'STOP') throw new GeminiError(`Gemini stopped early (${reason})`);
        try { return JSON.parse(text); } catch { throw new GeminiError('Gemini sent an answer that is not valid JSON'); }
      }
      const message = data.error?.message || `HTTP ${res.status}`;
      problem = `${model}: ${message.split('\n')[0]}`;
      if (res.status === 401 || /api key/i.test(message)) throw new GeminiError(`Gemini: ${message}`, { stop: true });
      if (res.status === 404 || (res.status === 429 && /per day|PerDay/i.test(JSON.stringify(data)))) {
        usedUp.add(model);
        console.log(`  ${model} ${res.status === 404 ? 'is not available' : 'has no requests left today'}`);
      } else if (res.status !== 429 && res.status < 500) throw new GeminiError(`Gemini: ${message}`);
    }
    if (models(Boolean(videoId)).every((m) => usedUp.has(m))) break;
    if (round < ROUNDS) await sleep(wait * round);
  }
  throw new GeminiError(`Gemini: ${problem}`, { stop: true, quota: true });
}
