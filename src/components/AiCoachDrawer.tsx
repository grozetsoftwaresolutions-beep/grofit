'use client';

import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Bot,
  X,
  Minimize2,
  Maximize2,
  Send,
  Mic,
  Square,
  Camera,
  Copy,
  Check,
  Trash2,
  Globe,
  Database,
  ExternalLink,
  AlertCircle,
  RotateCcw,
  Sparkles,
  PlusCircle,
  Loader2,
} from 'lucide-react';
import {
  CHAT_MODEL_CATALOGUE,
  ChatModelId,
  DEFAULT_CHAT_MODEL,
  GROQ_MODELS,
} from '@/lib/ai/groq-config';
import {
  loadClientCalorieSnapshot,
  OPEN_AI_COACH_EVENT,
  OpenAiCoachEventDetail,
} from '@/lib/ai/client-storage';
import type { WebCitation } from '@/lib/ai/groq-client';
import type {
  ConsumedFoodItem,
  DailyCalorieBalanceResult,
} from '@/lib/ai/nutrition-balance';
import { normalizeFoodName, resolveLocalDatePhrase } from '@/lib/ai/nutrition-balance';
import type { MealVisionEstimate } from '@/app/api/ai/meal-vision/route';
import MarkdownMessage from './MarkdownMessage';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  modelUsed?: string;
  fallbackUsed?: boolean;
  citations?: WebCitation[];
  searchPerformed?: boolean;
  searchFailed?: boolean;
  dailyBalance?: DailyCalorieBalanceResult | null;
  mealVision?: MealVisionEstimate | null;
  visionAddedToSession?: boolean;
  isError?: boolean;
  retryPrompt?: string;
}

const STARTER_PROMPTS = [
  'Analyze my current workout plan.',
  "Calculate today's calorie balance.",
  'Am I consuming enough protein?',
  'Check my daily nutrition.',
  'Find ways to improve muscle growth.',
  'Analyze my workout progress.',
  'Is my current calorie target appropriate?',
  'Explain the latest evidence about creatine.',
];

export default function AiCoachDrawer() {
  const [isOpen, setIsOpen] = useState(false);
  const [isMinimized, setIsMinimized] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);

  const [selectedModel, setSelectedModel] = useState<ChatModelId>(DEFAULT_CHAT_MODEL);
  const [enableWebSearch, setEnableWebSearch] = useState(true);
  const [pageContext, setPageContext] = useState<string | undefined>(undefined);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sessionConsumedFoods, setSessionConsumedFoods] = useState<ConsumedFoodItem[]>([]);

  const [isLoading, setIsLoading] = useState(false);
  const [loadingStage, setLoadingStage] = useState<string>('Thinking...');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Voice recording state
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [transcriptPreview, setTranscriptPreview] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const mediaStreamRef = useRef<MediaStream | null>(null);

  // Meal vision state
  const [isAnalyzingImage, setIsAnalyzingImage] = useState(false);
  const [visionError, setVisionError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const activeModelInfo = CHAT_MODEL_CATALOGUE[selectedModel];

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading, isAnalyzingImage, transcriptPreview]);

  const sendMessage = useCallback(
    async (textToSend: string, contextOverride?: string) => {
      const trimmed = textToSend.trim();
      if (!trimmed || isLoading) return;

      const userMsg: ChatMessage = {
        id: `u-${Date.now()}`,
        role: 'user',
        content: trimmed,
      };

      const nextHistory = [...messages.filter((m) => !m.isError), userMsg];
      setMessages((prev) => [...prev, userMsg]);
      setInput('');
      setTranscriptPreview(null);
      setIsLoading(true);
      setLoadingStage(
        enableWebSearch ? 'Reading fitness data & searching evidence...' : 'Analyzing your fitness data...'
      );

      try {
        const clientCalcSnapshot = loadClientCalorieSnapshot();
        const res = await fetch('/api/ai/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messages: nextHistory.slice(-12).map((m) => ({
              role: m.role,
              content: m.content,
            })),
            model: selectedModel,
            enableWebSearch,
            clientCalcSnapshot,
            sessionConsumedFoods,
            pageContext: contextOverride ?? pageContext,
          }),
        });

        const json = await res.json();
        if (!res.ok) {
          throw new Error(json.error?.message || `Request failed (HTTP ${res.status}).`);
        }

        const data = json.data as {
          reply: string;
          modelUsed: string;
          fallbackUsed: boolean;
          citations: WebCitation[];
          searchPerformed: boolean;
          searchFailed: boolean;
          dailyBalance: DailyCalorieBalanceResult | null;
          newlyAddedFoods?: ConsumedFoodItem[];
        };

        if (Array.isArray(data.newlyAddedFoods) && data.newlyAddedFoods.length > 0) {
          setSessionConsumedFoods((prev) => [...prev, ...data.newlyAddedFoods!]);
        }

        const aiMsg: ChatMessage = {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: data.reply,
          modelUsed: data.modelUsed,
          fallbackUsed: data.fallbackUsed,
          citations: data.citations,
          searchPerformed: data.searchPerformed,
          searchFailed: data.searchFailed,
          dailyBalance: data.dailyBalance,
        };

        setMessages((prev) => [...prev, aiMsg]);
      } catch (err) {
        const errText = err instanceof Error ? err.message : 'Unable to reach GroFit AI.';
        setMessages((prev) => [
          ...prev,
          {
            id: `err-${Date.now()}`,
            role: 'assistant',
            content: errText,
            isError: true,
            retryPrompt: trimmed,
          },
        ]);
      } finally {
        setIsLoading(false);
      }
    },
    [enableWebSearch, isLoading, messages, pageContext, selectedModel, sessionConsumedFoods]
  );

  // Listen for one-click page audit triggers ("Analyze with AI", etc.)
  useEffect(() => {
    function handleOpenEvent(e: Event) {
      const detail = (e as CustomEvent<OpenAiCoachEventDetail>).detail;
      setIsOpen(true);
      setIsMinimized(false);
      if (detail?.pageContext) {
        setPageContext(detail.pageContext);
      }
      if (detail?.prompt) {
        void sendMessage(detail.prompt, detail.pageContext);
      }
    }
    window.addEventListener(OPEN_AI_COACH_EVENT, handleOpenEvent);
    return () => window.removeEventListener(OPEN_AI_COACH_EVENT, handleOpenEvent);
  }, [sendMessage]);

  // Clean up audio stream on unmount
  useEffect(() => {
    return () => {
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  async function handleStartRecording() {
    setVoiceError(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setVoiceError('Voice recording is not supported in this browser.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      audioChunksRef.current = [];

      const preferredMime = MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : '';

      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
        setIsRecording(false);

        const mimeType = recorder.mimeType || 'audio/webm';
        const blob = new Blob(audioChunksRef.current, { type: mimeType });
        if (blob.size === 0) {
          setVoiceError('No audio captured. Please try speaking again.');
          return;
        }

        setIsTranscribing(true);
        try {
          const form = new FormData();
          const ext = mimeType.includes('mp4') ? 'm4a' : 'webm';
          form.append('audio', blob, `voice-question.${ext}`);

          const res = await fetch('/api/ai/transcribe', {
            method: 'POST',
            body: form,
          });
          const json = await res.json();
          if (!res.ok) {
            throw new Error(json.error?.message || 'Voice transcription failed.');
          }
          setTranscriptPreview(json.data.text);
        } catch (err) {
          setVoiceError(err instanceof Error ? err.message : 'Transcription error.');
        } finally {
          setIsTranscribing(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
    } catch {
      setVoiceError('Microphone permission denied or unavailable.');
    }
  }

  function handleStopRecording() {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  }

  async function handleImageSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setVisionError(null);
    if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(file.type)) {
      setVisionError('Please upload a JPEG, PNG, or WebP meal photo.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setVisionError('Meal photo must be smaller than 5 MB.');
      return;
    }

    setIsAnalyzingImage(true);
    try {
      const form = new FormData();
      form.append('image', file);

      const res = await fetch('/api/ai/meal-vision', {
        method: 'POST',
        body: form,
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error?.message || 'Could not analyze meal photo.');
      }

      const estimate = json.data as MealVisionEstimate;
      setMessages((prev) => [
        ...prev,
        {
          id: `u-img-${Date.now()}`,
          role: 'user',
          content: `Uploaded meal photo: ${file.name}`,
        },
        {
          id: `a-img-${Date.now()}`,
          role: 'assistant',
          content: `Estimated nutrition for **${estimate.mealName}** (confidence: ${estimate.confidence}). This estimate has **not** been saved to Supabase.`,
          modelUsed: GROQ_MODELS.SECONDARY,
          mealVision: estimate,
          visionAddedToSession: false,
        },
      ]);
    } catch (err) {
      setVisionError(err instanceof Error ? err.message : 'Meal photo analysis failed.');
    } finally {
      setIsAnalyzingImage(false);
    }
  }

  function handleAddVisionMealToSession(msgId: string, estimate: MealVisionEstimate) {
    const today = resolveLocalDatePhrase('today');
    const newItem: ConsumedFoodItem = {
      id: `photo-${Date.now()}`,
      name: estimate.mealName,
      normalizedName: normalizeFoodName(estimate.mealName),
      date: today,
      mealSlot: 'unspecified',
      quantityLabel: 'Photo estimate',
      caloriesKcal: estimate.totalCaloriesKcal,
      proteinG: estimate.totalProteinG,
      carbsG: estimate.totalCarbsG,
      fatG: estimate.totalFatG,
      source: 'meal_photo',
      isEstimate: true,
      confidence: estimate.confidence,
    };

    setSessionConsumedFoods((prev) => [...prev, newItem]);
    setMessages((prev) =>
      prev.map((m) => (m.id === msgId ? { ...m, visionAddedToSession: true } : m))
    );
  }

  function handleCopy(id: string, text: string) {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    }
  }

  function handleClearConversation() {
    setMessages([]);
    setSessionConsumedFoods([]);
    setTranscriptPreview(null);
    setVoiceError(null);
    setVisionError(null);
  }

  if (!isOpen) {
    return (
      <button
        type="button"
        onClick={() => {
          setIsOpen(true);
          setIsMinimized(false);
        }}
        aria-label="Open GroFit AI Fitness Coach"
        className="fixed bottom-20 right-4 md:bottom-6 md:right-6 z-[80] flex items-center gap-2 rounded-full border border-[#ff2a3b]/60 bg-[#0d0d0d]/95 px-4 py-3 text-xs font-mono font-bold uppercase tracking-wider text-white shadow-[0_0_24px_rgba(255,42,59,0.35)] backdrop-blur-xl transition-all hover:scale-105 hover:border-[#ff2a3b] hover:bg-[#1a1a1a] active:scale-95"
      >
        <Bot className="h-4 w-4 text-[#ff2a3b]" />
        <span>AI Coach</span>
      </button>
    );
  }

  if (isMinimized) {
    return (
      <div className="fixed bottom-20 right-4 md:bottom-6 md:right-6 z-[90] flex items-center gap-3 rounded-2xl border border-[#ff2a3b]/50 bg-[#0d0d0d]/95 px-4 py-2.5 text-white shadow-2xl backdrop-blur-xl">
        <Bot className="h-4 w-4 text-[#ff2a3b]" />
        <span className="text-xs font-display font-bold uppercase tracking-wider">GroFit AI Coach</span>
        <button
          type="button"
          onClick={() => setIsMinimized(false)}
          aria-label="Expand AI Coach"
          className="rounded p-1 text-white/70 hover:text-white"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => setIsOpen(false)}
          aria-label="Close AI Coach"
          className="rounded p-1 text-white/70 hover:text-[#ff2a3b]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-label="GroFit AI Fitness Coach"
      className={`fixed inset-0 sm:inset-auto sm:bottom-4 sm:right-4 z-[100] flex flex-col bg-[#0a0a0a] border border-[#ff2a3b]/40 sm:rounded-2xl shadow-[0_0_40px_rgba(0,0,0,0.9)] text-white overflow-hidden transition-all ${
        isExpanded
          ? 'sm:w-[min(92vw,760px)] sm:h-[88vh]'
          : 'sm:w-[440px] sm:h-[min(85vh,680px)]'
      }`}
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-white/10 bg-[#000000] px-4 py-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#ff2a3b]/40 bg-[#ff2a3b]/15">
            <Bot className="h-4 w-4 text-[#ff2a3b]" />
          </div>
          <div className="min-w-0">
            <h2 className="font-display text-sm font-bold uppercase tracking-wider text-white truncate">
              GroFit AI Coach
            </h2>
            <div className="flex items-center gap-1.5 text-[10px] font-mono text-white/60">
              <span className="inline-flex items-center gap-1 text-emerald-400">
                <Database className="h-2.5 w-2.5" /> Read-Only DB
              </span>
              <span>•</span>
              <span className="truncate">{activeModelInfo.shortLabel}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleClearConversation}
            title="Clear conversation"
            aria-label="Clear conversation"
            className="rounded-lg p-1.5 text-white/60 hover:bg-white/10 hover:text-white"
          >
            <Trash2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setIsExpanded((v) => !v)}
            title={isExpanded ? 'Compact view' : 'Expand view'}
            aria-label={isExpanded ? 'Compact view' : 'Expand view'}
            className="hidden sm:inline-flex rounded-lg p-1.5 text-white/60 hover:bg-white/10 hover:text-white"
          >
            <Maximize2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setIsMinimized(true)}
            title="Minimize"
            aria-label="Minimize AI Coach"
            className="rounded-lg p-1.5 text-white/60 hover:bg-white/10 hover:text-white"
          >
            <Minimize2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            title="Close"
            aria-label="Close AI Coach"
            className="rounded-lg p-1.5 text-white/60 hover:bg-white/10 hover:text-[#ff2a3b]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Model Selector & Web Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#0d0d0d] px-3 py-2 text-[11px] font-mono">
        <div className="flex items-center gap-1.5">
          <label htmlFor="ai-model-select" className="text-white/50">
            Model:
          </label>
          <select
            id="ai-model-select"
            value={selectedModel}
            onChange={(e) => setSelectedModel(e.target.value as ChatModelId)}
            className="rounded-lg border border-white/15 bg-[#000000] px-2 py-1 text-[11px] text-white focus:border-[#ff2a3b] focus:outline-none"
          >
            <option value={GROQ_MODELS.PRIMARY}>GPT-OSS 120B (Primary)</option>
            <option value={GROQ_MODELS.SECONDARY}>Qwen 3.8 27B (Multimodal)</option>
            <option value={GROQ_MODELS.FALLBACK}>GPT-OSS 20B (Fast)</option>
          </select>
        </div>

        <button
          type="button"
          onClick={() => setEnableWebSearch((v) => !v)}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] transition ${
            enableWebSearch
              ? 'border-[#ff2a3b]/50 bg-[#ff2a3b]/15 text-[#ff2a3b]'
              : 'border-white/15 bg-black text-white/50'
          }`}
          title="Toggle live scientific web research"
        >
          <Globe className="h-3 w-3" />
          <span>Web Search {enableWebSearch ? 'ON' : 'OFF'}</span>
        </button>
      </div>

      {/* Messages Area */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {messages.length === 0 && (
          <div className="space-y-4">
            <div className="rounded-xl border border-white/10 bg-[#121212] p-3.5 text-xs text-white/80 leading-relaxed">
              <p className="font-semibold text-white flex items-center gap-1.5 mb-1">
                <Sparkles className="h-3.5 w-3.5 text-[#ff2a3b]" />
                Personalized Evidence-Based Fitness Coach
              </p>
              <p className="text-white/65">
                Ask anything about workouts, hypertrophy, nutrition, supplements, or your saved GroFit data. I read your profile, workout plans, progress logs, meal plans, and habits in strict read-only mode.
              </p>
            </div>

            <div>
              <p className="mb-2 text-[10px] font-mono uppercase tracking-wider text-white/50">
                Suggested Prompts
              </p>
              <div className="flex flex-wrap gap-1.5">
                {STARTER_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void sendMessage(prompt)}
                    className="rounded-xl border border-white/10 bg-[#141414] px-2.5 py-1.5 text-left text-[11px] text-white/80 hover:border-[#ff2a3b]/50 hover:text-white transition"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
          >
            <div
              className={`max-w-[92%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                msg.role === 'user'
                  ? 'bg-[#ff2a3b] text-white font-medium whitespace-pre-wrap'
                  : msg.isError
                    ? 'border border-red-500/40 bg-red-950/40 text-red-200 whitespace-pre-wrap'
                    : 'border border-white/10 bg-[#141414] text-white/90'
              }`}
            >
              {msg.role === 'assistant' && !msg.isError ? (
                <MarkdownMessage content={msg.content} />
              ) : (
                msg.content
              )}

              {msg.isError && msg.retryPrompt && (
                <button
                  type="button"
                  onClick={() => void sendMessage(msg.retryPrompt!)}
                  className="mt-2 inline-flex items-center gap-1 rounded-lg border border-red-400/40 bg-red-900/40 px-2.5 py-1 text-[11px] font-mono text-white hover:bg-red-800/50"
                >
                  <RotateCcw className="h-3 w-3" /> Retry
                </button>
              )}
            </div>

            {/* Structured Daily Nutrition Summary Card */}
            {msg.dailyBalance && (
              <div className="mt-2 w-full max-w-[92%] rounded-xl border border-[#1b3d27] bg-[#0b130e] p-3 text-[11px] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold uppercase text-white">
                    Daily Nutrition ({msg.dailyBalance.date})
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-mono font-bold uppercase ${
                      msg.dailyBalance.maintenanceStatus === 'deficit'
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                        : msg.dailyBalance.maintenanceStatus === 'surplus'
                          ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                          : 'bg-white/10 text-white/80'
                    }`}
                  >
                    {msg.dailyBalance.maintenanceStatus === 'deficit'
                      ? 'Estimated Deficit'
                      : msg.dailyBalance.maintenanceStatus === 'surplus'
                        ? 'Estimated Surplus'
                        : msg.dailyBalance.maintenanceStatus === 'approx_maintenance'
                          ? 'Approx. Maintenance'
                          : 'No Maintenance Saved'}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 font-mono">
                  <div className="rounded-lg bg-black/50 p-2">
                    <div className="text-[10px] text-white/50">Consumed</div>
                    <div className="text-sm font-bold text-white">
                      {msg.dailyBalance.totalCaloriesKcal} kcal
                    </div>
                  </div>
                  <div className="rounded-lg bg-black/50 p-2">
                    <div className="text-[10px] text-white/50">Maintenance (TDEE)</div>
                    <div className="text-sm font-bold text-white">
                      {msg.dailyBalance.maintenanceKcalPerDay
                        ? `${msg.dailyBalance.maintenanceKcalPerDay} kcal`
                        : 'Not set'}
                    </div>
                  </div>
                </div>

                {msg.dailyBalance.differenceFromMaintenance !== null && (
                  <div className="text-white/80 font-mono">
                    Maintenance delta:{' '}
                    <strong>
                      {msg.dailyBalance.differenceFromMaintenance > 0 ? '+' : ''}
                      {msg.dailyBalance.differenceFromMaintenance} kcal
                    </strong>
                  </div>
                )}

                {msg.dailyBalance.goalTargetKcalPerDay !== null && (
                  <div className="text-white/80 font-mono">
                    Goal target: <strong>{msg.dailyBalance.goalTargetKcalPerDay} kcal</strong> (Remaining:{' '}
                    <strong>{msg.dailyBalance.remainingAgainstGoal} kcal</strong>)
                  </div>
                )}

                <div className="text-white/60 font-mono">
                  Macros: P {msg.dailyBalance.totalProteinG}g • C {msg.dailyBalance.totalCarbsG}g • F{' '}
                  {msg.dailyBalance.totalFatG}g
                </div>

                {msg.dailyBalance.hasSessionOnlyEstimates && (
                  <div className="text-[10px] text-amber-300/80">
                    Session-only estimates (not saved to Supabase).
                  </div>
                )}
              </div>
            )}

            {/* Meal Photo Vision Card */}
            {msg.mealVision && (
              <div className="mt-2 w-full max-w-[92%] rounded-xl border border-white/15 bg-[#121212] p-3 text-[11px] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-white">{msg.mealVision.mealName}</span>
                  <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-mono uppercase">
                    Confidence: {msg.mealVision.confidence}
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1.5 text-center font-mono">
                  <div className="rounded bg-black/60 p-1.5">
                    <div className="text-[9px] text-white/50">KCAL</div>
                    <div className="font-bold">{msg.mealVision.totalCaloriesKcal}</div>
                  </div>
                  <div className="rounded bg-black/60 p-1.5">
                    <div className="text-[9px] text-white/50">PROT</div>
                    <div className="font-bold">{msg.mealVision.totalProteinG}g</div>
                  </div>
                  <div className="rounded bg-black/60 p-1.5">
                    <div className="text-[9px] text-white/50">CARB</div>
                    <div className="font-bold">{msg.mealVision.totalCarbsG}g</div>
                  </div>
                  <div className="rounded bg-black/60 p-1.5">
                    <div className="text-[9px] text-white/50">FAT</div>
                    <div className="font-bold">{msg.mealVision.totalFatG}g</div>
                  </div>
                </div>
                {msg.mealVision.uncertainties.length > 0 && (
                  <p className="text-[10px] text-white/55">
                    Note: {msg.mealVision.uncertainties[0]}
                  </p>
                )}
                <button
                  type="button"
                  disabled={msg.visionAddedToSession}
                  onClick={() => handleAddVisionMealToSession(msg.id, msg.mealVision!)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#ff2a3b]/50 bg-[#ff2a3b]/15 px-2.5 py-1.5 text-[11px] font-mono font-bold text-[#ff2a3b] hover:bg-[#ff2a3b]/25 disabled:opacity-50"
                >
                  <PlusCircle className="h-3.5 w-3.5" />
                  {msg.visionAddedToSession
                    ? 'Added to Session Balance'
                    : "Add to Today's Session Balance"}
                </button>
              </div>
            )}

            {/* Citations */}
            {msg.citations && msg.citations.length > 0 && (
              <div className="mt-1.5 max-w-[92%] space-y-1">
                <div className="text-[10px] font-mono uppercase text-white/45 flex items-center gap-1">
                  <Globe className="h-2.5 w-2.5" /> Web Sources
                </div>
                <div className="flex flex-wrap gap-1">
                  {msg.citations.map((c) => (
                    <a
                      key={c.url}
                      href={c.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-black/60 px-2 py-0.5 text-[10px] text-white/75 hover:border-[#ff2a3b]/50 hover:text-white"
                    >
                      <span className="truncate max-w-[180px]">{c.title}</span>
                      <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                    </a>
                  ))}
                </div>
              </div>
            )}

            {/* Assistant Footer Metadata & Copy */}
            {msg.role === 'assistant' && !msg.isError && (
              <div className="mt-1 flex items-center gap-2 text-[10px] font-mono text-white/40">
                <span>{msg.modelUsed}</span>
                {msg.fallbackUsed && <span className="text-amber-400">(fallback)</span>}
                <button
                  type="button"
                  onClick={() => handleCopy(msg.id, msg.content)}
                  className="inline-flex items-center gap-1 hover:text-white"
                  title="Copy response"
                >
                  {copiedId === msg.id ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-400" /> Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" /> Copy
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
        ))}

        {(isLoading || isAnalyzingImage || isTranscribing) && (
          <div className="flex items-center gap-2 text-xs font-mono text-white/70">
            <Loader2 className="h-4 w-4 animate-spin text-[#ff2a3b]" />
            <span>
              {isAnalyzingImage
                ? 'Analyzing meal photo with Qwen 3.8...'
                : isTranscribing
                  ? 'Transcribing speech with Whisper...'
                  : loadingStage}
            </span>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Editable Voice Transcript Preview */}
      {transcriptPreview !== null && (
        <div className="border-t border-[#ff2a3b]/30 bg-[#141414] px-3 py-2.5 space-y-2">
          <div className="flex items-center justify-between text-[10px] font-mono text-[#ff2a3b] uppercase">
            <span>Review & Edit Voice Transcript</span>
            <button
              type="button"
              onClick={() => setTranscriptPreview(null)}
              className="text-white/50 hover:text-white"
            >
              Discard
            </button>
          </div>
          <textarea
            rows={2}
            value={transcriptPreview}
            onChange={(e) => setTranscriptPreview(e.target.value)}
            className="w-full rounded-xl border border-white/15 bg-black px-3 py-2 text-xs text-white focus:border-[#ff2a3b] focus:outline-none"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setInput(transcriptPreview);
                setTranscriptPreview(null);
              }}
              className="rounded-lg border border-white/15 px-3 py-1 text-[11px] font-mono text-white/80 hover:text-white"
            >
              Edit in Box
            </button>
            <button
              type="button"
              onClick={() => void sendMessage(transcriptPreview)}
              className="rounded-lg bg-[#ff2a3b] px-3 py-1 text-[11px] font-mono font-bold text-white hover:bg-[#ff2a3b]/90"
            >
              Confirm & Send
            </button>
          </div>
        </div>
      )}

      {/* Voice / Vision Errors */}
      {(voiceError || visionError) && (
        <div className="flex items-center justify-between border-t border-red-500/30 bg-red-950/40 px-3 py-2 text-[11px] text-red-200">
          <span className="flex items-center gap-1.5">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            {voiceError || visionError}
          </span>
          <button
            type="button"
            onClick={() => {
              setVoiceError(null);
              setVisionError(null);
            }}
            className="text-white/70 hover:text-white ml-2"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Input Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendMessage(input);
        }}
        className="border-t border-white/10 bg-[#000000] p-3 pb-6 sm:pb-3"
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={handleImageSelected}
          className="hidden"
        />

        <div className="flex items-end gap-2">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isAnalyzingImage || isLoading}
            title="Upload meal photo (Qwen 3.8 Vision)"
            aria-label="Upload meal photo"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/15 bg-[#121212] text-white/70 hover:border-[#ff2a3b]/50 hover:text-white disabled:opacity-40"
          >
            <Camera className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={isRecording ? handleStopRecording : handleStartRecording}
            disabled={isTranscribing || isLoading}
            title={isRecording ? 'Stop recording' : 'Ask by voice (Whisper)'}
            aria-label={isRecording ? 'Stop voice recording' : 'Start voice recording'}
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition ${
              isRecording
                ? 'border-[#ff2a3b] bg-[#ff2a3b] text-white animate-pulse'
                : 'border-white/15 bg-[#121212] text-white/70 hover:border-[#ff2a3b]/50 hover:text-white'
            } disabled:opacity-40`}
          >
            {isRecording ? <Square className="h-4 w-4 fill-white" /> : <Mic className="h-4 w-4" />}
          </button>

          <textarea
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void sendMessage(input);
              }
            }}
            placeholder={isRecording ? 'Listening...' : 'Ask anything about fitness, diet, or your plan...'}
            className="flex-1 resize-none rounded-xl border border-white/15 bg-[#121212] px-3 py-2.5 text-xs text-white placeholder-white/40 focus:border-[#ff2a3b] focus:outline-none min-h-[40px] max-h-28"
          />

          <button
            type="submit"
            disabled={!input.trim() || isLoading}
            aria-label="Send message"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#ff2a3b] text-white hover:bg-[#ff2a3b]/90 disabled:opacity-40"
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
      </form>
    </div>
  );
}
