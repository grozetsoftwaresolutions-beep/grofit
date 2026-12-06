import {
  GROQ_MODELS,
  ChatModelId,
  getGroqApiKey,
  resolveChatModel,
} from './groq-config';

const GROQ_CHAT_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_TRANSCRIPTION_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';

export interface WebCitation {
  title: string;
  url: string;
  snippet?: string;
}

export interface GroqMessage {
  role: 'system' | 'user' | 'assistant';
  content:
    | string
    | Array<
        | { type: 'text'; text: string }
        | { type: 'image_url'; image_url: { url: string } }
      >;
}

export interface GroqChatOptions {
  model: ChatModelId;
  messages: GroqMessage[];
  enableBrowserSearch?: boolean;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  jsonMode?: boolean;
}

export interface GroqChatResult {
  content: string;
  modelUsed: string;
  fallbackUsed: boolean;
  citations: WebCitation[];
  searchPerformed: boolean;
  searchFailed: boolean;
}

interface GroqExecutedTool {
  name?: string;
  type?: string;
  output?: string;
  search_results?: {
    results?: Array<{
      title?: string;
      url?: string;
      content?: string;
    }>;
  };
}

interface GroqApiResponse {
  model?: string;
  choices?: Array<{
    message?: {
      content?: string | null;
      reasoning?: string | null;
      executed_tools?: GroqExecutedTool[];
    };
  }>;
  error?: {
    message?: string;
    code?: string;
    type?: string;
  };
}

/**
 * Extracts verified, non-fabricated citations from Groq's browser_search executed_tools.
 */
function extractCitationsFromExecutedTools(executedTools?: GroqExecutedTool[]): {
  citations: WebCitation[];
  searchPerformed: boolean;
} {
  if (!Array.isArray(executedTools) || executedTools.length === 0) {
    return { citations: [], searchPerformed: false };
  }

  const seenUrls = new Set<string>();
  const citations: WebCitation[] = [];
  let searchPerformed = false;

  for (const tool of executedTools) {
    if (tool.type === 'browser_search' || tool.name?.startsWith('browser.')) {
      searchPerformed = true;
    }
    const results = tool.search_results?.results;
    if (Array.isArray(results)) {
      for (const r of results) {
        if (typeof r.url === 'string' && r.url.startsWith('http') && !seenUrls.has(r.url)) {
          seenUrls.add(r.url);
          citations.push({
            title: (r.title && r.title.trim()) || new URL(r.url).hostname,
            url: r.url,
            snippet: r.content ? r.content.slice(0, 300) : undefined,
          });
        }
      }
    }
  }

  return { citations: citations.slice(0, 8), searchPerformed };
}

async function callGroqChatRaw(params: {
  model: ChatModelId;
  messages: GroqMessage[];
  useBrowserSearch: boolean;
  temperature: number;
  maxTokens: number;
  timeoutMs: number;
  jsonMode?: boolean;
}): Promise<{ ok: true; data: GroqApiResponse } | { ok: false; status: number; message: string }> {
  const apiKey = getGroqApiKey();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs);

  try {
    const body: Record<string, unknown> = {
      model: params.model,
      messages: params.messages,
      temperature: params.temperature,
      max_tokens: params.maxTokens,
    };

    if (params.useBrowserSearch) {
      body.tools = [{ type: 'browser_search' }];
    }

    if (params.jsonMode) {
      body.response_format = { type: 'json_object' };
    }

    const res = await fetch(GROQ_CHAT_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const json = (await res.json().catch(() => ({}))) as GroqApiResponse;
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        message: json.error?.message || `Groq API error (HTTP ${res.status})`,
      };
    }

    return { ok: true, data: json };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      status: isAbort ? 504 : 502,
      message: isAbort ? 'AI request timed out.' : 'Network error contacting Groq API.',
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Determines whether a user question warrants live scientific/web research.
 * Avoids unnecessary searches for simple profile lookups or pure arithmetic.
 */
export function needsExternalResearch(userMessage: string): boolean {
  const lower = userMessage.toLowerCase();
  const triggers = [
    'research',
    'study',
    'studies',
    'evidence',
    'latest',
    'recent',
    'pubmed',
    'meta-analysis',
    'clinical',
    'guideline',
    'acsm',
    'issn',
    'nih',
    'who',
    'icmr',
    'ifct',
    'supplement',
    'creatine',
    'whey',
    'caffeine',
    'ashwagandha',
    'omega',
    'vitamin',
    'electrolyte',
    'safe',
    'safety',
    'side effect',
    'dosage',
    'recommend',
    'optimal',
    'hypertrophy',
    'science',
    'scientific',
    'search',
    'verify',
    'is it true',
    'myth',
    'vs ',
    'versus',
  ];
  return triggers.some((kw) => lower.includes(kw));
}

/**
 * Performs standalone web research via GPT-OSS browser_search (used when Qwen is selected
 * and external evidence is needed, since Qwen does not support Groq native browser_search).
 */
export async function runWebResearchWithGptOss(
  generalFitnessQuery: string,
  timeoutMs = 20000
): Promise<{
  summary: string;
  citations: WebCitation[];
  success: boolean;
}> {
  const researchPrompt = `Search reputable scientific and sports-nutrition sources (PubMed, NIH, ACSM, ISSN, WHO, ICMR-NIN, USDA) for this general fitness question (do not invent any URLs or PMIDs): "${generalFitnessQuery}"

Summarize the consensus findings concisely, noting:
- Strength of evidence (strong / moderate / limited)
- Key quantitative guidelines or dosages if applicable
- Study limitations or caveats`;

  let res = await callGroqChatRaw({
    model: GROQ_MODELS.PRIMARY,
    messages: [{ role: 'user', content: researchPrompt }],
    useBrowserSearch: true,
    temperature: 0.2,
    maxTokens: 900,
    timeoutMs,
  });

  if (!res.ok) {
    res = await callGroqChatRaw({
      model: GROQ_MODELS.FALLBACK,
      messages: [{ role: 'user', content: researchPrompt }],
      useBrowserSearch: true,
      temperature: 0.2,
      maxTokens: 900,
      timeoutMs,
    });
  }

  if (!res.ok) {
    return { summary: '', citations: [], success: false };
  }

  const msg = res.data.choices?.[0]?.message;
  const { citations } = extractCitationsFromExecutedTools(msg?.executed_tools);
  return {
    summary: msg?.content?.trim() || '',
    citations,
    success: true,
  };
}

export function stripThinkTags(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

export function parseJsonSafely<T>(raw: string): T {
  const cleaned = stripThinkTags(raw)
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(cleaned) as T;
}

/**
 * Main orchestrated Groq chat call with model capability guards and graceful fallback.
 */
export async function executeGroqChat(options: GroqChatOptions): Promise<GroqChatResult> {
  const modelInfo = resolveChatModel(options.model);
  const temperature = options.temperature ?? 0.35;
  const maxTokens = Math.min(options.maxTokens ?? 2500, modelInfo.maxCompletionTokens);
  const timeoutMs = options.timeoutMs ?? 30000;

  // Never send browser_search to Qwen
  const canUseNativeSearch = Boolean(options.enableBrowserSearch && modelInfo.supportsBrowserSearch);

  const primaryRes = await callGroqChatRaw({
    model: modelInfo.id,
    messages: options.messages,
    useBrowserSearch: canUseNativeSearch,
    temperature,
    maxTokens,
    timeoutMs,
    jsonMode: options.jsonMode,
  });

  if (primaryRes.ok) {
    const msg = primaryRes.data.choices?.[0]?.message;
    const content = stripThinkTags(msg?.content?.trim() || '');
    if (content) {
      const { citations, searchPerformed } = extractCitationsFromExecutedTools(msg?.executed_tools);
      return {
        content,
        modelUsed: primaryRes.data.model || modelInfo.id,
        fallbackUsed: false,
        citations,
        searchPerformed,
        searchFailed: false,
      };
    }
  }

  // Fallback to GPT-OSS 20B (or Primary if Secondary failed)
  const fallbackModel: ChatModelId =
    modelInfo.id === GROQ_MODELS.FALLBACK ? GROQ_MODELS.PRIMARY : GROQ_MODELS.FALLBACK;
  const fallbackInfo = resolveChatModel(fallbackModel);

  const fallbackRes = await callGroqChatRaw({
    model: fallbackInfo.id,
    messages: options.messages,
    useBrowserSearch: Boolean(options.enableBrowserSearch && fallbackInfo.supportsBrowserSearch),
    temperature,
    maxTokens: Math.min(maxTokens, fallbackInfo.maxCompletionTokens),
    timeoutMs,
    jsonMode: options.jsonMode,
  });

  if (fallbackRes.ok) {
    const msg = fallbackRes.data.choices?.[0]?.message;
    const content = stripThinkTags(msg?.content?.trim() || '');
    if (content) {
      const { citations, searchPerformed } = extractCitationsFromExecutedTools(msg?.executed_tools);
      return {
        content,
        modelUsed: fallbackRes.data.model || fallbackInfo.id,
        fallbackUsed: true,
        citations,
        searchPerformed,
        searchFailed: false,
      };
    }
  }

  throw new Error(
    primaryRes.ok
      ? 'AI model returned an empty response.'
      : primaryRes.message || 'All Groq chat models are currently unavailable.'
  );
}

/**
 * Speech-to-text transcription using whisper-large-v3-turbo.
 * Preserves original language (English / Tamil) without forced translation.
 */
export async function transcribeAudioWithGroq(params: {
  fileBuffer: ArrayBuffer;
  filename: string;
  mimeType: string;
}): Promise<{ text: string; language?: string }> {
  const apiKey = getGroqApiKey();
  const formData = new FormData();
  const blob = new Blob([params.fileBuffer], { type: params.mimeType });
  formData.append('file', blob, params.filename);
  formData.append('model', GROQ_MODELS.TRANSCRIPTION);
  formData.append('response_format', 'verbose_json');
  formData.append('temperature', '0');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);

  try {
    const res = await fetch(GROQ_TRANSCRIPTION_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      body: formData,
      signal: controller.signal,
    });

    const data = (await res.json().catch(() => ({}))) as {
      text?: string;
      language?: string;
      error?: { message?: string };
    };

    if (!res.ok) {
      throw new Error(data.error?.message || `Transcription failed (HTTP ${res.status}).`);
    }

    return {
      text: (data.text || '').trim(),
      language: data.language,
    };
  } finally {
    clearTimeout(timer);
  }
}
