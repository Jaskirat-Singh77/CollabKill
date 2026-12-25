# CollabKill — Fair Group Project Collaboration & Analytics

**Live App:** [https://collabkill.onrender.com/](https://collabkill.onrender.com/)

CollabKill is a full-stack web platform that tracks real team contributions, coordinates tasks, and helps keep university group projects fair. Built with **React 18 + TypeScript + Express + PostgreSQL**, hardened with **Argon2id** password hashing, **HttpOnly** session cookies, **RBAC**, and strict input validation.

---

## Features

- **Project & Team Management:** Create projects with customizable phases and deadlines, manage a 3-column Kanban board (`To Do` → `In Progress` → `Completed`), log hours, and automatically recalculate weighted contribution percentages in PostgreSQL.
- **Security & RBAC:**
  - **Argon2id** password hashing (`64 MiB`, `t=3`, `p=1`) with automatic migration from legacy hashes.
  - **Secure session cookies:** `HttpOnly; SameSite=Lax; Path=/api` (`Secure` automatically enabled in production/HTTPS), with only SHA-256 token digests stored in PostgreSQL.
  - **Role-Based Access Control:** `student` vs `professor` global roles plus per-project `owner` / `member` / `professor` permissions enforced server-side on every endpoint. Professor signups require `PROFESSOR_SIGNUP_CODE`.
  - **Hardening:** Parameterized SQL queries, UUID validation, strict CORS allowlist, CSRF header/origin checks, `helmet` security headers, rate limiting, and server-side API keys.
- **Collaboration Suite:** Persistent draggable whiteboard sticky notes, auto-refreshing team chat, shared specification document with preview toggle, browser voice notes, and AI nudges.
- **Analytics & Reports:** Portfolio analytics modal, team contribution charts, member grading breakdown, anonymous peer feedback (sender identity is never stored), PDF export, and an interactive narrated summary presentation.
- **AI Assistants:** Data-aware Briefing Agent and Voice Assistant backed by `/api/assistant/chat` using live PostgreSQL metrics and browser Web Speech Synthesis (with optional server-side ElevenLabs TTS).

---

## Tech Stack

- **Frontend:** React 18, TypeScript, Vite, Tailwind CSS, React Router, Framer Motion, Recharts, `lucide-react`, `html2pdf.js`
- **Backend:** Node.js (20+), Express, `pg`, `argon2`, `helmet`, `cookie-parser`, `express-rate-limit`, `dotenv`
- **Database:** PostgreSQL (Supabase, Neon, Railway, Render, AWS RDS, or local Postgres)

---

## Local Development

### 1. Install dependencies
```bash
npm install
```

### 2. Configure environment
Copy `.env.example` to `.env` and set your PostgreSQL connection string:

```env
DATABASE_URL=postgresql://USER:PASSWORD@HOST:5432/DATABASE?sslmode=require
PORT=3001
PROFESSOR_SIGNUP_CODE=your-faculty-signup-code
```

> SSL is enabled automatically for remote hosts and disabled for `localhost`/`127.0.0.1` (override with `PGSSL=false` or `PGSSL=true`).

### 3. Run
```bash
npm run dev
```
- **Frontend:** `http://localhost:5173`
- **Backend API:** `http://localhost:3001` (proxied via `/api`)

Tables are created automatically on first startup. Register your first account from `/auth` (use your `PROFESSOR_SIGNUP_CODE` to create a professor account).

---

## Production Deployment

CollabKill runs as a **single full-stack Node.js service** — Express serves both the built `dist/` frontend and `/api/*` from the same origin, so `HttpOnly` cookies work cleanly with zero cross-origin friction.

### Render (Blueprint included)
1. Push the repository to GitHub (confirm `.env` is not committed).
2. On [Render](https://render.com), choose **New + → Blueprint** (reads [render.yaml](render.yaml)) or **Web Service** with:
   - **Build Command:** `npm ci --include=dev && npm run build`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/api/health`
3. Set environment variables: `DATABASE_URL` (use Supabase's **Session pooler** URI on port `5432`), `CORS_ORIGIN` (your live `https://...` URL), and `PROFESSOR_SIGNUP_CODE`.

### Docker (Railway / Fly.io / Cloud Run / VPS)
```bash
docker build -t collabkill .
docker run -p 3001:3001 \
  -e NODE_ENV=production \
  -e DATABASE_URL="postgresql://..." \
  -e CORS_ORIGIN="https://your-domain.com" \
  -e PROFESSOR_SIGNUP_CODE="your-strong-code" \
  collabkill
```

### Optional Server-Side AI Keys
```env
ELEVENLABS_API_KEY=your_elevenlabs_key
TAVUS_API_KEY=your_tavus_key
TAVUS_REPLICA_ID=r783537ef5
```

---

## Project Structure

```text
server/
├── db.js                  # PostgreSQL pool, Argon2id hashing, schema init & contribution engine
└── index.js               # Express API, RBAC, cookies, Helmet, rate limiting & static serving
src/
├── types.ts
├── services/
│   ├── api.ts
│   ├── speechRecognitionService.ts
│   └── speechSynthesisService.ts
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
