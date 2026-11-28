import mongoose from 'mongoose';
import { z } from 'zod';
import { Message } from '../models/Message.js';
import { Room } from '../models/Room.js';
import { can, getUserRoleInRoom } from '../services/permissions.js';
import logger from '../utils/logger.js';

const RATE_LIMIT_WINDOW_MS = 10 * 1000; // 10 seconds
const MAX_MESSAGES_PER_WINDOW = 10;
const MAX_MESSAGE_LENGTH = 2000;

const ALLOWED_REACTIONS = ['👍', '❤️', '🎉', '🚀', '💡'];

const chatSendSchema = z.object({
  roomId: z.string().refine((id) => mongoose.Types.ObjectId.isValid(id), 'Invalid room ID'),
  text: z.string(),
});

const chatReactSchema = z.object({
  roomId: z.string().refine((id) => mongoose.Types.ObjectId.isValid(id), 'Invalid room ID'),
  messageId: z.string().refine((id) => mongoose.Types.ObjectId.isValid(id), 'Invalid message ID'),
  emoji: z.enum(ALLOWED_REACTIONS),
});

// Track message timestamps per user: userId -> Array<number>
const userMessageTimes = new Map();

export function checkChatRateLimit(userId) {
  const now = Date.now();
  const times = userMessageTimes.get(userId) || [];
  const windowStart = now - RATE_LIMIT_WINDOW_MS;

  const recent = times.filter((t) => t > windowStart);
  if (recent.length >= MAX_MESSAGES_PER_WINDOW) {
    userMessageTimes.set(userId, recent);
    return false;
  }

  recent.push(now);
  userMessageTimes.set(userId, recent);
  return true;
}

export function clearChatRateLimits() {
  userMessageTimes.clear();
}

export async function broadcastSystemMessage(io, roomId, text) {
  try {
    const message = await Message.create({
      roomId,
      userId: null,
      type: 'system',
      text,
    });

    const payload = {
      id: message._id.toString(),
      roomId: roomId.toString(),
      userId: null,
      name: 'System',
      color: '#64748b',
      type: 'system',
      text,
      createdAt: message.createdAt.toISOString(),
    };

    io.to(`room:${roomId}`).emit('chat:message', payload);
    return payload;
  } catch (err) {
    logger.error({ err, roomId }, 'Failed to broadcast system message');
  }
}

export function registerChatHandlers(io, socket) {
  const user = socket.data.user;

  socket.on('chat:send', async (payload, callback) => {
    try {
      const parsed = chatSendSchema.safeParse(payload || {});
      if (!parsed.success) {
        const error = { code: 'INVALID_PAYLOAD', message: 'Valid Room ID and text are required' };
        socket.emit('room:error', error);
        if (typeof callback === 'function') callback({ ok: false, error });
        return;
      }
      const { roomId, text } = parsed.data;

      if (typeof text !== 'string' || text.trim().length === 0) {
        const error = { code: 'INVALID_MESSAGE', message: 'Message cannot be empty' };
        socket.emit('room:error', error);
        if (typeof callback === 'function') callback({ ok: false, error });
        return;
      }

      if (text.length > MAX_MESSAGE_LENGTH) {
        const error = {
          code: 'MESSAGE_TOO_LONG',
          message: `Message exceeds maximum limit of ${MAX_MESSAGE_LENGTH} characters`,
        };
        socket.emit('room:error', error);
        if (typeof callback === 'function') callback({ ok: false, error });
        return;
      }

      const room = await Room.findById(roomId);
      if (!room) {
        const error = { code: 'ROOM_NOT_FOUND', message: 'Room not found' };
        socket.emit('room:error', error);
        if (typeof callback === 'function') callback({ ok: false, error });
        return;
      }

      const role = getUserRoleInRoom(room, user.id);
      if (!can(role, 'chat')) {
        const error = {
          code: 'FORBIDDEN',
          message: 'You do not have permission to chat in this room',
        };
        socket.emit('room:error', error);
        if (typeof callback === 'function') callback({ ok: false, error });
        return;
      }

      // Rate limit check: 10 messages / 10s per user
      if (!checkChatRateLimit(user.id)) {
        const error = {
          code: 'RATE_LIMITED',
          message: 'You are sending messages too quickly (max 10 messages per 10s)',
        };
        socket.emit('room:error', error);
        if (typeof callback === 'function') callback({ ok: false, error });
        return;
      }

      const savedMessage = await Message.create({
        roomId: room._id,
        userId: user.id,
        type: 'user',
        text: text.trim(),
      });

      const messagePayload = {
        id: savedMessage._id.toString(),
        roomId: roomId.toString(),
        userId: user.id,
        name: user.name,
        color: user.color || '#38bdf8',
        type: 'user',
        text: savedMessage.text,
        reactions: [],
        createdAt: savedMessage.createdAt.toISOString(),
      };

      io.to(`room:${roomId}`).emit('chat:message', messagePayload);

      if (typeof callback === 'function') {
        callback({ ok: true, message: messagePayload });
      }
    } catch (err) {
      logger.error({ err }, 'Error in chat:send');
      const error = { code: 'SERVER_ERROR', message: 'Failed to send message' };
      socket.emit('room:error', error);
      if (typeof callback === 'function') callback({ ok: false, error });
    }
  });

  socket.on('chat:react', async (payload, callback) => {
    try {
      const parsed = chatReactSchema.safeParse(payload || {});
      if (!parsed.success) {
        const error = { code: 'INVALID_PAYLOAD', message: 'Valid roomId, messageId, and emoji are required' };
        if (typeof callback === 'function') callback({ ok: false, error });
        return;
      }
      const { roomId, messageId, emoji } = parsed.data;

      const room = await Room.findById(roomId);
      if (!room) {
        const error = { code: 'ROOM_NOT_FOUND', message: 'Room not found' };
        if (typeof callback === 'function') callback({ ok: false, error });
        return;
      }

      const role = getUserRoleInRoom(room, user.id);
      if (!can(role, 'chat')) {
        const error = { code: 'FORBIDDEN', message: 'You do not have permission to react in this room' };
        if (typeof callback === 'function') callback({ ok: false, error });
        return;
      }

      const message = await Message.findOne({ _id: messageId, roomId: room._id });
      if (!message) {
        const error = { code: 'MESSAGE_NOT_FOUND', message: 'Message not found' };
        if (typeof callback === 'function') callback({ ok: false, error });
        return;
      }

      const reactions = Array.isArray(message.reactions) ? [...message.reactions] : [];
      const idx = reactions.findIndex((r) => r.emoji === emoji);
      if (idx === -1) {
        reactions.push({ emoji, userIds: [user.id] });
      } else {
        const existingUserIds = (reactions[idx].userIds || []).map((id) => id.toString());
        if (existingUserIds.includes(user.id)) {
          const nextIds = existingUserIds.filter((id) => id !== user.id);
          if (nextIds.length === 0) {
            reactions.splice(idx, 1);
          } else {
            reactions[idx].userIds = nextIds;
          }
        } else {
          reactions[idx].userIds = [...existingUserIds, user.id];
        }
      }

      message.reactions = reactions;
      await message.save();

      const formattedReactions = (message.reactions || []).map((r) => ({
        emoji: r.emoji,
        userIds: (r.userIds || []).map((uid) => uid.toString()),
      }));

      io.to(`room:${roomId}`).emit('chat:reaction', {
        roomId,
        messageId,
        reactions: formattedReactions,
      });

      if (typeof callback === 'function') {
        callback({ ok: true, reactions: formattedReactions });
      }
    } catch (err) {
      logger.error({ err }, 'Error in chat:react');
      if (typeof callback === 'function') callback({ ok: false, error: { code: 'SERVER_ERROR', message: 'Failed to react' } });
    }
  });
}

