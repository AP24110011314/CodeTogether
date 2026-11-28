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
  cols: z.number().int().min(20).max(300).optional(),
  rows: z.number().int().min(5).max(100).optional(),
});

const runInputSchema = z.object({
  runId: z.string().refine((id) => mongoose.Types.ObjectId.isValid(id), 'Invalid run ID'),
  data: z.string().min(1, 'Input data cannot be empty').max(4096, 'Input chunk exceeds 4 KB limit'),
});

const runResizeSchema = z.object({
  runId: z.string().refine((id) => mongoose.Types.ObjectId.isValid(id), 'Invalid run ID'),
  cols: z.number().int().min(20).max(300),
  rows: z.number().int().min(5).max(100),
});

const runStopSchema = z.object({
  runId: z.string().refine((id) => mongoose.Types.ObjectId.isValid(id), 'Invalid run ID'),
});

const runCancelSchema = z.object({
  roomId: z.string().refine((id) => mongoose.Types.ObjectId.isValid(id), 'Invalid room ID'),
  runId: z.string().optional(),
});

// Active run registry: runId -> { controller, session, userId, roomId }
const activeRunsById = new Map();
// Per-room lock: roomId -> runId (only 1 active/queued run per room)
const activeRoomRunId = new Map();
// Disconnect grace timers: `${roomId}:${userId}` -> Timeout
const disconnectGraceTimers = new Map();

function cancelDisconnectGrace(roomId, userId) {
  const key = `${roomId}:${userId}`;
  const timer = disconnectGraceTimers.get(key);
  if (timer) {
    clearTimeout(timer);
    disconnectGraceTimers.delete(key);
  }
}

export function cleanupUserRunsOnDisconnect(io, roomId, userId, graceMs = 3000) {
  const activeId = activeRoomRunId.get(roomId);
  if (!activeId) return;
  const entry = activeRunsById.get(activeId);
  if (!entry || entry.userId !== userId) return;

  // Check if user still has another open socket in this room
  const roomSocketSet = io.sockets.adapter.rooms.get(`room:${roomId}`);
  if (roomSocketSet) {
    for (const sid of roomSocketSet) {
      const s = io.sockets.sockets.get(sid);
      if (s?.data?.user?.id === userId) {
        return; // Still connected via another tab/socket
      }
    }
  }

  const key = `${roomId}:${userId}`;
  cancelDisconnectGrace(roomId, userId);

  const timer = setTimeout(() => {
    disconnectGraceTimers.delete(key);
    // Re-check whether user reconnected in the meantime
    const currentSet = io.sockets.adapter.rooms.get(`room:${roomId}`);
    if (currentSet) {
      for (const sid of currentSet) {
        const s = io.sockets.sockets.get(sid);
        if (s?.data?.user?.id === userId) {
          return;
        }
      }
    }
    const currentEntry = activeRunsById.get(activeId);
    if (currentEntry) {
      logger.info({ roomId, userId, runId: activeId }, 'Stopping orphaned run after client disconnect grace period');
      if (currentEntry.session) {
        currentEntry.session.stop('stopped');
      } else {
        currentEntry.controller.abort('stopped');
      }
    }
  }, graceMs);

  disconnectGraceTimers.set(key, timer);
}

export function registerRunHandlers(io, socket) {
  const user = socket.data.user;

  socket.on('run:input', async (payload, callback) => {
    try {
      const parsed = runInputSchema.safeParse(payload || {});
      if (!parsed.success) {
        if (typeof callback === 'function') callback({ ok: false, error: 'Valid runId and data (<=4KB) required' });
        return;
      }
      const { runId, data } = parsed.data;

      const entry = activeRunsById.get(runId);
      if (!entry) {
        if (typeof callback === 'function') callback({ ok: false, error: 'No active run with this ID' });
        return;
      }

      const room = await Room.findById(entry.roomId);
      if (!room) {
        if (typeof callback === 'function') callback({ ok: false, error: 'Room not found' });
        return;
      }

      const role = getUserRoleInRoom(room, user.id);
      if (!can(role, 'run') || (entry.userId !== user.id && role !== 'owner')) {
        socket.emit('room:error', {
          code: 'FORBIDDEN',
          message: 'Only the runner or room owner may send terminal input',
        });
        if (typeof callback === 'function') callback({ ok: false, error: 'Forbidden' });
        return;
      }

      if (!entry.session) {
        if (typeof callback === 'function') callback({ ok: false, error: 'Process is still starting' });
        return;
      }

      const accepted = entry.session.writeInput(data);
      if (typeof callback === 'function') callback({ ok: accepted });
    } catch (err) {
      logger.error({ err }, 'Error in run:input handler');
      if (typeof callback === 'function') callback({ ok: false, error: 'Failed to send input' });
    }
  });

  socket.on('run:resize', async (payload, callback) => {
    try {
      const parsed = runResizeSchema.safeParse(payload || {});
      if (!parsed.success) {
        if (typeof callback === 'function') callback({ ok: false, error: 'Invalid resize payload' });
        return;
      }
      const { runId, cols, rows } = parsed.data;
      const entry = activeRunsById.get(runId);
      if (!entry || !entry.session) {
        if (typeof callback === 'function') callback({ ok: false });
        return;
      }

      const room = await Room.findById(entry.roomId);
      if (!room) return;
      const role = getUserRoleInRoom(room, user.id);
      if (!can(role, 'run') || (entry.userId !== user.id && role !== 'owner')) {
        if (typeof callback === 'function') callback({ ok: false, error: 'Forbidden' });
        return;
      }

      entry.session.resize(cols, rows);
      if (typeof callback === 'function') callback({ ok: true });
    } catch (err) {
      logger.error({ err }, 'Error in run:resize handler');
    }
  });

  socket.on('run:stop', async (payload, callback) => {
    try {
      const parsed = runStopSchema.safeParse(payload || {});
      if (!parsed.success) {
        if (typeof callback === 'function') callback({ ok: false, error: 'Valid runId is required' });
        return;
      }
      const { runId } = parsed.data;
      const entry = activeRunsById.get(runId);
      if (!entry) {
        if (typeof callback === 'function') callback({ ok: false, error: 'Run not active' });
        return;
      }

      const room = await Room.findById(entry.roomId);
      if (!room) {
        if (typeof callback === 'function') callback({ ok: false, error: 'Room not found' });
        return;
      }
      const role = getUserRoleInRoom(room, user.id);
      if (!can(role, 'run') || (entry.userId !== user.id && role !== 'owner')) {
        if (typeof callback === 'function') callback({ ok: false, error: 'Forbidden' });
        return;
      }

      if (entry.session) {
        entry.session.stop('stopped');
      } else {
        entry.controller.abort('stopped');
      }
      if (typeof callback === 'function') callback({ ok: true });
    } catch (err) {
      logger.error({ err }, 'Error in run:stop handler');
      if (typeof callback === 'function') callback({ ok: false, error: 'Failed to stop run' });
    }
  });

  // Backward-compatible cancel event (used by earlier clients & Phase 8 test)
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
      for (const [id, entry] of activeRunsById.entries()) {
        if (entry.roomId === roomId && (!runId || id === runId)) {
          if (entry.userId === user.id || role === 'owner') {
            if (entry.session) {
              entry.session.stop('cancelled');
            } else {
              entry.controller.abort('cancelled');
            }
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
      const { roomId, language, stdin, cols, rows } = parsed.data;

      const room = await Room.findById(roomId);
      if (!room) {
        socket.emit('run:rejected', { reason: 'unsupported', message: 'Room not found' });
        if (typeof callback === 'function') callback({ ok: false, error: 'Room not found' });
        return;
      }

      const role = getUserRoleInRoom(room, user.id);
      if (!can(role, 'run')) {
        socket.emit('run:rejected', {
          reason: 'forbidden',
          message: 'You do not have permission to execute code in this room',
        });
        if (typeof callback === 'function') callback({ ok: false, error: 'Forbidden' });
        return;
      }

      const targetLang = (language || room.language || 'javascript').toLowerCase().trim();
      if (!isLanguageAvailable(targetLang)) {
        socket.emit('run:rejected', {
          reason: 'unsupported',
          message: `Language '${targetLang}' is not available on this server`,
        });
        if (typeof callback === 'function') callback({ ok: false, error: 'Unsupported language' });
        return;
      }

      // Enforce 1 active run per room
      if (activeRoomRunId.has(roomId)) {
        const msg = 'A program is already running in this room. Wait for it to finish or stop it.';
        socket.emit('run:rejected', { reason: 'rate_limit', message: msg });
        if (typeof callback === 'function') callback({ ok: false, error: msg });
        return;
      }

      const eligibility = checkEligibility(user.id);
      if (!eligibility.allowed) {
        socket.emit('run:rejected', {
          reason: eligibility.reason,
          message: eligibility.message,
        });
        if (typeof callback === 'function') callback({ ok: false, error: eligibility.message });
        return;
      }

      let code = yjsManager.getText(roomId);
      if (!code) {
        const doc = await yjsManager.getDoc(roomId);
        code = doc.getText('monaco').toString();
      }

      if (code.length > 100 * 1024) {
        socket.emit('run:rejected', { reason: 'unsupported', message: 'Code exceeds 100 KB limit' });
        if (typeof callback === 'function') callback({ ok: false, error: 'Code exceeds 100 KB limit' });
        return;
      }

      const by = { id: user.id, name: user.name, color: user.color };
      const cleanStdin = typeof stdin === 'string' ? stdin.slice(0, 10240) : '';
      const runDoc = await ExecutionRun.create({
        roomId: room._id,
        userId: user.id,
        language: targetLang,
        code,
        stdin: cleanStdin,
        status: 'queued',
        interactiveMode: 'pty',
      });
      const runId = runDoc._id.toString();

      cancelDisconnectGrace(roomId, user.id);
      const controller = new AbortController();
      activeRoomRunId.set(roomId, runId);
      activeRunsById.set(runId, { controller, session: null, userId: user.id, roomId });

      io.to(`room:${roomId}`).emit('run:queued', {
        runId,
        position: eligibility.position,
        by,
      });

      if (typeof callback === 'function') {
        callback({ ok: true, runId, position: eligibility.position });
      }

      let resolvedMode = 'pty';

      enqueueRun({
        userId: user.id,
        onStarted: async () => {
          try {
            await ExecutionRun.findByIdAndUpdate(runId, { status: 'running' });
            io.to(`room:${roomId}`).emit('run:started', {
              runId,
              by,
              language: targetLang,
            });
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
              interactive: true,
              cols,
              rows,
              onMode: (mode) => {
                resolvedMode = mode;
                io.to(`room:${roomId}`).emit('run:started', {
                  runId,
                  by,
                  language: targetLang,
                  mode,
                });
              },
              onOutput: (stream, data) => {
                io.to(`room:${roomId}`).emit('run:output', {
                  runId,
                  stream,
                  data,
                });
              },
              registerSession: (session) => {
                const entry = activeRunsById.get(runId);
                if (entry) {
                  entry.session = session;
                }
              },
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
              interactiveMode: resolvedMode,
            };
          } finally {
            activeRunsById.delete(runId);
            if (activeRoomRunId.get(roomId) === runId) {
              activeRoomRunId.delete(roomId);
            }
            cancelDisconnectGrace(roomId, user.id);
          }

          try {
            const finalMode = result.interactiveMode || resolvedMode || 'pty';
            await ExecutionRun.findByIdAndUpdate(runId, {
              status: result.status,
              stdout: result.stdout,
              stderr: result.stderr,
              exitCode: result.exitCode,
              durationMs: result.durationMs,
              truncated: result.truncated,
              interactiveMode: finalMode,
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
              interactiveMode: finalMode,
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
