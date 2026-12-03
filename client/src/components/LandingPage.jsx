import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Code2, Lock, LogIn, Plus, Eye, EyeOff,
  AlertCircle, Users, Terminal, Globe, Shield,
  ArrowRight, RefreshCw, Copy, Check,
  GitBranch, Cpu, ArrowUpRight,
  Menu, X, Mail,
} from 'lucide-react';
import '../index.css';

// ── Utilities ─────────────────────────────────────────────────────────────────
function generateRoomId() {
  return Math.random().toString(36).substring(2, 9).toUpperCase();
}

// ── Demo data ─────────────────────────────────────────────────────────────────
const CODE_LINES = [
  { text: '<header class="toolbar">',              color: '#a3a9b8' },
  { text: '  <button id="themeToggle">Dark</button>', color: '#93c5fd' },
  { text: '</header>',                             color: '#a3a9b8' },
  { text: 'themeToggle.addEventListener("click", () => {', color: '#eef0f5' },
  { text: '  document.body.classList.toggle("dark");', color: '#4cc38a' },
  { text: '});',                                   color: '#eef0f5' },
];

const COLLABORATORS = [
  { name: 'Alex', color: '#3b82f6', pos: { x: 248, y: 28 } },
  { name: 'Sam',  color: '#4cc38a', pos: { x: 186, y: 92 } },
];

const FEATURES = [
  {
    icon: <GitBranch size={16} strokeWidth={1.5} />,
    title: 'Conflict-free CRDT sync',
    desc: 'Concurrent edits in HTML, CSS, and JavaScript merge deterministically via Yjs and Socket.IO without locking or overwrites.',
  },
  {
    icon: <Globe size={16} strokeWidth={1.5} />,
    title: 'In-IDE live preview',
    desc: 'Inspect multi-file web projects in a sandboxed iframe preview with persistent storage and captured console output.',
  },
  {
    icon: <Terminal size={16} strokeWidth={1.5} />,
    title: 'CollabCode AI agent',
    desc: 'Plan multi-step changes, review line-by-line diffs before applying, and run static checks inside the workspace.',
  },
  {
    icon: <Shield size={16} strokeWidth={1.5} />,
    title: 'Room access and attribution',
    desc: 'Optional password protection, host controls for edit access, named Monaco cursors, and recent change attribution.',
  },
];

const TECH_STACK = [
  { name: 'React 19',      role: 'Client interface' },
  { name: 'Yjs',           role: 'CRDT state synchronization' },
  { name: 'Monaco Editor', role: 'Code editor surface' },
  { name: 'Socket.IO',     role: 'Real-time room transport' },
  { name: 'CollabCode AI', role: 'Coding agent and diff engine' },
  { name: 'Node.js',       role: 'Server runtime' },
  { name: 'Express',       role: 'HTTP API and proxy' },
  { name: 'Vite',          role: 'Frontend build tool' },
  { name: 'Framer Motion', role: 'UI transitions' },
  { name: 'Lucide React',  role: 'Line icon set' },
];

const STEPS = [
  { num: '1', title: 'Create a room', desc: 'Generate a room ID and optional password. You start as host with full control over room settings.' },
  { num: '2', title: 'Share the room ID', desc: 'Teammates enter their display name and room ID to join with live document and folder sync.' },
  { num: '3', title: 'Edit with live cursors', desc: 'Every keystroke, file, and nested folder synchronizes across peers with colored cursors and attribution.' },
  { num: '4', title: 'Preview and review', desc: 'Test changes in the sandboxed preview or ask CollabCode AI for step-by-step diff proposals.' },
];

// ── CollabDemo ────────────────────────────────────────────────────────────────
function CollabDemo() {
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.16, duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
      className="lp-demo-wrap"
    >
      {/* Window chrome */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: 8,
        padding: '8px 12px', borderBottom: '1px solid rgba(238, 240, 245, 0.08)',
        background: '#11141c',
      }}>
        <span style={{ fontSize: 12, color: '#a3a9b8', fontFamily: 'var(--font-code)' }}>
          index.html
        </span>
        <span style={{ fontSize: 12, color: '#7a8296' }}>CollabCode</span>
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
          {COLLABORATORS.map(c => (
            <div key={c.name} style={{
              display: 'inline-flex', alignItems: 'center', gap: 6,
              fontSize: 12, color: '#a3a9b8', fontFamily: 'var(--font-ui)',
            }}>
              <span style={{ width: 6, height: 6, borderRadius: '50%', background: c.color }} />
              {c.name}
            </div>
          ))}
        </div>
      </div>

      {/* Code body */}
      <div style={{
        padding: '12px 16px', position: 'relative',
        fontFamily: 'var(--font-code)', fontSize: 12.5, lineHeight: 1.7,
        background: '#07080d', minHeight: 164,
      }}>
        {CODE_LINES.map((line, i) => (
          <div
            key={i}
            style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 2 }}
          >
            <span style={{
              color: '#7a8296', opacity: 0.55, fontSize: 11, width: 16,
              textAlign: 'right', flexShrink: 0, fontVariantNumeric: 'tabular-nums',
            }}>
              {i + 1}
            </span>
            <span style={{ color: line.color }}>{line.text}</span>
          </div>
        ))}

        {/* Remote cursors (signature caret + name tag) */}
        {COLLABORATORS.map(c => (
          <div
            key={c.name}
            style={{ position: 'absolute', left: c.pos.x, top: c.pos.y, pointerEvents: 'none' }}
          >
            <div style={{
              background: c.color, color: '#07080d',
              fontSize: 10, fontWeight: 600, padding: '1px 6px',
              borderRadius: '4px 4px 4px 0', fontFamily: 'var(--font-ui)',
              whiteSpace: 'nowrap', marginBottom: 2, lineHeight: 1.3,
            }}>
              {c.name}
            </div>
            <div style={{ width: 2, height: 16, background: c.color, borderRadius: 1 }} />
          </div>
        ))}
      </div>
    </motion.div>
  );
}

// ── Navbar ────────────────────────────────────────────────────────────────────
function Navbar() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  return (
    <nav className="lp-nav">
      <a href="/" className="lp-nav-logo">
        <Code2 size={16} color="#3B82F6" />
        CollabCode
      </a>

      {/* Desktop navigation links */}
      <div className="lp-nav-links">
        <a href="#features" className="lp-nav-link">Features</a>
        <a href="#architecture" className="lp-nav-link">Architecture</a>
        <a href="#tech" className="lp-nav-link">Stack</a>
      </div>

      <div className="lp-nav-actions">
        <a
          href="https://github.com/ashcodes2/CollabCode-3D"
          target="_blank"
          rel="noopener noreferrer"
          className="btn-ghost"
        >
          <GitBranch size={12} />
          GitHub
          <ArrowUpRight size={11} />
        </a>

        {/* Mobile menu toggle button */}
        <button
          onClick={() => setMobileMenuOpen(o => !o)}
          className="lp-nav-mobile-toggle"
          aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
        >
          {mobileMenuOpen ? <X size={18} /> : <Menu size={18} />}
        </button>
      </div>

      {/* Responsive mobile menu drawer */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.18 }}
            className="lp-nav-mobile-menu"
          >
            <a
              href="#features"
              onClick={() => setMobileMenuOpen(false)}
              className="lp-mobile-nav-link"
            >
              <GitBranch size={16} strokeWidth={1.5} /> Features
            </a>
            <a
              href="#architecture"
              onClick={() => setMobileMenuOpen(false)}
              className="lp-mobile-nav-link"
            >
              <Cpu size={16} strokeWidth={1.5} /> Architecture
            </a>
            <a
              href="#tech"
              onClick={() => setMobileMenuOpen(false)}
              className="lp-mobile-nav-link"
            >
              <Terminal size={16} strokeWidth={1.5} /> Stack
            </a>

            <div style={{ height: 1, background: 'var(--border-dim)', margin: '6px 0' }} />

            <a
              href="mailto:avinash744826@gmail.com"
              className="lp-mobile-nav-link"
            >
              <Mail size={14} color="#9B9BAA" /> avinash744826@gmail.com
            </a>

            <a
              href="https://github.com/ashcodes2/CollabCode-3D"
              target="_blank"
              rel="noopener noreferrer"
              className="btn-ghost"
              style={{ justifyContent: 'center', marginTop: 6 }}
            >
              <GitBranch size={13} />
              GitHub Repository
              <ArrowUpRight size={12} />
            </a>
          </motion.div>
        )}
      </AnimatePresence>
    </nav>
  );
}

// ── Section reveal animation ──────────────────────────────────────────────────
const fadeUp = {
  hidden:  { opacity: 0, y: 18 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.48 } },
};

// ── Main LandingPage ──────────────────────────────────────────────────────────
export default function LandingPage() {
  const navigate = useNavigate();

  // ── SEO Head metadata ───────────────────────────────────────────────────────
  useEffect(() => {
    document.title = 'CollabCode — Real-Time Collaborative Frontend Web IDE';
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) {
      metaDesc.setAttribute(
        'content',
        'CollabCode is a browser-based collaborative frontend IDE powered by Yjs CRDT real-time sync, Monaco editor, in-IDE live web preview, and CollabCode AI coding assistant.'
      );
    }
  }, []);

  // ── State ───────────────────────────────────────────────────────────────────
  const [tab,            setTab]            = useState('create');
  const [displayName,    setDisplayName]    = useState(() => localStorage.getItem('collab_default_name') || '');
  const [createRoomId,   setCreateRoomId]   = useState(() => generateRoomId());
  const [createPassword, setCreatePassword] = useState('');
  const [showCreatePass, setShowCreatePass] = useState(false);
  const [createError,    setCreateError]    = useState('');
  const [joinRoomId,     setJoinRoomId]     = useState('');
  const [joinPassword,   setJoinPassword]   = useState('');
  const [showJoinPass,   setShowJoinPass]   = useState(false);
  const [joinError,      setJoinError]      = useState('');
  const [copiedId,       setCopiedId]       = useState(false);

  // ── Handlers ────────────────────────────────────────────────────────────────
  const saveDisplayName = (rid) => {
    const clean = displayName.trim().slice(0, 32);
    if (clean) {
      localStorage.setItem('collab_default_name', clean);
      sessionStorage.setItem(`collab_display_name_${rid}`, clean);
    }
  };

  const handleCreate = () => {
    const rid = createRoomId.trim().toUpperCase();
    if (!rid) {
      setCreateError('Please enter a Room ID or click "New" to generate one.');
      return;
    }
    if (rid.length < 3) {
      setCreateError('Room ID must be at least 3 characters long.');
      return;
    }
    if (!/^[A-Z0-9_-]+$/.test(rid)) {
      setCreateError('Room ID can only contain letters, numbers, hyphens, and underscores.');
      return;
    }
    setCreateError('');
    saveDisplayName(rid);
    if (createPassword.trim()) {
      localStorage.setItem(`room_pass_${rid}`, createPassword.trim());
      sessionStorage.setItem(`collab_room_pass_${rid}`, createPassword.trim());
    } else {
      localStorage.removeItem(`room_pass_${rid}`);
      sessionStorage.removeItem(`collab_room_pass_${rid}`);
    }
    sessionStorage.setItem(`can_edit_${rid}`, 'true');
    navigate(`/editor?room=${rid}`);
  };

  const handleJoin = () => {
    const rid = joinRoomId.trim().toUpperCase();
    if (!rid) {
      setJoinError('Please enter a Room ID.');
      return;
    }
    if (rid.length < 3) {
      setJoinError('Room ID must be at least 3 characters long.');
      return;
    }
    setJoinError('');
    saveDisplayName(rid);
    if (joinPassword.trim()) {
      sessionStorage.setItem(`collab_room_pass_${rid}`, joinPassword.trim());
    } else {
      sessionStorage.removeItem(`collab_room_pass_${rid}`);
    }
    const storedPass = localStorage.getItem(`room_pass_${rid}`);
    if (storedPass && joinPassword.trim() !== storedPass) {
      sessionStorage.removeItem(`can_edit_${rid}`);
      navigate(`/editor?room=${rid}&readonly=1`);
      return;
    }
    navigate(`/editor?room=${rid}`);
  };

  const copyRoomId = async () => {
    try {
      await navigator.clipboard.writeText(createRoomId);
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 2000);
    } catch {
      setCreateError('Could not access clipboard. Please copy manually.');
    }
  };

  // ─────────────────────────────────────────────────────────────────────────────
  return (
    <div className="landing-root">
      <Navbar />

      {/* ── HERO ──────────────────────────────────────────────────────────── */}
      <section className="lp-hero">
        {/* Left: headline + demo */}
        <div>
          <motion.h1
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
            className="lp-headline"
          >
            Collaborative web editing,{' '}
            <span className="lp-headline-accent">in the browser</span>
          </motion.h1>

          <motion.p
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.08, duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
            className="lp-subtitle"
          >
            Edit HTML, CSS, and JavaScript together in real time with Yjs CRDT sync,
            live preview, and an integrated coding agent.
          </motion.p>

          <CollabDemo />
        </div>

        {/* Right: room panel */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.12, duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
          className="lp-room-panel"
        >
          <div className="lp-room-panel-header">
            <div className="lp-room-logo-icon">
              <Code2 size={16} strokeWidth={1.5} />
            </div>
            <div>
              <div className="lp-room-logo-text">CollabCode</div>
              <div className="lp-room-logo-sub">Create a room or join with an ID</div>
            </div>
          </div>

          {/* Tab switcher */}
          <div className="lp-tabs">
            {[
              { key: 'create', label: 'Create Room', icon: <Plus size={11} /> },
              { key: 'join',   label: 'Join Room',   icon: <LogIn size={11} /> },
            ].map(t => (
              <button
                key={t.key}
                onClick={() => { setTab(t.key); setJoinError(''); }}
                className={`lp-tab-btn${tab === t.key ? ' active' : ''}`}
              >
                {t.icon} {t.label}
              </button>
            ))}
          </div>

          <AnimatePresence mode="wait">
            {/* ── CREATE TAB ── */}
            {tab === 'create' && (
              <motion.div
                key="create"
                initial={{ opacity: 0, y: 5 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -5 }}
                transition={{ duration: 0.16 }}
              >
                <div className="lp-form-group">
                  <label className="lp-label">Your Name</label>
                  <input
                    className="lp-input"
                    value={displayName}
                    onChange={e => setDisplayName(e.target.value)}
                    placeholder="Alex"
                    maxLength={32}
                  />
                </div>

                <div className="lp-form-group">
                  <label className="lp-label">Room ID</label>
                  <div className="lp-input-row">
                    <div className="lp-input-with-icon">
                      <input
                        className="lp-input lp-input-mono"
                        value={createRoomId}
                        onChange={e => setCreateRoomId(e.target.value.toUpperCase())}
                        placeholder="e.g. ABC1234"
                        style={{ paddingRight: 34 }}
                      />
                      <button
                        onClick={copyRoomId}
                        title="Copy room ID"
                        className="lp-input-suffix"
                        style={{ color: copiedId ? '#22C55E' : undefined }}
                      >
                        {copiedId ? <Check size={12} /> : <Copy size={12} />}
                      </button>
                    </div>
                    <button
                      onClick={() => setCreateRoomId(generateRoomId())}
                      title="Generate new ID"
                      className="lp-random-btn"
                    >
                      <RefreshCw size={10} /> New
                    </button>
                  </div>
                </div>

                <div className="lp-form-group" style={{ marginBottom: 20 }}>
                  <label className="lp-label">
                    <Lock size={8} style={{ display: 'inline', marginRight: 4 }} />
                    Password
                    <span style={{ color: 'var(--text-muted)', fontWeight: 400, textTransform: 'none', letterSpacing: 0, marginLeft: 4 }}>
                      (optional)
                    </span>
                  </label>
                  <div style={{ position: 'relative' }}>
                    <input
                      className="lp-input"
                      type={showCreatePass ? 'text' : 'password'}
                      value={createPassword}
                      onChange={e => setCreatePassword(e.target.value)}
                      placeholder="Optional"
                      style={{ paddingRight: 36 }}
                    />
                    <button
                      onClick={() => setShowCreatePass(v => !v)}
                      className="lp-input-suffix"
                    >
                      {showCreatePass ? <EyeOff size={13} /> : <Eye size={13} />}
                    </button>
                  </div>
                  {!createPassword && (
                    <p className="lp-help-text">Without a password, anyone can edit this room.</p>
                  )}
                </div>

                {createError && (
                  <div className="lp-error">
                    <AlertCircle size={13} />
                    {createError}
                  </div>
                )}

                <motion.button
                  className="lp-cta-btn"
                  whileHover={{ opacity: 0.9 }}
                  whileTap={{ scale: 0.99 }}
                  onClick={handleCreate}
                >
                  Create Room <ArrowRight size={14} />
                </motion.button>
              </motion.div>
            )}

            {/* ── JOIN TAB ── */}
            {tab === 'join' && (
              <motion.div
                key="join"
                initial={{ opacity: 0, y: 5 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -5 }}
                transition={{ duration: 0.16 }}
              >
                <div className="lp-form-group">
                  <label className="lp-label">Your Name</label>
                  <input
                    className="lp-input"
                    value={displayName}
                    onChange={e => setDisplayName(e.target.value)}
                    placeholder="Alex"
                    maxLength={32}
                  />
                </div>

                <div className="lp-form-group">
                  <label className="lp-label">Room ID</label>
                  <input
                    className="lp-input lp-input-mono"
                    value={joinRoomId}
                    onChange={e => { setJoinRoomId(e.target.value.toUpperCase()); setJoinError(''); }}
                    onKeyDown={e => e.key === 'Enter' && handleJoin()}
                    placeholder="Room ID"
                  />
                </div>

                <div className="lp-form-group" style={{ marginBottom: 8 }}>
                  <label className="lp-label">
                    <Lock size={8} style={{ display: 'inline', marginRight: 4 }} />
                    Password
                    <span style={{ color: 'var(--text-muted)', fontWeight: 400, textTransform: 'none', letterSpacing: 0, marginLeft: 4 }}>
                      (optional)
                    </span>
                  </label>
                  <div style={{ position: 'relative' }}>
                    <input
                      className="lp-input"
                      type={showJoinPass ? 'text' : 'password'}
                      value={joinPassword}
                      onChange={e => { setJoinPassword(e.target.value); setJoinError(''); }}
                      onKeyDown={e => e.key === 'Enter' && handleJoin()}
                      placeholder="Enter password for edit access"
                      style={{ paddingRight: 36 }}
                    />
                    <button
                      onClick={() => setShowJoinPass(v => !v)}
                      className="lp-input-suffix"
                    >
                      {showJoinPass ? <EyeOff size={13} /> : <Eye size={13} />}
                    </button>
                  </div>
                </div>

                <p className="lp-help-text" style={{ marginBottom: 14 }}>
                  Without the correct password, you join in read-only view mode.
                </p>

                <AnimatePresence>
                  {joinError && (
                    <motion.div
                      initial={{ opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      className="lp-error"
                    >
                      <AlertCircle size={12} /> {joinError}
                    </motion.div>
                  )}
                </AnimatePresence>

                <motion.button
                  className="lp-cta-btn"
                  whileHover={{ opacity: 0.9 }}
                  whileTap={{ scale: 0.99 }}
                  onClick={handleJoin}
                >
                  Join Room <ArrowRight size={14} />
                </motion.button>
              </motion.div>
            )}
          </AnimatePresence>

          <div className="lp-panel-footer">
            Free to use · No account required · Open source
          </div>
        </motion.div>
      </section>

      {/* ── FEATURES ──────────────────────────────────────────────────────── */}
      <hr className="lp-section-rule" />
      <motion.section
        id="features"
        className="lp-section"
        variants={fadeUp}
        initial="hidden"
        whileInView="visible"
        viewport={{ once: true, amount: 0.15 }}
      >
        <div className="lp-section-header">
          <div className="lp-section-eyebrow">Capabilities</div>
          <h2 className="lp-section-title">Built for pair and team coding</h2>
          <p className="lp-section-subtitle">
            Real-time editing, nested file sync, live preview, and diff-reviewed AI assistance in one workspace.
          </p>
        </div>
        <div className="lp-features-grid">
          {FEATURES.map((f) => (
            <div
              key={f.title}
              className="lp-feature-card"
            >
              <div className="lp-feature-icon-wrap">{f.icon}</div>
              <h3 className="lp-feature-title">{f.title}</h3>
              <p className="lp-feature-desc">{f.desc}</p>
            </div>
          ))}
        </div>
      </motion.section>

      {/* ── ARCHITECTURE ──────────────────────────────────────────────────── */}
      <hr className="lp-section-rule" />
      <motion.section
        id="architecture"
        className="lp-section"
        variants={fadeUp}
        initial="hidden"
        whileInView="visible"
        viewport={{ once: true, amount: 0.1 }}
      >
        <div className="lp-section-header">
          <div className="lp-section-eyebrow">Architecture</div>
          <h2 className="lp-section-title">How rooms sync</h2>
          <p className="lp-section-subtitle">
            Yjs CRDT documents stream deltas over Socket.IO while AI proposals stay behind explicit diff approval.
          </p>
        </div>

        {/* Flow diagram */}
        <div className="lp-arch-flow">
          <div className="lp-arch-node">
            <div className="lp-arch-node-icon" style={{ color: '#3b82f6' }}>
              <Code2 size={16} strokeWidth={1.5} />
            </div>
            <div className="lp-arch-node-label">Browser Clients</div>
            <div className="lp-arch-node-sub">React · Monaco<br/>Yjs CRDT &amp; Live Preview</div>
          </div>

          <div className="lp-arch-connector">
            <div className="lp-arch-connector-line" />
            <div className="lp-arch-connector-label">Socket.IO</div>
          </div>

          <div className="lp-arch-node">
            <div className="lp-arch-node-icon">
              <Cpu size={16} strokeWidth={1.5} />
            </div>
            <div className="lp-arch-node-label">Node.js Server</div>
            <div className="lp-arch-node-sub">Express · Socket.IO<br/>Room relay &amp; permissions</div>
          </div>

          <div className="lp-arch-connector">
            <div className="lp-arch-connector-line" />
            <div className="lp-arch-connector-label">HTTPS</div>
          </div>

          <div className="lp-arch-node">
            <div className="lp-arch-node-icon">
              <Terminal size={16} strokeWidth={1.5} />
            </div>
            <div className="lp-arch-node-label">CollabCode AI</div>
            <div className="lp-arch-node-sub">Coding assistant<br/>&amp; diff proposals</div>
          </div>
        </div>

        {/* Steps */}
        <div className="lp-steps-grid">
          {STEPS.map((s) => (
            <div
              key={s.num}
              className="lp-step-card"
            >
              <div className="lp-step-num">{s.num}</div>
              <div className="lp-step-title">{s.title}</div>
              <div className="lp-step-desc">{s.desc}</div>
            </div>
          ))}
        </div>
      </motion.section>

      {/* ── TECH STACK ────────────────────────────────────────────────────── */}
      <hr className="lp-section-rule" />
      <motion.section
        id="tech"
        className="lp-section"
        variants={fadeUp}
        initial="hidden"
        whileInView="visible"
        viewport={{ once: true, amount: 0.1 }}
      >
        <div className="lp-section-header">
          <div className="lp-section-eyebrow">Stack</div>
          <h2 className="lp-section-title">Core components</h2>
        </div>
        <div className="lp-tech-grid">
          {TECH_STACK.map((t) => (
            <div
              key={t.name}
              className="lp-tech-card"
            >
              <div className="lp-tech-dot" />
              <div>
                <div className="lp-tech-name">{t.name}</div>
                <div className="lp-tech-role">{t.role}</div>
              </div>
            </div>
          ))}
        </div>
      </motion.section>

      {/* ── FOOTER ────────────────────────────────────────────────────────── */}
      <footer style={{ borderTop: '1px solid rgba(255,255,255,0.05)' }}>
        <div className="lp-footer-inner">
          <a href="/" className="lp-footer-logo">
            <Code2 size={14} color="#3B82F6" />
            CollabCode
          </a>
          <div className="lp-footer-contact">
            <a href="mailto:avinash744826@gmail.com" className="lp-footer-link" title="Contact Email">
              <Mail size={12} style={{ display: 'inline', marginRight: 4, verticalAlign: 'middle' }} />
              avinash744826@gmail.com
            </a>
          </div>
          <div className="lp-footer-links">
            <a href="https://github.com/ashcodes2/CollabCode-3D" target="_blank" rel="noopener noreferrer" className="lp-footer-link">GitHub</a>
            <a href="#features" className="lp-footer-link">Features</a>
            <a href="#architecture" className="lp-footer-link">Architecture</a>
            <a href="#tech" className="lp-footer-link">Stack</a>
          </div>
        </div>
      </footer>
    </div>
  );
}
