import * as Y from 'yjs';
import { Snapshot } from '../models/Snapshot.js';
import { Room } from '../models/Room.js';
import { can, getUserRoleInRoom } from '../services/permissions.js';
import { yjsManager } from '../services/yjsManager.js';
import { broadcastSystemMessage } from '../sockets/chatHandlers.js';

const MAX_SNAPSHOTS_PER_ROOM = 20;

export async function getRoomSnapshots(req, res, next) {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    const room = await Room.findById(id);
    if (!room) {
      return res.status(404).json({ error: { code: 'ROOM_NOT_FOUND', message: 'Room not found' } });
    }

    const role = getUserRoleInRoom(room, userId);
    if (!can(role, 'read')) {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Access denied' } });
    }

    const raw = await Snapshot.find({ roomId: room._id })
      .sort({ createdAt: -1 })
      .limit(MAX_SNAPSHOTS_PER_ROOM)
      .populate('createdBy', 'name avatarColor')
      .lean();

    const snapshots = raw.map((s) => ({
      id: s._id.toString(),
      roomId: s.roomId.toString(),
      label: s.label,
      language: s.language,
      code: s.code,
      createdAt: s.createdAt.toISOString(),
      createdBy: s.createdBy
        ? {
            id: s.createdBy._id.toString(),
            name: s.createdBy.name,
            color: s.createdBy.avatarColor,
          }
        : null,
    }));

    return res.status(200).json({ snapshots });
  } catch (error) {
    next(error);
  }
}

export async function createRoomSnapshot(req, res, next) {
  try {
    const { id } = req.params;
    const { label } = req.body;
    const userId = req.user.id;

    const room = await Room.findById(id);
    if (!room) {
      return res.status(404).json({ error: { code: 'ROOM_NOT_FOUND', message: 'Room not found' } });
    }

    const role = getUserRoleInRoom(room, userId);
    if (!can(role, 'edit')) {
      return res.status(403).json({
        error: { code: 'FORBIDDEN', message: 'Only editors and owners can create snapshots' },
      });
    }

    const doc = await yjsManager.getDoc(room._id.toString());
    const code = doc.getText('monaco').toString();
    if (code.length > 102400) {
      return res.status(400).json({
        error: { code: 'DOCUMENT_TOO_LARGE', message: 'Document exceeds 100 KB snapshot limit' },
      });
    }

    const snapshot = await Snapshot.create({
      roomId: room._id,
      createdBy: userId,
      label,
      language: room.language || 'javascript',
      code,
    });

    // Enforce max 20 snapshots per room
    const oldSnapshots = await Snapshot.find({ roomId: room._id })
      .sort({ createdAt: -1 })
      .skip(MAX_SNAPSHOTS_PER_ROOM)
      .select('_id')
      .lean();
    if (oldSnapshots.length > 0) {
      await Snapshot.deleteMany({ _id: { $in: oldSnapshots.map((s) => s._id) } });
    }

    return res.status(201).json({
      snapshot: {
        id: snapshot._id.toString(),
        roomId: snapshot.roomId.toString(),
        label: snapshot.label,
        language: snapshot.language,
        code: snapshot.code,
        createdAt: snapshot.createdAt.toISOString(),
        createdBy: {
          id: req.user.id,
          name: req.user.name,
          color: req.user.avatarColor,
        },
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function restoreRoomSnapshot(req, res, next) {
  try {
    const { id, snapshotId } = req.params;
    const userId = req.user.id;

    const room = await Room.findById(id);
    if (!room) {
      return res.status(404).json({ error: { code: 'ROOM_NOT_FOUND', message: 'Room not found' } });
    }

    const role = getUserRoleInRoom(room, userId);
    if (!can(role, 'edit')) {
      return res.status(403).json({
        error: { code: 'FORBIDDEN', message: 'Only editors and owners can restore snapshots' },
      });
    }

    const snapshot = await Snapshot.findOne({ _id: snapshotId, roomId: room._id });
    if (!snapshot) {
      return res.status(404).json({ error: { code: 'SNAPSHOT_NOT_FOUND', message: 'Snapshot not found' } });
    }

    const roomIdStr = room._id.toString();
    const doc = await yjsManager.getDoc(roomIdStr);

    doc.transact(() => {
      const yText = doc.getText('monaco');
      if (yText.length > 0) {
        yText.delete(0, yText.length);
      }
      yText.insert(0, snapshot.code);
    }, 'snapshot-restore');

    const fullUpdate = Y.encodeStateAsUpdate(doc);
    await yjsManager.saveSnapshot(roomIdStr);

    const io = req.app.get('io');
    if (io) {
      io.to(`room:${roomIdStr}`).emit('yjs:update', {
        roomId: roomIdStr,
        update: fullUpdate,
      });
      await broadcastSystemMessage(io, roomIdStr, `${req.user.name} restored snapshot "${snapshot.label}"`);
    }

    return res.status(200).json({
      ok: true,
      restoredLabel: snapshot.label,
    });
  } catch (error) {
    next(error);
  }
}
