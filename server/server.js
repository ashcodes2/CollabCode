const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const mongoose = require('mongoose');
const Y = require('yjs');
const crypto = require('crypto');
const authRoutes = require('./routes/auth');
const projectRoutes = require('./routes/projects');
const executeRoutes = require('./routes/execute');
const aiChatRoutes = require('./routes/aiChat');
const { setupTerminalGateway } = require('./terminalGateway');
const { createLiveServerRouter, notifyRoomReload } = require('./liveServer');

// Allowed origins: localhost + any Vercel deployment + custom override via env
const ALLOWED_ORIGINS = [
  'http://localhost:5173',
  'http://localhost:5174',
  'http://localhost:5175',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:5174',
  'http://127.0.0.1:5175',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'https://collabcode-editor.vercel.app',
  /\.vercel\.app$/,
  ...(process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(',') : []),
];

// Production environment validation
if (process.env.NODE_ENV === 'production') {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET === 'super-secret-key-change-in-prod') {
    console.error('FATAL: JWT_SECRET environment variable is required and must not use the default secret in production.');
    process.exit(1);
  }
}

const app = express();
app.disable('x-powered-by');

// Security headers
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  next();
});

const corsConfig = process.env.NODE_ENV === 'production'
  ? { origin: ALLOWED_ORIGINS, credentials: true }
  : { origin: true, credentials: true };

app.use(cors(corsConfig));
app.use(express.json({ limit: '2mb' }));

// Healthcheck & root status
app.get('/health', (req, res) => res.json({
  status: 'ok',
  uptime: process.uptime(),
  db: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected'
}));
app.get('/', (req, res) => res.json({ message: 'CollabCode API & Socket Server running', status: 'ok' }));

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/projects', projectRoutes);
app.use('/api/execute', executeRoutes);
app.use('/api/ai', aiChatRoutes);

// Connect to MongoDB
mongoose.connect(process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/collab-editor')
  .then(() => console.log('Connected to MongoDB'))
  .catch(err => console.error('MongoDB connection error:', err));

const server = http.createServer(app);
const io = new Server(server, {
  cors: corsConfig,
  maxHttpBufferSize: 2e6, // 2MB payload cap
  pingTimeout: 20000,
  pingInterval: 10000,
});

// Setup Interactive Terminal Gateway
setupTerminalGateway(io);

// ── Per-room state ────────────────────────────────────────────────────────────
// Room metadata: roomId -> { adminSocketId, adminToken, members: Set<socketId>, editors: Set<socketId>, cleanupTimer, adminReconnectTimer }
const rooms = new Map();

// Per-room, per-file Yjs docs: roomId -> Map<filePath, Y.Doc>
const roomFileDocs = new Map();

// Persisted file tree per room so late-joining guests see all created files
const fileTrees = new Map();

// Live Server Router
app.use('/api/live-server', createLiveServerRouter(fileTrees));

/** Get or create the per-file doc map for a room */
function getRoomDocs(roomId) {
  if (!roomFileDocs.has(roomId)) roomFileDocs.set(roomId, new Map());
  return roomFileDocs.get(roomId);
}

/** Get or create a Y.Doc for a specific file in a room */
function getFileDoc(roomId, fileName) {
  const docs = getRoomDocs(roomId);
  if (!docs.has(fileName)) docs.set(fileName, new Y.Doc());
  return docs.get(fileName);
}

/** Sanitize file paths to prevent directory traversal */
function sanitizePath(filePath) {
  if (typeof filePath !== 'string') return null;
  const clean = filePath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (clean.includes('..') || clean.length > 255) return null;
  return clean;
}

/** Timing-safe comparison to prevent timing attacks on adminToken verification */
function verifyAdminToken(providedToken, actualToken) {
  if (typeof providedToken !== 'string' || typeof actualToken !== 'string') return false;
  const bufA = Buffer.from(providedToken, 'utf8');
  const bufB = Buffer.from(actualToken, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function hashRoomPassword(password) {
  if (typeof password !== 'string' || !password.trim()) return null;
  return crypto.createHash('sha256').update(password.trim()).digest('hex');
}

function verifyRoomPassword(provided, expectedHash) {
  if (!expectedHash) return true;
  if (typeof provided !== 'string' || !provided.trim()) return false;
  const providedHash = hashRoomPassword(provided);
  return verifyAdminToken(providedHash, expectedHash);
}

const COLLAB_COLORS = [
  '#818cf8', '#34d399', '#f472b6', '#fbbf24', '#38bdf8',
  '#fb7185', '#a78bfa', '#2dd4bf', '#f97316', '#a3e635',
];

function assignParticipantColor(room) {
  const used = new Set();
  if (room?.participants) {
    room.participants.forEach((p) => {
      if (p.online && p.color) used.add(p.color);
    });
  }
  const available = COLLAB_COLORS.find((c) => !used.has(c));
  if (available) return available;
  const idx = room?.participants ? room.participants.size % COLLAB_COLORS.length : 0;
  return COLLAB_COLORS[idx];
}

function ensureParentFoldersInTree(tree, targetPath) {
  if (!tree || typeof targetPath !== 'string') return;
  const parts = targetPath.split('/').filter(Boolean);
  for (let i = 0; i < parts.length - 1; i++) {
    const folderPath = parts.slice(0, i + 1).join('/');
    if (!tree[folderPath]) {
      tree[folderPath] = {
        type: 'folder',
        name: parts[i],
        language: 'plaintext',
        value: '',
      };
    }
  }
}

function broadcastRoomParticipants(roomId) {
  const room = rooms.get(roomId);
  if (!room || !room.participants) return;
  const now = Date.now();
  const list = [];
  room.participants.forEach((p, sid) => {
    // Keep offline entries for up to 2 minutes so Collaborators panel can display online/offline status
    if (!p.online && now - (p.lastActiveAt || p.joinedAt || now) > 120000) {
      room.participants.delete(sid);
      return;
    }
    const role = room.adminSocketId === sid ? 'admin' : room.editors.has(sid) ? 'editor' : 'viewer';
    p.role = role;
    list.push({ ...p, role });
  });
  list.sort((a, b) => {
    if (a.role === 'admin' && b.role !== 'admin') return -1;
    if (b.role === 'admin' && a.role !== 'admin') return 1;
    if (a.online !== b.online) return a.online ? -1 : 1;
    return (a.joinedAt || 0) - (b.joinedAt || 0);
  });
  const onlineCount = list.filter((p) => p.online).length;
  io.to(roomId).emit('room-participants', {
    participants: list,
    onlineCount,
    attributions: (room.recentAttributions || []).slice(0, 15),
  });
}

// ─────────────────────────────────────────────────────────────────────────────
io.on('connection', (socket) => {
  console.log(`User connected: ${socket.id}`);

  socket.on('join-room', (data) => {
    let roomId = null;
    let clientAdminToken = null;
    let clientPassword = null;
    let displayName = null;
    let forceReadOnly = false;

    if (typeof data === 'string') {
      roomId = data.trim();
    } else if (data && typeof data === 'object') {
      roomId = typeof data.roomId === 'string' ? data.roomId.trim() : null;
      clientAdminToken = typeof data.adminToken === 'string' ? data.adminToken.trim() : null;
      clientPassword = typeof data.password === 'string' ? data.password : null;
      displayName = typeof data.displayName === 'string' ? data.displayName.trim().slice(0, 32) : null;
      forceReadOnly = Boolean(data.readOnly);
    }

    if (!roomId || roomId.length > 64) return;

    socket.join(roomId);
    console.log(`${socket.id} joined room ${roomId}`);

    let wrongPassword = false;

    if (!rooms.has(roomId)) {
      // Server authoritatively generates a 256-bit cryptographically secure token
      const serverAdminToken = crypto.randomBytes(32).toString('hex');
      rooms.set(roomId, {
        adminSocketId: socket.id,
        adminToken: serverAdminToken,
        passwordHash: hashRoomPassword(clientPassword),
        members: new Set([socket.id]),
        editors: new Set([socket.id]),
        participants: new Map(),
        recentAttributions: [],
        attributionThrottle: new Map(),
        cleanupTimer: null,
        adminReconnectTimer: null,
      });
      console.log(`${socket.id} created room ${roomId} as admin`);
    } else {
      const room = rooms.get(roomId);
      room.members.add(socket.id);
      if (!room.participants) room.participants = new Map();
      if (!room.recentAttributions) room.recentAttributions = [];
      if (!room.attributionThrottle) room.attributionThrottle = new Map();

      // Cancel room cleanup timer if active
      if (room.cleanupTimer) {
        clearTimeout(room.cleanupTimer);
        room.cleanupTimer = null;
      }

      // If client presents a valid cryptographically matching admin token, restore admin rights!
      if (!forceReadOnly && clientAdminToken && room.adminToken && verifyAdminToken(clientAdminToken, room.adminToken)) {
        room.adminSocketId = socket.id;
        room.editors.add(socket.id);
        if (room.adminReconnectTimer) {
          clearTimeout(room.adminReconnectTimer);
          room.adminReconnectTimer = null;
        }
        console.log(`${socket.id} restored as admin of room ${roomId}`);
      } else if (!forceReadOnly) {
        if (room.passwordHash) {
          if (verifyRoomPassword(clientPassword, room.passwordHash)) {
            room.editors.add(socket.id);
          } else if (clientPassword && clientPassword.trim()) {
            wrongPassword = true;
          }
        } else {
          // Open room: collaborators can edit by default
          room.editors.add(socket.id);
        }
      }
    }

    const room = rooms.get(roomId);
    const isAdmin = room.adminSocketId === socket.id;
    const canEdit = isAdmin || room.editors.has(socket.id);
    const role = isAdmin ? 'admin' : canEdit ? 'editor' : 'viewer';
    const fallbackName = isAdmin ? 'Admin' : `Collaborator ${room.participants.size + 1}`;
    const safeName = displayName || fallbackName;
    const color = assignParticipantColor(room);

    room.participants.set(socket.id, {
      socketId: socket.id,
      name: safeName,
      color,
      role,
      online: true,
      activeFile: null,
      isEditing: false,
      joinedAt: Date.now(),
      lastActiveAt: Date.now(),
    });

    // Send role info. adminToken is ONLY transmitted to the authenticated admin
    socket.emit('room-role', {
      isAdmin,
      canEdit,
      wrongPassword,
      hasPassword: Boolean(room.passwordHash),
      self: room.participants.get(socket.id),
      adminToken: isAdmin ? room.adminToken : undefined,
    });

    // Send per-file Yjs state to the joining client
    const docs = getRoomDocs(roomId);
    docs.forEach((doc, fileName) => {
      try {
        const stateAsUpdate = Y.encodeStateAsUpdate(doc);
        if (stateAsUpdate.length > 0) {
          socket.emit('sync-step-1', { fileName, update: Array.from(stateAsUpdate) });
        }
      } catch (err) {
        console.error(`Error encoding state for ${fileName}:`, err.message);
      }
    });

    // Send current file tree
    if (fileTrees.has(roomId)) {
      socket.emit('tree-init', fileTrees.get(roomId));
    }

    // Broadcast updated participant list to all room members
    broadcastRoomParticipants(roomId);
  });

  // ── Yjs sync ─────────────────────────────────────────────────────────────
  socket.on('sync-update', (roomIdRaw, payload) => {
    if (typeof roomIdRaw !== 'string' || !payload || typeof payload !== 'object') return;
    const roomId = roomIdRaw.trim();
    const room = rooms.get(roomId);

    // Authorization: verify socket is in room and is an editor or admin
    if (!room || !room.members.has(socket.id) || (!room.editors.has(socket.id) && room.adminSocketId !== socket.id)) {
      return;
    }

    const { fileName: rawFileName, update } = payload;
    const fileName = sanitizePath(rawFileName);
    if (!fileName || !update || (!Array.isArray(update) && !(update instanceof Uint8Array))) {
      return;
    }

    if (update.length === 0 || update.length > 2000000) {
      return;
    }

    try {
      const doc = getFileDoc(roomId, fileName);
      const updateArray = new Uint8Array(update);
      Y.applyUpdate(doc, updateArray);

      // Keep file tree value in sync (never clobber non-empty tree value if Yjs delta has unresolved origins)
      if (!fileTrees.has(roomId)) fileTrees.set(roomId, {});
      const tree = fileTrees.get(roomId);
      const latestValue = doc.getText('content').toString();
      const hasPendingStructs = Boolean(doc.store?.pendingStructs?.structs?.size > 0);

      if (!(hasPendingStructs && latestValue === '' && tree[fileName]?.value)) {
        ensureParentFoldersInTree(tree, fileName);
        if (tree[fileName]) {
          tree[fileName] = { ...tree[fileName], value: latestValue };
        } else {
          const name = fileName.split('/').pop();
          const extMap = { html: 'html', css: 'css', js: 'javascript', ts: 'typescript', json: 'json' };
          const ext = name.split('.').pop();
          tree[fileName] = { type: 'file', name, language: extMap[ext] ?? 'plaintext', value: latestValue };
        }
      }

      // Record code attribution for all room participants (throttled per user+file)
      const editor = room.participants?.get(socket.id);
      if (editor) {
        editor.activeFile = fileName;
        editor.lastActiveAt = Date.now();
        const throttleKey = `${socket.id}:${fileName}`;
        const prevAt = room.attributionThrottle?.get(throttleKey) || 0;
        if (Date.now() - prevAt >= 1500) {
          room.attributionThrottle?.set(throttleKey, Date.now());
          const attr = {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            fileName,
            socketId: socket.id,
            userName: editor.name,
            color: editor.color,
            role: editor.role,
            timestamp: Date.now(),
          };
          if (!Array.isArray(room.recentAttributions)) room.recentAttributions = [];
          room.recentAttributions.unshift(attr);
          if (room.recentAttributions.length > 20) room.recentAttributions.length = 20;
          io.to(roomId).emit('code-attribution', attr);
        }
      }

      // Relay to all OTHER clients in the room
      socket.to(roomId).emit('sync-update', { fileName, update, editorName: editor?.name, editorColor: editor?.color });
      notifyRoomReload(roomId);
    } catch (err) {
      console.error('Yjs sync-update error:', err.message);
    }
  });

  // ── Awareness & Real-Time Monaco Cursors ─────────────────────────────────
  socket.on('awareness-update', (roomIdRaw, awarenessUpdate) => {
    if (typeof roomIdRaw !== 'string' || !awarenessUpdate) return;
    const roomId = roomIdRaw.trim();
    const room = rooms.get(roomId);
    if (!room || !room.members.has(socket.id)) return;
    socket.to(roomId).emit('awareness-update', awarenessUpdate);
  });

  socket.on('cursor-update', (roomIdRaw, payload) => {
    if (typeof roomIdRaw !== 'string' || !payload || typeof payload !== 'object') return;
    const roomId = roomIdRaw.trim();
    const room = rooms.get(roomId);
    if (!room || !room.members.has(socket.id)) return;
    const participant = room.participants?.get(socket.id);
    if (!participant) return;

    const cleanFile = sanitizePath(payload.fileName);
    if (cleanFile) participant.activeFile = cleanFile;
    participant.lastActiveAt = Date.now();

    socket.to(roomId).emit('cursor-update', {
      socketId: socket.id,
      name: participant.name,
      color: participant.color,
      role: participant.role,
      fileName: cleanFile || payload.fileName,
      position: payload.position || null,
      selection: payload.selection || null,
      isEditing: Boolean(payload.isEditing),
    });
  });

  socket.on('update-participant', (roomIdRaw, updates) => {
    if (typeof roomIdRaw !== 'string' || !updates || typeof updates !== 'object') return;
    const roomId = roomIdRaw.trim();
    const room = rooms.get(roomId);
    if (!room || !room.members.has(socket.id)) return;
    const participant = room.participants?.get(socket.id);
    if (!participant) return;

    let changed = false;
    if (typeof updates.name === 'string' && updates.name.trim()) {
      const nextName = updates.name.trim().slice(0, 32);
      if (participant.name !== nextName) {
        participant.name = nextName;
        changed = true;
      }
    }
    if (typeof updates.activeFile === 'string') {
      const cleanFile = sanitizePath(updates.activeFile);
      if (cleanFile && participant.activeFile !== cleanFile) {
        participant.activeFile = cleanFile;
        changed = true;
      }
    }
    if (typeof updates.isEditing === 'boolean' && participant.isEditing !== updates.isEditing) {
      participant.isEditing = updates.isEditing;
      changed = true;
    }
    participant.lastActiveAt = Date.now();
    if (changed) {
      broadcastRoomParticipants(roomId);
    }
  });

  // ── Mode change (web ↔ code) + language change ────────────────────────────
  socket.on('mode-change', (roomIdRaw, payload) => {
    if (typeof roomIdRaw !== 'string' || !payload) return;
    const roomId = roomIdRaw.trim();
    const room = rooms.get(roomId);
    if (!room || !room.members.has(socket.id) || (!room.editors.has(socket.id) && room.adminSocketId !== socket.id)) return;
    socket.to(roomId).emit('mode-change', payload);
  });

  // ── File/folder tree structural changes (add / delete) ───────────────────
  socket.on('tree-change', (roomIdRaw, payload) => {
    if (typeof roomIdRaw !== 'string' || !payload || typeof payload !== 'object') return;
    const roomId = roomIdRaw.trim();
    const room = rooms.get(roomId);

    if (!room || !room.members.has(socket.id) || (!room.editors.has(socket.id) && room.adminSocketId !== socket.id)) {
      return;
    }

    const { op, path: rawPath, newPath: rawNewPath, node, extraPaths } = payload;
    const path = sanitizePath(rawPath);
    if (!path) return;

    if (!fileTrees.has(roomId)) fileTrees.set(roomId, {});
    const tree = fileTrees.get(roomId);

    if (op === 'add' && node && typeof node === 'object') {
      ensureParentFoldersInTree(tree, path);
      const sanitizedNode = {
        type: node.type === 'folder' ? 'folder' : 'file',
        name: typeof node.name === 'string' ? node.name.slice(0, 100) : 'untitled',
        language: typeof node.language === 'string' ? node.language.slice(0, 30) : 'plaintext',
        value: typeof node.value === 'string' ? node.value.slice(0, 500000) : '',
      };
      tree[path] = sanitizedNode;

      const docs = getRoomDocs(roomId);
      const initDoc = (p, n) => {
        const cleanP = sanitizePath(p);
        if (cleanP && n && n.type === 'file' && !docs.has(cleanP)) {
          const doc = new Y.Doc();
          if (n.value) {
            doc.getText('content').insert(0, n.value);
          }
          docs.set(cleanP, doc);
        }
      };

      initDoc(path, sanitizedNode);

      if (extraPaths && typeof extraPaths === 'object') {
        Object.entries(extraPaths).forEach(([ep, en]) => {
          const cleanEp = sanitizePath(ep);
          if (cleanEp && en && typeof en === 'object') {
            ensureParentFoldersInTree(tree, cleanEp);
            const cleanEn = {
              type: en.type === 'folder' ? 'folder' : 'file',
              name: typeof en.name === 'string' ? en.name.slice(0, 100) : 'untitled',
              language: typeof en.language === 'string' ? en.language.slice(0, 30) : 'plaintext',
              value: typeof en.value === 'string' ? en.value.slice(0, 500000) : '',
            };
            tree[cleanEp] = cleanEn;
            initDoc(cleanEp, cleanEn);
          }
        });
      }
      socket.to(roomId).emit('tree-change', { op, path, node: sanitizedNode, extraPaths });
    } else if (op === 'delete') {
      const docs = getRoomDocs(roomId);
      Object.keys(tree).forEach(k => {
        if (k === path || k.startsWith(path + '/')) {
          delete tree[k];
          if (docs.has(k)) {
            try { docs.get(k).destroy(); } catch { /* ignore */ }
            docs.delete(k);
          }
        }
      });
      socket.to(roomId).emit('tree-change', { op, path });
    } else if (op === 'rename' || op === 'move') {
      const newPath = sanitizePath(rawNewPath);
      if (!newPath || newPath === path || newPath.startsWith(path + '/')) return;

      ensureParentFoldersInTree(tree, newPath);
      const docs = getRoomDocs(roomId);
      const keysToMove = Object.keys(tree).filter(k => k === path || k.startsWith(path + '/'));
      const newEntries = {};

      keysToMove.forEach(oldKey => {
        const suffix = oldKey.slice(path.length);
        const destKey = newPath + suffix;
        const entry = tree[oldKey];
        const destName = destKey.split('/').pop();
        newEntries[destKey] = {
          ...entry,
          name: destName,
        };
        delete tree[oldKey];
        if (docs.has(oldKey)) {
          const doc = docs.get(oldKey);
          docs.delete(oldKey);
          docs.set(destKey, doc);
        }
      });

      Object.assign(tree, newEntries);
      socket.to(roomId).emit('tree-change', { op, path, newPath });
    }

    notifyRoomReload(roomId);
  });

  // ── Sync snapshot to initialize fileTrees & canonical Yjs docs for new rooms ─
  socket.on('sync-tree-snapshot', (roomIdRaw, snapshot) => {
    if (typeof roomIdRaw !== 'string' || !snapshot || typeof snapshot !== 'object') return;
    const roomId = roomIdRaw.trim();
    if (!fileTrees.has(roomId)) fileTrees.set(roomId, {});
    const tree = fileTrees.get(roomId);
    const docs = getRoomDocs(roomId);

    Object.entries(snapshot).forEach(([p, n]) => {
      const cleanP = sanitizePath(p);
      if (cleanP && n && typeof n === 'object' && !tree[cleanP]) {
        ensureParentFoldersInTree(tree, cleanP);
        const cleanVal = typeof n.value === 'string' ? n.value.slice(0, 500000) : '';
        tree[cleanP] = {
          type: n.type === 'folder' ? 'folder' : 'file',
          name: typeof n.name === 'string' ? n.name.slice(0, 100) : 'untitled',
          language: typeof n.language === 'string' ? n.language.slice(0, 30) : 'plaintext',
          value: cleanVal,
        };
        if (tree[cleanP].type === 'file' && !docs.has(cleanP)) {
          const doc = new Y.Doc();
          if (cleanVal) {
            doc.getText('content').insert(0, cleanVal);
          }
          docs.set(cleanP, doc);
          const stateAsUpdate = Y.encodeStateAsUpdate(doc);
          if (stateAsUpdate.length > 0) {
            socket.emit('sync-step-1', { fileName: cleanP, update: Array.from(stateAsUpdate) });
          }
        }
      }
    });
  });

  // ── Edit access request flow ──────────────────────────────────────────────
  socket.on('request-edit', ({ roomId: roomIdRaw, requesterName }) => {
    if (typeof roomIdRaw !== 'string') return;
    const roomId = roomIdRaw.trim();
    const room = rooms.get(roomId);
    if (!room || !room.members.has(socket.id)) return;

    const adminId = room.adminSocketId;
    if (!adminId) return;

    const safeName = typeof requesterName === 'string' ? requesterName.slice(0, 30) : 'Guest';
    io.to(adminId).emit('edit-request', {
      requesterSocketId: socket.id,
      requesterName: safeName,
      roomId,
    });
  });

  // Admin approves → notify guest and add to room.editors
  socket.on('grant-edit', ({ requesterSocketId, roomId: roomIdRaw }) => {
    if (typeof roomIdRaw !== 'string') return;
    const roomId = roomIdRaw.trim();
    const room = rooms.get(roomId);
    if (!room || room.adminSocketId !== socket.id) return;
    if (!room.members.has(requesterSocketId)) return;

    room.editors.add(requesterSocketId);
    io.to(requesterSocketId).emit('edit-granted');
    broadcastRoomParticipants(roomId);
  });

  // Admin denies / revokes edit → notify guest
  socket.on('deny-edit', ({ requesterSocketId, roomId: roomIdRaw }) => {
    if (typeof roomIdRaw !== 'string') return;
    const roomId = roomIdRaw.trim();
    const room = rooms.get(roomId);
    if (!room || room.adminSocketId !== socket.id) return;

    room.editors.delete(requesterSocketId);
    io.to(requesterSocketId).emit('edit-denied');
    broadcastRoomParticipants(roomId);
  });

  // Admin removes a participant from the room
  socket.on('remove-participant', ({ targetSocketId, roomId: roomIdRaw }) => {
    if (typeof roomIdRaw !== 'string' || typeof targetSocketId !== 'string') return;
    const roomId = roomIdRaw.trim();
    const room = rooms.get(roomId);
    if (!room || room.adminSocketId !== socket.id) return;
    if (targetSocketId === socket.id || !room.members.has(targetSocketId)) return;

    room.members.delete(targetSocketId);
    room.editors.delete(targetSocketId);
    room.participants?.delete(targetSocketId);

    const targetSocket = io.sockets.sockets.get(targetSocketId);
    if (targetSocket) {
      targetSocket.emit('kicked', { roomId, reason: 'Removed from room by admin.' });
      targetSocket.leave(roomId);
    }
    broadcastRoomParticipants(roomId);
  });

  // Admin updates room password / settings
  socket.on('update-room-settings', ({ roomId: roomIdRaw, password }) => {
    if (typeof roomIdRaw !== 'string') return;
    const roomId = roomIdRaw.trim();
    const room = rooms.get(roomId);
    if (!room || room.adminSocketId !== socket.id) return;

    room.passwordHash = hashRoomPassword(password);
    io.to(roomId).emit('room-settings-updated', { hasPassword: Boolean(room.passwordHash) });
  });

  // ── Cleanup ───────────────────────────────────────────────────────────────
  socket.on('disconnect', () => {
    console.log(`User disconnected: ${socket.id}`);

    rooms.forEach((room, roomId) => {
      if (room.members.has(socket.id)) {
        room.members.delete(socket.id);
        room.editors.delete(socket.id);
        const participant = room.participants?.get(socket.id);
        if (participant) {
          participant.online = false;
          participant.isEditing = false;
          participant.lastActiveAt = Date.now();
        }
        broadcastRoomParticipants(roomId);

        if (room.members.size === 0) {
          // Grace period for room cleanup: 15s to allow fast page reloads/reconnects
          if (!room.cleanupTimer) {
            room.cleanupTimer = setTimeout(() => {
              const currentRoom = rooms.get(roomId);
              if (currentRoom && currentRoom.members.size === 0) {
                rooms.delete(roomId);
                const docs = roomFileDocs.get(roomId);
                if (docs) {
                  docs.forEach(d => {
                    try { d.destroy(); } catch { /* ignore */ }
                  });
                }
                roomFileDocs.delete(roomId);
                fileTrees.delete(roomId);
                console.log(`Room ${roomId} destroyed after grace period.`);
              }
            }, 15000);
          }
        } else if (room.adminSocketId === socket.id) {
          // Admin disconnected: give a 30s grace window before promoting another member
          room.adminSocketId = null;
          if (!room.adminReconnectTimer) {
            room.adminReconnectTimer = setTimeout(() => {
              const currentRoom = rooms.get(roomId);
              if (currentRoom && !currentRoom.adminSocketId && currentRoom.members.size > 0) {
                const next = [...currentRoom.members][0];
                if (next) {
                  currentRoom.adminSocketId = next;
                  currentRoom.editors.add(next);
                  currentRoom.adminToken = crypto.randomBytes(32).toString('hex');
                  io.to(next).emit('room-role', { isAdmin: true, canEdit: true, adminToken: currentRoom.adminToken });
                  console.log(`Admin rights reassigned to ${next} in room ${roomId}`);
                }
              }
            }, 30000);
          }
        }
      }
    });
  });
});

const PORT = process.env.PORT || 3001;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`Backend Socket.io server running on port ${PORT}`);
});

function gracefulShutdown(signal) {
  console.log(`${signal} received: closing server`);
  server.close(() => {
    mongoose.connection.close(false).finally(() => {
      process.exit(0);
    });
  });
}
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

module.exports = { app, server, io, rooms, fileTrees, sanitizePath, verifyAdminToken };
