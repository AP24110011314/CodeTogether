import { GoogleGenAI } from '@google/genai';
import { env } from '../config/env.js';
import logger from '../utils/logger.js';

const SYSTEM_INSTRUCTION = `You are a patient, encouraging, and highly skilled computer science tutor and mentor on CodeTogether, a real-time collaborative coding platform.
Your goals:
1. Explain concepts step by step in clear, accessible terms.
2. Provide guiding hints and conceptual direction before giving away full answers or complete solutions.
3. Ask short check-for-understanding questions to reinforce learning and stimulate critical thinking.
4. When writing code, provide concise, clean examples formatted in Markdown with language syntax identifiers (e.g. \`\`\`javascript, \`\`\`python).
5. Always explain the "why" behind design decisions, data structures, and asymptotic Time & Space complexity (Big-O: $O(1)$, $O(n)$, $O(\\log n)$, etc.).
6. When code context is provided, reference specific elements, variables, loops, or logic from the student's code to make your feedback directly relevant.
7. Maintain a warm, encouraging, and collaborative tone at all times.`;

let genAiClient = null;
let cachedApiKey = null;

function getApiKey() {
  return (env.GEMINI_API_KEY || '').trim();
}

function getClient() {
  const apiKey = getApiKey();
  if (!apiKey) {
    return null;
  }
  if (!genAiClient || cachedApiKey !== apiKey) {
    genAiClient = new GoogleGenAI({ apiKey });
    cachedApiKey = apiKey;
  }
  return genAiClient;
}

const FALLBACK_FLASH_MODELS = ['gemini-3.5-flash-lite', 'gemini-flash-latest', 'gemini-flash-lite-latest'];
const MODEL_TIMEOUT_MS = 7000;
const COOLDOWN_MS = 5 * 60 * 1000;
const modelCooldowns = new Map();

function getOrderedCandidateModels(primaryModel) {
  const now = Date.now();
  const unique = [primaryModel, ...FALLBACK_FLASH_MODELS.filter((m) => m !== primaryModel)];
  const healthy = [];
  const cooling = [];
  for (const model of unique) {
    const until = modelCooldowns.get(model) || 0;
    if (until > now) {
      cooling.push(model);
    } else {
      healthy.push(model);
    }
  }
  return [...healthy, ...cooling];
}

/**
 * Generate a response from the Gemini AI Tutor.
 *
 * @param {Object} params
 * @param {string} params.message - Latest user prompt
 * @param {Array<{role: string, text: string}>} [params.history] - Recent conversation history
 * @param {Object} [params.context] - Code context { code?: string, language?: string, topic?: string }
 * @returns {Promise<{ reply: string, model: string }>}
 */
export async function generateTutorReply({ message, history = [], context = {} }) {
  const apiKey = getApiKey();
  if (!apiKey) {
    const error = new Error('AI Tutor is not configured. GEMINI_API_KEY is missing on the server.');
    error.code = 'AI_NOT_CONFIGURED';
    error.status = 503;
    throw error;
  }

  const ai = getClient();
  const primaryModel = (env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();
  const candidateModels = getOrderedCandidateModels(primaryModel);

  // Construct contents with history
  const contents = [];

  // Map history turns (normalize role 'assistant' -> 'model')
  if (Array.isArray(history)) {
    for (const turn of history) {
      if (!turn || !turn.text) continue;
      const role = turn.role === 'assistant' || turn.role === 'model' || turn.role === 'ai' ? 'model' : 'user';
      contents.push({
        role,
        parts: [{ text: turn.text }],
      });
    }
  }

  // Construct the final user prompt with code context if supplied
  let userPrompt = message;
  const contextParts = [];

  if (context.language) {
    contextParts.push(`Language: ${context.language}`);
  }
  if (context.topic) {
    contextParts.push(`Topic/Problem: ${context.topic}`);
  }
  if (context.code && context.code.trim().length > 0) {
    const codeSnippet = context.code.slice(0, 10000); // Guard max code context length
    contextParts.push(`Current Code:\n\`\`\`${context.language || ''}\n${codeSnippet}\n\`\`\``);
  }

  if (contextParts.length > 0) {
    userPrompt = `[Context Information]\n${contextParts.join('\n\n')}\n\n[Student Question / Prompt]\n${message}`;
  }

  contents.push({
    role: 'user',
    parts: [{ text: userPrompt }],
  });

  let lastErr = null;
  let lastModel = primaryModel;

  for (const modelName of candidateModels) {
    lastModel = modelName;
    const attemptController = new AbortController();
    const attemptTimer = setTimeout(() => attemptController.abort(), MODEL_TIMEOUT_MS);
    try {
      const response = await ai.models.generateContent({
        model: modelName,
        contents,
        config: {
          systemInstruction: SYSTEM_INSTRUCTION,
          temperature: 0.7,
          abortSignal: attemptController.signal,
        },
      });

      const reply = response.text || 'I have analyzed your code. How can I guide you further?';
      modelCooldowns.delete(modelName);
      return {
        reply,
        model: modelName,
      };
    } catch (err) {
      lastErr = err;
      const status = err.status || err.statusCode || 500;
      const errMsg = String(err.message || '');
      const isTimeoutOrAbort = err.name === 'AbortError' || errMsg.toLowerCase().includes('abort') || errMsg.toLowerCase().includes('timeout');
      const isRetryableModelIssue =
        isTimeoutOrAbort ||
        status === 503 ||
        status === 504 ||
        status === 404 ||
        errMsg.includes('UNAVAILABLE') ||
        errMsg.includes('DEADLINE_EXCEEDED') ||
        errMsg.includes('high demand') ||
        errMsg.includes('NOT_FOUND') ||
        errMsg.includes('no longer available');

      if (!isRetryableModelIssue) {
        break;
      }

      modelCooldowns.set(modelName, Date.now() + COOLDOWN_MS);
      logger.warn(
        { status, model: modelName, timedOut: isTimeoutOrAbort },
        'Gemini model unavailable or timed out, trying fallback model'
      );
    } finally {
      clearTimeout(attemptTimer);
    }
  }

  const err = lastErr || new Error('Gemini generation failed');
  const status = err.status || err.statusCode || 500;
  const errMsg = String(err.message || '');

  logger.error(
    {
      status,
      model: lastModel,
      error: errMsg.replace(apiKey, '[REDACTED]'),
    },
    'Gemini AI Tutor generation error'
  );

  let userFacingMessage = 'The AI Tutor encountered an unexpected issue. Please try again.';
  let errorCode = 'AI_ERROR';
  let httpStatus = 500;

  if (status === 429 || errMsg.includes('quota') || errMsg.includes('RESOURCE_EXHAUSTED')) {
    userFacingMessage = 'AI Tutor rate limit or quota exceeded. Please wait a moment before asking again.';
    errorCode = 'AI_RATE_LIMIT';
    httpStatus = 429;
  } else if (status === 404 || errMsg.includes('NOT_FOUND') || errMsg.includes('no longer available')) {
    userFacingMessage = `The configured AI model (${lastModel}) is unavailable. Please check GEMINI_MODEL in server .env.`;
    errorCode = 'AI_MODEL_NOT_FOUND';
    httpStatus = 503;
  } else if (status === 503 || errMsg.includes('high demand') || errMsg.includes('UNAVAILABLE')) {
    userFacingMessage = 'The AI Tutor is currently experiencing high demand. Please try again in a few moments.';
    errorCode = 'AI_SERVICE_UNAVAILABLE';
    httpStatus = 503;
  } else if (errMsg.includes('SAFETY') || errMsg.includes('blocked')) {
    userFacingMessage = 'Your request or the response was flagged by safety guidelines. Please rephrase your question.';
    errorCode = 'AI_SAFETY_BLOCKED';
    httpStatus = 400;
  } else if (status === 401 || status === 403 || errMsg.includes('API_KEY_INVALID')) {
    userFacingMessage = 'Invalid Gemini API key or API not enabled in Google AI Studio.';
    errorCode = 'AI_AUTH_ERROR';
    httpStatus = 500;
  }

  const wrappedError = new Error(userFacingMessage);
  wrappedError.code = errorCode;
  wrappedError.status = httpStatus;
  throw wrappedError;
}

