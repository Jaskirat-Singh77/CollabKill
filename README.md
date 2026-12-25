# CollabKill — Fair Group Project Collaboration & Analytics

CollabKill is a full-stack web platform that tracks real team contributions, coordinates tasks, and helps keep university group projects fair. It runs on **React 18 + TypeScript + Express + PostgreSQL**, with automatic schema initialization, demo seed data, collaboration tools, analytics, and voice-enabled AI assistants.

---

## Features

- **Project & Team Management:** Create projects with customizable phases and deadlines, add/remove members, manage a 3-column Kanban board (`To Do` → `In Progress` → `Completed`), log hours, and automatically recalculate weighted contribution percentages in PostgreSQL.
- **Role-Based Auth:** Sign up or sign in as a **Student** or **Professor** with **Argon2id** password hashing, secure **HttpOnly + SameSite=Lax** session cookies (SHA-256 hashed in DB), CSRF protection, rate limiting, and RBAC permission checks on every endpoint. Includes one-click Demo Login buttons after seeding.
- **Live Collaboration Suite:** Persistent draggable whiteboard sticky notes, auto-refreshing team chat, shared Markdown-friendly specification doc with preview toggle, browser voice notes, and AI nudges.
- **Analytics & Reports:** Portfolio analytics modal, team contribution bar/pie charts, individual member breakdown, anonymous peer feedback submission (sender identity is never stored), PDF export, and an interactive narrated summary presentation.
- **AI Assistants:** Data-aware Briefing Agent and Voice Assistant backed by `/api/assistant/chat` using live PostgreSQL metrics. Supports typed and voice input, speaking aloud via browser Web Speech Synthesis (or ElevenLabs when configured).

---

## Tech Stack

- **Frontend:** React 18, TypeScript, Vite, Tailwind CSS, React Router, Framer Motion, Recharts, `lucide-react`, `html2pdf.js`
- **Backend:** Node.js, Express, `pg` (`node-postgres`), `dotenv`
- **Database:** External / hosted **PostgreSQL** (Neon, Supabase Postgres, Railway, Render, AWS RDS, or local Postgres)

---

## Setup & Running Locally

### 1. Install dependencies
```bash
npm install
```

### 2. Configure PostgreSQL
Copy `.env.example` to `.env` and add your PostgreSQL connection string:

```bash
cp .env.example .env
```

```env
DATABASE_URL=postgresql://USER:PASSWORD@HOST:5432/DATABASE?sslmode=require
PORT=3001
```

> SSL is enabled automatically for remote hosts and disabled for `localhost`/`127.0.0.1` (override anytime with `PGSSL=false` or `PGSSL=true`).

### 3. Start the app
```bash
npm run dev
```
- **Frontend (Vite):** `http://localhost:5173`
- **Backend API (Express + PostgreSQL):** `http://localhost:3001` (proxied via `/api`)

On first startup, the server automatically creates all 13 PostgreSQL tables and seeds realistic demo projects and accounts.

### Demo Accounts (auto-seeded)
| Role | Email | Password |
| :--- | :--- | :--- |
| **Student** | `alice@university.edu` | `password123` |
| **Professor** | `prof.miller@university.edu` | `password123` |

### Production Build
```bash
npm run build
npm start
```
Express serves both the built `dist/` frontend and `/api/*` from `http://localhost:3001`.

---

## Optional Server-Side AI Keys

All external keys stay on the server (never exposed to the browser):

```env
ELEVENLABS_API_KEY=your_elevenlabs_key   # Upgrades TTS from browser voice to ElevenLabs
TAVUS_API_KEY=your_tavus_key             # Upgrades interactive summary to Tavus video
TAVUS_REPLICA_ID=r783537ef5              # Optional custom Tavus replica ID
```

---

## Project Structure

```text
server/
├── db.js                  # PostgreSQL pool, schema migration, contribution engine & seed data
└── index.js               # Express REST API, auth middleware, insights, AI chat & static serving
src/
├── types.ts               # Shared TypeScript interfaces
├── services/
│   ├── api.ts             # Typed REST API client
│   ├── speechSynthesisService.ts
│   └── speechRecognitionService.ts
├── contexts/
│   ├── AuthContext.tsx
│   ├── ProjectContext.tsx
│   └── ToastContext.tsx
├── components/
│   ├── AIAssistantButton.tsx
│   ├── AIVideoAgent.tsx
│   ├── VoiceAssistant.tsx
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
