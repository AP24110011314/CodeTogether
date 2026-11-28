import mongoose from 'mongoose';
import { z } from 'zod';
import { ExecutionRun } from '../models/ExecutionRun.js';
import { Room } from '../models/Room.js';
import { can, getUserRoleInRoom } from '../services/permissions.js';
import { yjsManager } from '../services/yjsManager.js';
import { execute, isLanguageAvailable } from '../services/sandbox/index.js';
import { enqueueRun, checkEligibility } from '../services/sandbox/runQueue.js';
import logger from '../utils/logger.js';

const runStartSchema = z.object({
  roomId: z.string().refine((id) => mongoose.Types.ObjectId.isValid(id), 'Invalid room ID'),
  language: z.string().trim().max(40).optional(),
  stdin: z.string().max(10240).optional().default(''),
});

const runCancelSchema = z.object({
  roomId: z.string().refine((id) => mongoose.Types.ObjectId.isValid(id), 'Invalid room ID'),
  runId: z.string().optional(),
});

// Active AbortControllers keyed by runId -> { controller, userId, roomId }
const activeRunControllers = new Map();

export function registerRunHandlers(io, socket) {
  const user = socket.data.user;

  socket.on('run:cancel', async (payload, callback) => {
    try {
      const parsed = runCancelSchema.safeParse(payload || {});
      if (!parsed.success) {
        if (typeof callback === 'function') callback({ ok: false, error: 'Invalid cancel request' });
        return;
      }
      const { roomId, runId } = parsed.data;

      const room = await Room.findById(roomId);
      if (!room) {
        if (typeof callback === 'function') callback({ ok: false, error: 'Room not found' });
        return;
      }
      const role = getUserRoleInRoom(room, user.id);

      let cancelledCount = 0;
      for (const [id, entry] of activeRunControllers.entries()) {
        if (entry.roomId === roomId && (!runId || id === runId)) {
          if (entry.userId === user.id || role === 'owner') {
            entry.controller.abort();
            cancelledCount += 1;
          }
        }
      }

      if (typeof callback === 'function') {
        callback({ ok: cancelledCount > 0, cancelledCount });
      }
    } catch (err) {
      logger.error({ err }, 'Error in run:cancel handler');
      if (typeof callback === 'function') callback({ ok: false, error: 'Failed to cancel run' });
    }
  });

  socket.on('run:start', async (payload, callback) => {
    try {
      const parsed = runStartSchema.safeParse(payload || {});
      if (!parsed.success) {
        socket.emit('run:rejected', {
          reason: 'unsupported',
          message: 'Valid Room ID, language, and stdin (<=10KB) are required',
        });
        if (typeof callback === 'function') callback({ ok: false, error: 'Invalid run request' });
        return;
      }
      const { roomId, language, stdin } = parsed.data;

      const room = await Room.findById(roomId);
      if (!room) {
        socket.emit('run:rejected', {
          reason: 'unsupported',
          message: 'Room not found',
        });
        if (typeof callback === 'function') callback({ ok: false, error: 'Room not found' });
        return;
      }

      // Role check: editor or owner required
      const role = getUserRoleInRoom(room, user.id);
      if (!can(role, 'run')) {
        socket.emit('run:rejected', {
          reason: 'forbidden',
          message: 'You do not have permission to execute code in this room',
        });
        if (typeof callback === 'function') callback({ ok: false, error: 'Forbidden' });
        return;
      }

      // Determine language
      const targetLang = (language || room.language || 'javascript').toLowerCase().trim();
      if (!isLanguageAvailable(targetLang)) {
        socket.emit('run:rejected', {
          reason: 'unsupported',
          message: `Language '${targetLang}' is not available on this server`,
        });
        if (typeof callback === 'function') callback({ ok: false, error: 'Unsupported language' });
        return;
      }

      // Check eligibility (rate limit + queue capacity + single concurrent run per user)
      const eligibility = checkEligibility(user.id);
      if (!eligibility.allowed) {
        socket.emit('run:rejected', {
          reason: eligibility.reason,
          message: eligibility.message,
        });
        if (typeof callback === 'function') callback({ ok: false, error: eligibility.message });
        return;
      }

      // Source code is ALWAYS read from the server-side Y.Doc
      let code = yjsManager.getText(roomId);
      if (!code) {
        const doc = await yjsManager.getDoc(roomId);
        code = doc.getText('monaco').toString();
      }

      if (code.length > 100 * 1024) {
        socket.emit('run:rejected', {
          reason: 'unsupported',
          message: 'Code exceeds 100 KB limit',
        });
        if (typeof callback === 'function') callback({ ok: false, error: 'Code exceeds 100 KB limit' });
        return;
      }

      const by = {
        id: user.id,
        name: user.name,
        color: user.color,
      };

      // Create queued record in DB
      const cleanStdin = typeof stdin === 'string' ? stdin.slice(0, 10240) : '';
      const runDoc = await ExecutionRun.create({
        roomId: room._id,
        userId: user.id,
        language: targetLang,
        code,
        stdin: cleanStdin,
        status: 'queued',
      });
      const runId = runDoc._id.toString();

      // Emit run:queued to the entire room
      io.to(`room:${roomId}`).emit('run:queued', {
        runId,
        position: eligibility.position,
        by,
      });

      if (typeof callback === 'function') {
        callback({ ok: true, runId, position: eligibility.position });
      }

      // Queue and execute task
      const controller = new AbortController();
      activeRunControllers.set(runId, { controller, userId: user.id, roomId });

      enqueueRun({
        userId: user.id,
        onStarted: async () => {
          try {
            await ExecutionRun.findByIdAndUpdate(runId, { status: 'running' });
            io.to(`room:${roomId}`).emit('run:started', { runId, by });
          } catch (err) {
            logger.error({ err, runId }, 'Failed to emit or update run:started');
          }
        },
        task: async () => {
          let result;
          try {
            result = await execute({
              language: targetLang,
              code,
              stdin: cleanStdin,
              signal: controller.signal,
            });
          } catch (execErr) {
            logger.error({ err: execErr, runId }, 'Unexpected runner error during execution');
            result = {
              status: 'error',
              stdout: '',
              stderr: `Execution failed: ${execErr.message}`,
              exitCode: 1,
              durationMs: 0,
              truncated: false,
            };
          } finally {
            activeRunControllers.delete(runId);
          }

          try {
            await ExecutionRun.findByIdAndUpdate(runId, {
              status: result.status,
              stdout: result.stdout,
              stderr: result.stderr,
              exitCode: result.exitCode,
              durationMs: result.durationMs,
              truncated: result.truncated,
            });

            io.to(`room:${roomId}`).emit('run:result', {
              runId,
              id: runId,
              language: targetLang,
              status: result.status,
              stdout: result.stdout,
              stderr: result.stderr,
              exitCode: result.exitCode,
              durationMs: result.durationMs,
              truncated: result.truncated,
              by,
              createdAt: runDoc.createdAt.toISOString(),
            });
          } catch (dbErr) {
            logger.error({ err: dbErr, runId }, 'Failed to persist run results to DB');
          }

          return result;
        },
      });
    } catch (err) {
      logger.error({ err }, 'Error in run:start handler');
      socket.emit('run:rejected', {
        reason: err.reason || 'unsupported',
        message: err.message || 'Execution request failed',
      });
      if (typeof callback === 'function') {
        callback({ ok: false, error: err.message });
      }
    }
  });
}
