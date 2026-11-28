import mongoose from 'mongoose';
import { z } from 'zod';
import { Room } from '../models/Room.js';
import { Message } from '../models/Message.js';
import { can, getUserRoleInRoom } from '../services/permissions.js';
import { yjsManager } from '../services/yjsManager.js';
import { sendInitialAwareness, removeSocketAwareness } from './awarenessHandlers.js';
import { broadcastSystemMessage } from './chatHandlers.js';
import { cleanupUserRunsOnDisconnect } from './runHandlers.js';
import logger from '../utils/logger.js';

const joinPayloadSchema = z.object({
  slug: z.string().trim().min(1, 'Room slug is required').max(120),
  inviteToken: z.string().optional().nullable(),
  viewToken: z.string().optional().nullable(),
});

const leavePayloadSchema = z.object({
  roomId: z.string().refine((id) => mongoose.Types.ObjectId.isValid(id), 'Invalid room ID'),
});

const languagePayloadSchema = z.object({
  roomId: z.string().refine((id) => mongoose.Types.ObjectId.isValid(id), 'Invalid room ID'),
  language: z.string().trim().min(1).max(40),
});

export async function getRoomOnlineMembers(io, roomId) {
  const room = await Room.findById(roomId)
    .populate('members.userId', 'name email avatarColor');

  if (!room) return [];

  const roomSocketSet = io.sockets.adapter.rooms.get(`room:${roomId}`);
  const connectedUserIds = new Set();

  if (roomSocketSet) {
    for (const socketId of roomSocketSet) {
      const clientSocket = io.sockets.sockets.get(socketId);
      if (clientSocket?.data?.user?.id) {
        connectedUserIds.add(clientSocket.data.user.id.toString());
      }
    }
  }

  return room.members.map((m) => {
    const userObj = m.userId && typeof m.userId === 'object' ? m.userId : null;
    const userId = userObj?._id ? userObj._id.toString() : m.userId?.toString();
    return {
      userId,
      name: userObj?.name || 'Member',
      email: userObj?.email || '',
      color: userObj?.avatarColor || '#38bdf8',
      role: m.role,
      online: connectedUserIds.has(userId),
    };
  });
}

export function registerRoomHandlers(io, socket) {
  const user = socket.data.user;

  // room:join
  socket.on('room:join', async (payload, callback) => {
    try {
      const parsed = joinPayloadSchema.safeParse(payload || {});
      if (!parsed.success) {
        const error = { code: 'INVALID_REQUEST', message: 'Room slug is required' };
        socket.emit('room:error', error);
        if (typeof callback === 'function') callback({ ok: false, error });
        return;
      }
      const { slug, inviteToken, viewToken } = parsed.data;

      const room = await Room.findOne({ slug })
        .populate('ownerId', 'name email avatarColor')
        .populate('members.userId', 'name email avatarColor');

      if (!room) {
        const error = { code: 'ROOM_NOT_FOUND', message: 'Room not found' };
        socket.emit('room:error', error);
        if (typeof callback === 'function') callback({ ok: false, error });
        return;
      }

      let role = getUserRoleInRoom(room, user.id);

      if (room.visibility === 'private') {
        if (!role) {
          if (inviteToken && inviteToken === room.inviteToken) {
            role = 'editor';
            room.members.push({ userId: user.id, role, joinedAt: new Date() });
            await room.save();
          } else if (viewToken && viewToken === room.viewToken) {
            role = 'viewer';
            room.members.push({ userId: user.id, role, joinedAt: new Date() });
            await room.save();
          } else {
            const error = {
              code: 'FORBIDDEN',
              message: 'This room is private. Valid invite or view token required.',
            };
            socket.emit('room:error', error);
            if (typeof callback === 'function') callback({ ok: false, error });
            return;
          }
        }
      } else {
        if (!role) {
          role = room.defaultRole || 'editor';
          room.members.push({ userId: user.id, role, joinedAt: new Date() });
          await room.save();
        }
      }

      const roomId = room._id.toString();
      const wasAlreadyInRoom = socket.data.rooms.has(roomId);
      socket.join(`room:${roomId}`);
      socket.data.rooms.add(roomId);

      // Acquire Y.Doc ref once per socket membership
      await yjsManager.getDoc(roomId, { acquire: !wasAlreadyInRoom });

      const members = await getRoomOnlineMembers(io, roomId);

      // Broadcast updated member list to room
      io.to(`room:${roomId}`).emit('room:members', members);

      // Send existing awareness states to joining socket
      sendInitialAwareness(socket, roomId);

      // Broadcast system join chat message (avoid duplicate noise on reconnect in same socket)
      if (!wasAlreadyInRoom) {
        await broadcastSystemMessage(io, roomId, `${user.name} joined the room`);
      }

      // Load recent room messages (up to 50, chronological)
      const recentMessages = await Message.find({ roomId })
        .sort({ createdAt: -1 })
        .limit(50)
        .populate('userId', 'name avatarColor')
        .lean();

      const formattedMessages = recentMessages.reverse().map((m) => ({
        id: m._id.toString(),
        roomId: m.roomId.toString(),
        userId: m.userId?._id ? m.userId._id.toString() : (m.userId?.toString() || null),
        name: m.userId?.name || (m.type === 'system' ? 'System' : 'Unknown'),
        color: m.userId?.avatarColor || '#64748b',
        type: m.type,
        text: m.text,
        reactions: (m.reactions || []).map((r) => ({
          emoji: r.emoji,
          userIds: (r.userIds || []).map((uid) => uid.toString()),
        })),
        createdAt: m.createdAt.toISOString(),
      }));

      if (typeof callback === 'function') {
        callback({
          ok: true,
          room: {
            id: roomId,
            name: room.name,
            slug: room.slug,
            language: room.language,
            visibility: room.visibility,
            defaultRole: room.defaultRole,
            ownerId: room.ownerId,
          },
          role,
          members,
          messages: formattedMessages,
        });
      }
    } catch (err) {
      logger.error({ err }, 'Error in room:join');
      const error = { code: 'SERVER_ERROR', message: 'Failed to join room' };
      socket.emit('room:error', error);
      if (typeof callback === 'function') callback({ ok: false, error });
    }
  });

  // room:leave
  socket.on('room:leave', async (payload, callback) => {
    try {
      const parsed = leavePayloadSchema.safeParse(payload || {});
      if (!parsed.success) return;
      const { roomId } = parsed.data;

      if (!socket.data.rooms.has(roomId)) {
        if (typeof callback === 'function') callback({ ok: true });
        return;
      }

      removeSocketAwareness(io, socket, roomId);
      await broadcastSystemMessage(io, roomId, `${user.name} left the room`);
      socket.leave(`room:${roomId}`);
      socket.data.rooms.delete(roomId);
      yjsManager.releaseDoc(roomId);
      cleanupUserRunsOnDisconnect(io, roomId, user.id, 1000);

      const members = await getRoomOnlineMembers(io, roomId);
      io.to(`room:${roomId}`).emit('room:members', members);

      if (typeof callback === 'function') {
        callback({ ok: true });
      }
    } catch (err) {
      logger.error({ err }, 'Error in room:leave');
    }
  });

  // room:language
  socket.on('room:language', async (payload) => {
    try {
      const parsed = languagePayloadSchema.safeParse(payload || {});
      if (!parsed.success) {
        return socket.emit('room:error', {
          code: 'VALIDATION_ERROR',
          message: 'Invalid language update payload',
        });
      }
      const { roomId, language } = parsed.data;

      const room = await Room.findById(roomId);
      if (!room) {
        return socket.emit('room:error', { code: 'ROOM_NOT_FOUND', message: 'Room not found' });
      }

      const role = getUserRoleInRoom(room, user.id);
      if (!can(role, 'change_language')) {
        return socket.emit('room:error', {
          code: 'FORBIDDEN',
          message: 'You do not have permission to change the language in this room',
        });
      }

      room.language = language;
      await room.save();

      io.to(`room:${roomId}`).emit('room:language', { language });
    } catch (err) {
      logger.error({ err }, 'Error in room:language');
    }
  });
}

