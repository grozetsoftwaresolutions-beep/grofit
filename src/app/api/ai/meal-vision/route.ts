import { NextResponse } from 'next/server';
import { getAuthenticatedSupabaseClient } from '@/lib/supabase/auth-helper';
import { GROQ_MODELS } from '@/lib/ai/groq-config';
import { executeGroqChat, parseJsonSafely } from '@/lib/ai/groq-client';
import {
  checkUserRateLimit,
  isAllowedImageMime,
  MAX_IMAGE_BYTES,
  safeErrorMessage,
  sanitizePromptText,
} from '@/lib/ai/security';

export interface MealVisionEstimate {
  mealName: string;
  items: Array<{
    name: string;
    estimatedPortion: string;
    caloriesKcal: number;
    proteinG: number;
    carbsG: number;
    fatG: number;
  }>;
  totalCaloriesKcal: number;
  totalProteinG: number;
  totalCarbsG: number;
  totalFatG: number;
  confidence: 'high' | 'medium' | 'low';
  uncertainties: string[];
  followUpQuestion: string | null;
  savedToDatabase: false;
}

export async function POST(request: Request) {
  try {
    const { user } = await getAuthenticatedSupabaseClient(request);
    if (!user) {
      return NextResponse.json(
        { error: { code: 'UNAUTHENTICATED', message: 'Authentication required.' } },
        { status: 401 }
      );
    }

    const rate = checkUserRateLimit(user.id, 'ai-vision', 10, 60_000);
    if (!rate.allowed) {
      return NextResponse.json(
        {
          error: {
            code: 'RATE_LIMITED',
            message: `Too many image analyses. Please wait ${rate.retryAfterSeconds}s.`,
          },
        },
        { status: 429 }
      );
    }

    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return NextResponse.json(
        { error: { code: 'INVALID_INPUT', message: 'Expected multipart/form-data.' } },
        { status: 400 }
      );
    }

    const file = formData.get('image');
    const userNotes = formData.get('notes');
    const sanitizedNotes = typeof userNotes === 'string' ? sanitizePromptText(userNotes, 300) : '';

    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: { code: 'INVALID_INPUT', message: 'Image file field "image" is required.' } },
        { status: 400 }
      );
    }

    if (file.size === 0) {
      return NextResponse.json(
        { error: { code: 'INVALID_INPUT', message: 'Uploaded image is empty.' } },
        { status: 400 }
      );
    }

    if (file.size > MAX_IMAGE_BYTES) {
      return NextResponse.json(
        { error: { code: 'FILE_TOO_LARGE', message: 'Image must be under 5 MB.' } },
        { status: 413 }
      );
    }

    const mimeType = file.type || 'image/jpeg';
    if (!isAllowedImageMime(mimeType)) {
      return NextResponse.json(
        { error: { code: 'UNSUPPORTED_FILE', message: 'Supported image formats: JPEG, PNG, WebP.' } },
        { status: 400 }
      );
    }

    const bytes = await file.arrayBuffer();
    const base64 = Buffer.from(bytes).toString('base64');
    const dataUrl = `data:${mimeType};base64,${base64}`;

    const visionPrompt = `Analyze this meal photograph and estimate its nutritional breakdown conservatively.
${sanitizedNotes ? `User context: "${sanitizedNotes}"` : ''}

Important honesty rules:
- Account for Indian & global dishes, cooking oils, gravies, and portion sizes.
- Never claim a photo can reveal exact oil quantities, hidden ingredients, or exact gram weights.
- Clearly list uncertainties.

Return STRICT JSON only:
{
  "mealName": "short descriptive meal title",
  "items": [
    {
      "name": "food component name",
      "estimatedPortion": "e.g. ~150g or 2 pieces",
      "caloriesKcal": number,
      "proteinG": number,
      "carbsG": number,
      "fatG": number
    }
  ],
  "totalCaloriesKcal": number,
  "totalProteinG": number,
  "totalCarbsG": number,
  "totalFatG": number,
  "confidence": "high" | "medium" | "low",
  "uncertainties": ["e.g. Cooking oil/ghee amount cannot be determined from photo"],
  "followUpQuestion": "one concise portion/oil question if helpful, or null"
}`;

    const res = await executeGroqChat({
      model: GROQ_MODELS.SECONDARY, // Qwen 3.8 27B supports image inputs
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: visionPrompt },
            { type: 'image_url', image_url: { url: dataUrl } },
          ],
        },
      ],
      enableBrowserSearch: false,
      temperature: 0.2,
      maxTokens: 1200,
      timeoutMs: 30000,
      jsonMode: true,
    });

    if (res.modelUsed !== GROQ_MODELS.SECONDARY) {
      return NextResponse.json(
        {
          error: {
            code: 'VISION_MODEL_UNAVAILABLE',
            message: 'Qwen 3.8 vision model is temporarily unavailable. Please describe your meal in text instead.',
          },
        },
        { status: 503 }
      );
    }

    const parsed = parseJsonSafely<Omit<MealVisionEstimate, 'savedToDatabase'>>(res.content);
    const estimate: MealVisionEstimate = {
      mealName: parsed.mealName || 'Uploaded Meal',
      items: Array.isArray(parsed.items) ? parsed.items : [],
      totalCaloriesKcal: Math.round(Number(parsed.totalCaloriesKcal) || 0),
      totalProteinG: Math.round((Number(parsed.totalProteinG) || 0) * 10) / 10,
      totalCarbsG: Math.round((Number(parsed.totalCarbsG) || 0) * 10) / 10,
      totalFatG: Math.round((Number(parsed.totalFatG) || 0) * 10) / 10,
      confidence: parsed.confidence || 'medium',
      uncertainties: Array.isArray(parsed.uncertainties)
        ? parsed.uncertainties
        : ['Exact oil, hidden ingredients, and serving weight cannot be determined from a photograph.'],
      followUpQuestion: parsed.followUpQuestion ?? null,
      savedToDatabase: false,
    };

    return NextResponse.json({ data: estimate });
  } catch (err) {
    return NextResponse.json(
      {
        error: {
          code: 'VISION_ERROR',
          message: safeErrorMessage(err, 'Unable to analyze meal photo right now. Please try describing the meal in text.'),
        },
      },
      { status: 500 }
    );
  }
}
