<div align="center">
  <h1>CollabCode</h1>
  <p><strong>Real-Time Collaborative Frontend Web IDE with Distributed CRDT Synchronization &amp; CollabCode AI</strong></p>

  <p>
    <a href="https://collabcode-editor.vercel.app"><img src="https://img.shields.io/badge/Live%20Demo-Vercel-000000?style=for-the-badge&logo=vercel&logoColor=white" alt="Live Demo" /></a>
    <a href="https://github.com/ashcodes2/CollabCode"><img src="https://img.shields.io/badge/GitHub-Repository-181717?style=for-the-badge&logo=github&logoColor=white" alt="Repository" /></a>
    <img src="https://img.shields.io/badge/Node.js-v18+-339933?style=for-the-badge&logo=node.js&logoColor=white" alt="Node Version" />
    <img src="https://img.shields.io/badge/License-MIT-blue.svg?style=for-the-badge" alt="License" />
  </p>
</div>

---

## ⚡ Overview

**CollabCode** is a real-time collaborative frontend Web IDE designed for multi-user HTML, CSS, and JavaScript development with conflict-free synchronization. Built on **Yjs (CRDT)**, **Socket.IO**, and **Monaco Editor**, it combines live collaborative editing, colored remote cursors with user attribution, synchronized nested file/folder management, a sandboxed in-IDE Live Preview, and **CollabCode AI** for multi-step coding assistance with diff-preview approvals.

---

## 🛠️ Key Features & Architecture

* **Conflict-Free Real-Time Sync (Yjs CRDT + Socket.IO):** Synchronizes concurrent edits across multiple peers deterministically, with automatic reconnect state reconciliation and reload persistence.
* **Collaborators Panel, Live Cursors & Attribution:**
  * Displays total online users, Admin badge, Editor/Viewer roles, online/offline status, and live typing indicators.
  * Assigns distinct cursor colors and floating name labels near each participant's Monaco cursor, plus real-time selection highlights and recent code-change attribution.
* **Room Access Control:** Supports both open collaborative rooms and password-protected rooms (verified authoritatively on the server). Hosts retain admin-only controls to toggle edit access, update room settings, or remove participants.
* **Nested File & Folder Management:** Create files and nested folders, create files inside folders, rename, move, and delete files/folders with full real-time synchronization across all participants.
* **Sandboxed In-IDE Live Preview:** Renders multi-file HTML/CSS/JS projects inside a secure `about:srcdoc` iframe (`allow-scripts allow-modals`) with a `postMessage` storage bridge (persisting `localStorage` state across reloads without `allow-same-origin`) and runtime console capture.
* **CollabCode AI Agent:** Integrated coding assistant supporting multi-step execution plans, line-by-line diff proposals with explicit user approval/rejection, static diagnostics, runtime test execution, and automatic dual-provider fallback for high availability.

---

## 🏗️ System Architecture & Data Flow

```mermaid
graph TD
    subgraph ClientSpace ["Client Space (Browser Peers)"]
        C1["Peer 1 (React / Monaco / Explorer)"] <-->|"Yjs Delta + Cursor Sync"| Y1["Yjs CRDT Docs"]
        C2["Peer 2 (React / Monaco / Explorer)"] <-->|"Yjs Delta + Cursor Sync"| Y2["Yjs CRDT Docs"]
        C1 ---|"postMessage Bridge"| P1["Sandboxed Live Preview"]
    end

    subgraph SyncLayer ["Real-Time & API Layer"]
        Y1 <-->|"sync-update / tree-change / cursor-update"| S["Express + Socket.IO Server (Render)"]
        C1 <-->|"AI Chat / Plans / Proposals"| API["Vercel Serverless / Express AI Routes"]
    end

    subgraph BackendServices ["Persistence & AI Services"]
        S <-->|"Mongoose ODM"| DB[("MongoDB Atlas")]
        API -->|"Primary + Automatic Fallback"| AI["CollabCode AI"]
    end

    style C1 fill:#1f6feb,stroke:#58a6ff,stroke-width:2px,color:#fff
    style C2 fill:#1f6feb,stroke:#58a6ff,stroke-width:2px,color:#fff
    style Y1 fill:#d29922,stroke:#f1e05a,stroke-width:2px,color:#fff
    style Y2 fill:#d29922,stroke:#f1e05a,stroke-width:2px,color:#fff
    style P1 fill:#6e40c9,stroke:#a371f7,stroke-width:2px,color:#fff
    style S fill:#238636,stroke:#2ea043,stroke-width:2px,color:#fff
    style API fill:#0969da,stroke:#54aeff,stroke-width:2px,color:#fff
    style DB fill:#8b949e,stroke:#c9d1d9,stroke-width:2px,color:#fff
    style AI fill:#fd7e14,stroke:#ff922b,stroke-width:2px,color:#fff
```

---

## 💻 Tech Stack

* **Frontend:** React, Vite, Monaco Editor (`@monaco-editor/react`), Yjs, Socket.IO Client, Framer Motion, Lucide Icons
* **Backend:** Node.js, Express, Socket.IO, Yjs, MongoDB Atlas & Mongoose, JWT & bcryptjs
* **AI & Tooling:** CollabCode AI Agent (multi-step task engine, diff/proposal manager, diagnostic & runtime test engines)
* **Hosting:** Vercel (Frontend & Serverless AI APIs) + Render (Real-Time Socket.IO & Express Server)

---

## 📂 Repository Layout

```text
├── client/                     # React + Vite Frontend & Vercel Serverless Functions
│   ├── api/ai/                 # Serverless AI endpoints (chat, status, proposal, plan)
│   ├── src/components/         # LandingPage, EditorPage, AiChatWorkspace, etc.
│   ├── public/                 # Static assets
│   └── package.json
├── server/                     # Express + Socket.IO Backend Server
│   ├── models/                 # Mongoose schemas (User, Project, Room)
│   ├── routes/                 # Auth, Projects, Execute, AI Chat routes
│   ├── tools/                  # Agent tools, proposalManager, taskExecutionEngine, diagnosticEngine
│   ├── tests/                  # Automated unit, CRDT, security & socket behavioral tests
│   ├── server.js               # Express & Socket.IO server entry point
│   └── package.json
├── package.json                # Root workspace scripts (concurrently)
└── README.md
```

---

## 🚀 Local Development Setup

### 1. Clone Repository
```bash
git clone https://github.com/ashcodes2/CollabCode.git
cd CollabCode
```

### 2. Install Dependencies
```bash
npm run install-all
```

### 3. Configure Environment Variables
Create `.env` files in `server/` (and `client/` if needed) based on your environment configuration (`PORT`, `MONGODB_URI`, `JWT_SECRET`, and AI API credentials).

### 4. Run Locally
Start both the backend (`http://localhost:3001`) and frontend (`http://localhost:5173`) together:
```bash
npm start
```
Or run them in separate terminals:
```bash
npm run server
npm run client
```

### 5. Run Tests
```bash
cd server
npm test
node tests/run_all_agent_tests.mjs
```
