// Small Gemini client. Gemini opens public YouTube links itself, so no video or audio is
// ever downloaded here (YouTube's API policies don't allow that).
const base = () => process.env.GEMINI_API_BASE || 'https://generativelanguage.googleapis.com/v1beta';
// The first model is preferred; the next one steps in while it's overloaded.
const models = () => (process.env.GEMINI_MODEL || 'gemini-3.8-flash,gemini-3.5-flash').split(',').map((m) => m.trim()).filter(Boolean);
let lastUsed = null;
export const geminiModel = () => lastUsed ?? models()[0];
const TRIES = 7;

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
    generationConfig: { responseMimeType: 'application/json', responseSchema: schema, mediaResolution: 'MEDIA_RESOLUTION_LOW' },
  });
  const wait = Number(process.env.GEMINI_RETRY_MS ?? 20000);
  for (let attempt = 1; ; attempt += 1) {
    const list = models();
    const model = list[(attempt - 1) % list.length];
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
      if (attempt < TRIES) { await sleep(wait * attempt); continue; }
      throw new GeminiError(`Couldn't reach Gemini: ${err.message}`, { stop: true });
    }
    if (res.ok) {
      lastUsed = model;
      const c = data.candidates?.[0];
      const text = (c?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? '').join('');
      const reason = c?.finishReason || data.promptFeedback?.blockReason || 'no answer';
      if (reason !== 'STOP') throw new GeminiError(`Gemini stopped early (${reason})`);
      try { return JSON.parse(text); } catch { throw new GeminiError('Gemini sent an answer that is not valid JSON'); }
    }
    const message = data.error?.message || `HTTP ${res.status}`;
    if ((res.status === 429 || res.status >= 500 || (res.status === 404 && attempt % list.length !== 1 % list.length)) && attempt < TRIES) { await sleep(wait * attempt); continue; }
    const stop = [401, 404, 429].includes(res.status) || res.status >= 500 || /api key/i.test(message);
    throw new GeminiError(`Gemini: ${message}`, { stop, quota: res.status === 429 || res.status === 503 });
  }
}
