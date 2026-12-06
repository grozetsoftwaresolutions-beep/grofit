import { NextResponse } from 'next/server';
import { getAuthenticatedSupabaseClient } from '@/lib/supabase/auth-helper';
import { transcribeAudioWithGroq } from '@/lib/ai/groq-client';
import {
  checkUserRateLimit,
  isAllowedAudioMime,
  MAX_AUDIO_BYTES,
  safeErrorMessage,
} from '@/lib/ai/security';

export async function POST(request: Request) {
  try {
    const { user } = await getAuthenticatedSupabaseClient(request);
    if (!user) {
      return NextResponse.json(
        { error: { code: 'UNAUTHENTICATED', message: 'Authentication required.' } },
        { status: 401 }
      );
    }

    const rate = checkUserRateLimit(user.id, 'ai-voice', 15, 60_000);
    if (!rate.allowed) {
      return NextResponse.json(
        {
          error: {
            code: 'RATE_LIMITED',
            message: `Too many voice requests. Please wait ${rate.retryAfterSeconds}s.`,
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

    const file = formData.get('audio');
    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: { code: 'INVALID_INPUT', message: 'Audio file field "audio" is required.' } },
        { status: 400 }
      );
    }

    if (file.size === 0) {
      return NextResponse.json(
        { error: { code: 'INVALID_INPUT', message: 'Recorded audio is empty.' } },
        { status: 400 }
      );
    }

    if (file.size > MAX_AUDIO_BYTES) {
      return NextResponse.json(
        { error: { code: 'FILE_TOO_LARGE', message: 'Audio file must be under 10 MB.' } },
        { status: 413 }
      );
    }

    const mimeType = file.type || 'audio/webm';
    if (!isAllowedAudioMime(mimeType)) {
      return NextResponse.json(
        { error: { code: 'UNSUPPORTED_FILE', message: `Unsupported audio format: ${mimeType}` } },
        { status: 400 }
      );
    }

    const buffer = await file.arrayBuffer();
    const result = await transcribeAudioWithGroq({
      fileBuffer: buffer,
      filename: file.name || 'voice-query.webm',
      mimeType,
    });

    if (!result.text) {
      return NextResponse.json(
        { error: { code: 'EMPTY_TRANSCRIPT', message: 'No speech was detected in the recording.' } },
        { status: 422 }
      );
    }

    return NextResponse.json({
      data: {
        text: result.text,
        language: result.language || null,
      },
    });
  } catch (err) {
    return NextResponse.json(
      {
        error: {
          code: 'TRANSCRIPTION_ERROR',
          message: safeErrorMessage(err, 'Voice transcription failed.'),
        },
      },
      { status: 500 }
    );
  }
}
