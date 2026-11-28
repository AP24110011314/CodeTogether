import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import * as Y from 'yjs';
import { io as Client } from 'socket.io-client';
import app from '../src/app.js';
import { server } from '../src/index.js';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { User } from '../src/models/User.js';
import { Room } from '../src/models/Room.js';
import { Document } from '../src/models/Document.js';
import { Snippet } from '../src/models/Snippet.js';
import { Message } from '../src/models/Message.js';
import { Snapshot } from '../src/models/Snapshot.js';
import { yjsManager } from '../src/services/yjsManager.js';

describe('Phase F — Extra Features (Templates, Public Snippets, Snapshots, Reactions)', () => {
  let userOwner, tokenOwner;
  let userEditor, tokenEditor;
  let userViewer, tokenViewer;
  let serverPort;
  let socketUrl;
  let activeSockets = [];

  const connectClient = (token) =>
    new Promise((resolve, reject) => {
      const client = Client(socketUrl, { auth: { token }, reconnection: false });
      client.on('connect', () => {
        activeSockets.push(client);
        resolve(client);
      });
      client.on('connect_error', reject);
    });

  beforeAll(async () => {
    await connectDB();
    await new Promise((resolve) => {
      server.listen(0, () => {
        serverPort = server.address().port;
        socketUrl = `http://localhost:${serverPort}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    for (const s of activeSockets) {
      if (s.connected) s.disconnect();
    }
    await User.deleteMany({ email: { $in: ['extra_o@test.com', 'extra_e@test.com', 'extra_v@test.com'] } });
    await Room.deleteMany({});
    await Document.deleteMany({});
    await Snippet.deleteMany({});
    await Message.deleteMany({});
    await Snapshot.deleteMany({});
    await new Promise((resolve) => server.close(resolve));
    await disconnectDB();
  });

  beforeEach(async () => {
    for (const s of activeSockets) {
      if (s.connected) s.disconnect();
    }
    activeSockets = [];
    await User.deleteMany({ email: { $in: ['extra_o@test.com', 'extra_e@test.com', 'extra_v@test.com'] } });
    await Room.deleteMany({});
    await Document.deleteMany({});
    await Snippet.deleteMany({});
    await Message.deleteMany({});
    await Snapshot.deleteMany({});
    yjsManager.docs.clear();

    const rO = await request(app).post('/api/auth/register').send({
      name: 'Extra Owner',
      email: 'extra_o@test.com',
      password: 'password123',
    });
    userOwner = rO.body.user;
    tokenOwner = rO.body.accessToken;

    const rE = await request(app).post('/api/auth/register').send({
      name: 'Extra Editor',
      email: 'extra_e@test.com',
      password: 'password123',
    });
    userEditor = rE.body.user;
    tokenEditor = rE.body.accessToken;

    const rV = await request(app).post('/api/auth/register').send({
      name: 'Extra Viewer',
      email: 'extra_v@test.com',
      password: 'password123',
    });
    userViewer = rV.body.user;
    tokenViewer = rV.body.accessToken;
  });

  describe('1. Language Starter Templates', () => {
    it('populates Y.Doc with language starter template when useTemplate=true', async () => {
      const res = await request(app)
        .post('/api/rooms')
        .set('Authorization', `Bearer ${tokenOwner}`)
        .send({ name: 'Python Template Room', language: 'python', useTemplate: true });

      expect(res.status).toBe(201);
      const doc = await yjsManager.getDoc(res.body.room.id);
      const text = doc.getText('monaco').toString();
      expect(text).toContain('def greet');
      expect(text).toContain('CodeTogether');
    });
  });

  describe('2. Public Read-Only Snippet Links', () => {
    it('allows owner to toggle public sharing, serves public read-only view, and blocks non-owners from toggling', async () => {
      const createRes = await request(app)
        .post('/api/snippets')
        .set('Authorization', `Bearer ${tokenOwner}`)
        .send({ title: 'Public Util', language: 'javascript', code: 'export const x = 1;', tags: ['util'] });
      const snippetId = createRes.body.snippet._id;

      // Non-owner cannot toggle sharing
      const forbiddenShare = await request(app)
        .post(`/api/snippets/${snippetId}/share`)
        .set('Authorization', `Bearer ${tokenEditor}`)
        .send({ isPublic: true });
      expect(forbiddenShare.status).toBe(403);

      // Owner enables sharing
      const shareRes = await request(app)
        .post(`/api/snippets/${snippetId}/share`)
        .set('Authorization', `Bearer ${tokenOwner}`)
        .send({ isPublic: true });
      expect(shareRes.status).toBe(200);
      expect(shareRes.body.snippet.isPublic).toBe(true);
      const token = shareRes.body.snippet.shareToken;
      expect(token).toBeTruthy();

      // Public unauthenticated fetch succeeds
      const pubRes = await request(app).get(`/api/snippets/public/${token}`);
      expect(pubRes.status).toBe(200);
      expect(pubRes.body.snippet.title).toBe('Public Util');
      expect(pubRes.body.snippet.code).toBe('export const x = 1;');

      // Owner disables sharing
      await request(app)
        .post(`/api/snippets/${snippetId}/share`)
        .set('Authorization', `Bearer ${tokenOwner}`)
        .send({ isPublic: false });

      const pubAfter = await request(app).get(`/api/snippets/public/${token}`);
      expect(pubAfter.status).toBe(404);
    });
  });

  describe('3. Versioned Document Snapshots & Restore', () => {
    it('creates checkpoints, enforces viewer restriction, and restores live Y.Doc with broadcast', async () => {
      const roomRes = await request(app)
        .post('/api/rooms')
        .set('Authorization', `Bearer ${tokenOwner}`)
        .send({ name: 'Snapshot Room', language: 'javascript', visibility: 'public' });
      const room = roomRes.body.room;

      await Room.findByIdAndUpdate(room.id, {
        $push: { members: { userId: userViewer.id, role: 'viewer', joinedAt: new Date() } },
      });

      const doc = await yjsManager.getDoc(room.id);
      doc.getText('monaco').insert(0, 'const v1 = true;');

      // Viewer cannot create snapshot
      const viewerCreate = await request(app)
        .post(`/api/rooms/${room.id}/snapshots`)
        .set('Authorization', `Bearer ${tokenViewer}`)
        .send({ label: 'Illegal checkpoint' });
      expect(viewerCreate.status).toBe(403);

      // Owner creates v1 snapshot
      const snapRes = await request(app)
        .post(`/api/rooms/${room.id}/snapshots`)
        .set('Authorization', `Bearer ${tokenOwner}`)
        .send({ label: 'Initial v1' });
      expect(snapRes.status).toBe(201);
      const snapId = snapRes.body.snapshot.id;

      // Mutate doc to v2
      doc.getText('monaco').delete(0, doc.getText('monaco').length);
      doc.getText('monaco').insert(0, 'const v2 = "broken";');

      // Connect editor socket to observe yjs:update on restore
      const clientEditor = await connectClient(tokenEditor);
      await new Promise((r) => clientEditor.emit('room:join', { slug: room.slug }, r));

      const clientDoc = new Y.Doc();
      const yjsRestorePromise = new Promise((resolve) => {
        clientEditor.on('yjs:update', (d) => {
          Y.applyUpdate(clientDoc, new Uint8Array(d.update), 'remote');
          if (clientDoc.getText('monaco').toString() === 'const v1 = true;') {
            resolve(true);
          }
        });
      });

      const restoreRes = await request(app)
        .post(`/api/rooms/${room.id}/snapshots/${snapId}/restore`)
        .set('Authorization', `Bearer ${tokenOwner}`);
      expect(restoreRes.status).toBe(200);
      expect(yjsManager.getText(room.id)).toBe('const v1 = true;');
      expect(await yjsRestorePromise).toBe(true);

      clientDoc.destroy();
    });
  });

  describe('4. Chat Emoji Reactions', () => {
    it('toggles valid emoji reactions, persists them, and rejects unsupported emojis', async () => {
      const roomRes = await request(app)
        .post('/api/rooms')
        .set('Authorization', `Bearer ${tokenOwner}`)
        .send({ name: 'Reaction Room', language: 'javascript', visibility: 'public' });
      const room = roomRes.body.room;

      const clientA = await connectClient(tokenOwner);
      const clientB = await connectClient(tokenEditor);
      await new Promise((r) => clientA.emit('room:join', { slug: room.slug }, r));
      await new Promise((r) => clientB.emit('room:join', { slug: room.slug }, r));

      const sendAck = await new Promise((r) =>
        clientA.emit('chat:send', { roomId: room.id, text: 'Great solution!' }, r)
      );
      const msgId = sendAck.message.id;

      // Unsupported emoji rejected
      const badAck = await new Promise((r) =>
        clientB.emit('chat:react', { roomId: room.id, messageId: msgId, emoji: '💩' }, r)
      );
      expect(badAck.ok).toBe(false);

      // Valid reaction broadcast & persisted
      const reactBroadcast = new Promise((resolve) => clientA.on('chat:reaction', resolve));
      const goodAck = await new Promise((r) =>
        clientB.emit('chat:react', { roomId: room.id, messageId: msgId, emoji: '🚀' }, r)
      );
      expect(goodAck.ok).toBe(true);
      expect(goodAck.reactions[0]).toEqual({ emoji: '🚀', userIds: [userEditor.id] });

      const evt = await reactBroadcast;
      expect(evt.messageId).toBe(msgId);
      expect(evt.reactions[0].emoji).toBe('🚀');

      // Toggle off
      const toggleOffAck = await new Promise((r) =>
        clientB.emit('chat:react', { roomId: room.id, messageId: msgId, emoji: '🚀' }, r)
      );
      expect(toggleOffAck.reactions).toEqual([]);
    });
  });
});
