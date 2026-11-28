import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { User } from '../src/models/User.js';
import * as aiTutorService from '../src/services/aiTutor.js';
import { env } from '../src/config/env.js';

describe('AI Tutor API (POST /api/ai-tutor/chat)', () => {
  let authToken;

  beforeAll(async () => {
    await connectDB();
    await User.deleteMany({ email: 'aitutor_test@example.com' });

    const res = await request(app).post('/api/auth/register').send({
      name: 'AI Learner',
      email: 'aitutor_test@example.com',
      password: 'password123',
    });
    authToken = res.body.accessToken;
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await User.deleteMany({ email: 'aitutor_test@example.com' });
    await disconnectDB();
  });

  it('rejects unauthenticated requests with 401 UNAUTHORIZED', async () => {
    const res = await request(app)
      .post('/api/ai-tutor/chat')
      .send({ message: 'Can you explain binary search?' });

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('rejects empty message with 400 VALIDATION_ERROR', async () => {
    const res = await request(app)
      .post('/api/ai-tutor/chat')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ message: '   ' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects excessively large message with 400 VALIDATION_ERROR', async () => {
    const hugeMessage = 'A'.repeat(9000);
    const res = await request(app)
      .post('/api/ai-tutor/chat')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ message: hugeMessage });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns 503 AI_NOT_CONFIGURED when GEMINI_API_KEY is not set', async () => {
    if (env.GEMINI_API_KEY) return; // Skip when live key is configured
    const res = await request(app)
      .post('/api/ai-tutor/chat')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ message: 'What is binary search?' });

    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('AI_NOT_CONFIGURED');
  });

  it('returns an intelligent tutor response for a valid prompt', async () => {
    if (!env.GEMINI_API_KEY) {
      vi.spyOn(aiTutorService, 'generateTutorReply').mockResolvedValueOnce({
        reply: 'Binary search has O(log n) worst-case time complexity by halving the search interval each step.',
        model: env.GEMINI_MODEL || 'gemini-3.5-flash',
      });
    }

    const res = await request(app)
      .post('/api/ai-tutor/chat')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        message: 'In one sentence, what is the time complexity of binary search?',
        context: {
          language: 'python',
          topic: 'Searching Algorithms',
        },
      });

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('reply');
    expect(res.body).toHaveProperty('model');
    expect(typeof res.body.reply).toBe('string');
    expect(res.body.reply.length).toBeGreaterThan(10);
  });
});
