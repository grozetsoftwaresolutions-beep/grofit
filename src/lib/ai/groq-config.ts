/**
 * Centralized Groq AI Model Configuration
 * Never scatter model IDs across components or API routes.
 */

export const GROQ_MODELS = {
  PRIMARY: 'openai/gpt-oss-120b',
  SECONDARY: 'qwen/qwen3.8-27b',
  FALLBACK: 'openai/gpt-oss-20b',
  TRANSCRIPTION: 'whisper-large-v3-turbo',
} as const;

export type ChatModelId =
  | typeof GROQ_MODELS.PRIMARY
  | typeof GROQ_MODELS.SECONDARY
  | typeof GROQ_MODELS.FALLBACK;

export interface GroqModelInfo {
  id: ChatModelId;
  label: string;
  shortLabel: string;
  provider: string;
  supportsBrowserSearch: boolean;
  supportsVision: boolean;
  isPreview: boolean;
  maxCompletionTokens: number;
  description: string;
}

export const CHAT_MODEL_CATALOGUE: Record<ChatModelId, GroqModelInfo> = {
  [GROQ_MODELS.PRIMARY]: {
    id: GROQ_MODELS.PRIMARY,
    label: 'GPT-OSS 120B',
    shortLabel: 'GPT-OSS 120B',
    provider: 'OpenAI (via Groq)',
    supportsBrowserSearch: true,
    supportsVision: false,
    isPreview: false,
    maxCompletionTokens: 4096,
    description: 'Primary reasoning model with native live web research & evidence synthesis.',
  },
  [GROQ_MODELS.SECONDARY]: {
    id: GROQ_MODELS.SECONDARY,
    label: 'Qwen 3.8 27B',
    shortLabel: 'Qwen 3.8 27B',
    provider: 'Alibaba Cloud (via Groq)',
    supportsBrowserSearch: false,
    supportsVision: true,
    isPreview: true,
    maxCompletionTokens: 4096,
    description: 'Multimodal model supporting meal photo analysis & conversational coaching.',
  },
  [GROQ_MODELS.FALLBACK]: {
    id: GROQ_MODELS.FALLBACK,
    label: 'GPT-OSS 20B (Fast)',
    shortLabel: 'GPT-OSS 20B',
    provider: 'OpenAI (via Groq)',
    supportsBrowserSearch: true,
    supportsVision: false,
    isPreview: false,
    maxCompletionTokens: 2048,
    description: 'Lightweight high-speed fallback with native browser search support.',
  },
};

export const DEFAULT_CHAT_MODEL: ChatModelId = GROQ_MODELS.PRIMARY;

export function isValidChatModel(modelId: unknown): modelId is ChatModelId {
  return (
    typeof modelId === 'string' &&
    Object.prototype.hasOwnProperty.call(CHAT_MODEL_CATALOGUE, modelId)
  );
}

export function resolveChatModel(requested?: unknown): GroqModelInfo {
  if (isValidChatModel(requested)) {
    return CHAT_MODEL_CATALOGUE[requested];
  }
  return CHAT_MODEL_CATALOGUE[DEFAULT_CHAT_MODEL];
}

export function getGroqApiKey(): string {
  const key = process.env.GROQ_API_KEY;
  if (!key || !key.trim() || key.includes('your-groq-api-key')) {
    throw new Error('GROQ_API_KEY is not configured on the server.');
  }
  return key.trim();
}
