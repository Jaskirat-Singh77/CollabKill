# CollabKill — Fair Group Project Collaboration & Analytics

CollabKill is a full-stack, showcase-ready platform for ensuring fair collaboration in university group projects. It ships with a **self-contained Node.js + Express backend and persistent SQLite database** (`node:sqlite`), realistic demo data, live contribution recalculation, analytics, peer feedback, collaboration tools, and voice-enabled AI assistants — **with zero required external API keys or cloud setup**.

---

## ✨ Key Features

### Independent Backend & Database
- **Built-in SQLite (`node:sqlite`)** stored persistently at `server/data/collabkill.db` (WAL mode + foreign keys).
- **Salted `scrypt` password hashing** & persistent server-side session tokens.
- **Automatic realistic seed data** (3 projects, 5 accounts, tasks, sticky notes, chat history, shared specs, anonymous feedback, voice notes, AI nudges, and activity audit logs).
- **Dynamic contribution engine**: adding, editing, deleting, or completing tasks automatically recalculates every member's tasks completed, hours logged, and weighted contribution share in SQLite.

### Project & Team Management
- **Authentication (`/auth`)**: Sign up / sign in as Student or Professor, plus **one-click Demo Login** buttons.
- **Dashboard (`/dashboard`)**: Live stats, Active / Completed / Archived / All filter tabs, instant search, and a **Portfolio Analytics** modal powered by Recharts.
- **Create Project (`/project/new`)**: Full wizard for title, description, deadline, customizable phases, and initial team members.
- **Project Workspace (`/project/:id`)**:
  - **Overview**: Interactive phase switcher, project completion/archive/delete controls, and live activity feed.
  - **Tasks**: 3-column Kanban board (`To Do` → `In Progress` → `Completed`), task creation/editing, hours logging, tags, priority badges, search & assignee filter.
  - **Team**: Contribution share breakdown with balance badges (*Balanced*, *Needs Support*, *High Load*), add/remove members, and direct AI nudge actions.
  - **AI Insights**: Real-time health score, overdue task detection, workload imbalance alerts, strengths, recommendations, and one-click AI nudges.

### Collaboration Suite (`/collaborate/:id`)
- **Persistent Whiteboard**: Draggable sticky notes with inline editing, 4 colors, and automatic position saving.
- **Team Chat**: Persisted chat with auto-scroll and periodic live refresh.
- **Shared Document**: Editable Markdown-friendly specification doc with preview toggle, author, and timestamp tracking.
- **Voice Notes & AI Nudges**: Real browser `MediaRecorder` recording (with spoken text-memo fallback), nudge generator, acknowledgment tracking, and browser speech synthesis playback.

### Reporting & AI Assistants (`/reports/:id`)
- **Team Report**: Contribution bar chart, hours pie chart, and individual grading cards.
- **Member Report**: Dynamic member selector showing assigned tasks, hours, and share.
- **Anonymous Feedback**: Live peer ratings and comments plus an anonymous submission form (sender identity is intentionally never stored).
- **Timeline**: Task pipeline bar chart and live phase progression.
- **Interactive Video Summary & PDF Export**: Generates a slide-by-slide animated summary deck with Web Speech narration and snapshot history (plus one-click PDF export via `html2pdf.js`). Automatically uses Tavus if `TAVUS_API_KEY` is configured on the server.
- **AI Briefing Agent & Voice Assistant**: Floating assistants backed by `/api/assistant/chat` answering real questions about progress, fairness, overdue tasks, and nudges using live SQLite metrics. Speaks responses aloud using server-proxied ElevenLabs TTS (when `ELEVENLABS_API_KEY` is set) or browser Web Speech Synthesis automatically.

---

## 🚀 Quick Start (Zero Config)

**Prerequisite:** Node.js 22+ (uses built-in `node:sqlite`).

```bash
npm install
npm run dev
```

That starts both services together:
- **Frontend (Vite):** `http://localhost:5173`
- **Backend + SQLite API:** `http://localhost:3001` (proxied automatically via `/api`)

### Demo Accounts (pre-seeded)
| Role | Email | Password |
| :--- | :--- | :--- |
| **Student** | `alice@university.edu` | `password123` |
| **Professor** | `prof.miller@university.edu` | `password123` |
| Teammate | `bob@university.edu` | `password123` |
| Teammate | `charlie@university.edu` | `password123` |
| Teammate | `diana@university.edu` | `password123` |

### Production Build & Single-Server Run
```bash
npm run build
npm start
```
The Express server serves the built `dist/` frontend and `/api/*` endpoints from `http://localhost:3001`.

---

## 🔌 Optional External AI Environment Variables (Server-Side)

Keep keys off the client — set these in your server environment only if you want cloud AI voices/videos:

```env
PORT=3001
ELEVENLABS_API_KEY=your_elevenlabs_key   # Upgrades TTS from browser voice to ElevenLabs
TAVUS_API_KEY=your_tavus_key             # Upgrades interactive summary to Tavus video
TAVUS_REPLICA_ID=r783537ef5              # Optional custom replica ID
```

---

## 🏗 Project Structure

```
server/
├── db.js                  # SQLite schema, password hashing, contribution engine & seed data
├── index.js               # Express REST API, auth middleware, insights, AI chat & static serving
└── data/collabkill.db     # Auto-created persistent SQLite database
src/
├── types.ts               # Shared TypeScript interfaces
├── services/
│   ├── api.ts             # Typed REST API client
│   ├── speechSynthesisService.ts # Server ElevenLabs proxy + Web Speech fallback
│   └── speechRecognitionService.ts
├── contexts/
│   ├── AuthContext.tsx    # Session auth against /api/auth/*
│   ├── ProjectContext.tsx # Live CRUD against /api/projects/*
│   └── ToastContext.tsx   # Toast notifications
├── components/
│   ├── AIAssistantButton.tsx
│   ├── AIVideoAgent.tsx   # Animated briefing presenter
│   ├── VoiceAssistant.tsx # Voice/text SQLite-aware assistant
│   └── ProtectedRoute.tsx
└── pages/
    ├── LandingPage.tsx
    ├── AuthPage.tsx
    ├── Dashboard.tsx
    ├── CreateProject.tsx
    ├── ProjectDetails.tsx
    ├── Reports.tsx
    └── Collaborate.tsx
```

Legacy Supabase migrations and edge functions remain under `supabase/` for optional reference.
