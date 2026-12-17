# HR's Universe — by Recruvate

A video-first hiring and talent-matching platform connecting job seekers and HR teams through short video introductions, CV matching, swipe-based candidate review, and an ATS pipeline.

- **Repository:** https://github.com/mondalankur011-ctrl/Recruvate-App
- **Tech Stack:** React, Vite, Tailwind CSS, Lucide Icons, Supabase (Auth, Postgres, Storage, Realtime), with automatic offline local demo mode.

---

## Prerequisites

- **Node.js** v18+ (`node -v`)
- **npm** (`npm -v`)
- **Git**

---

## Run Locally (Instant Setup — No Backend Required)

When no `.env` file is present, the app automatically runs in local demo mode preloaded with all **14 recruiter opening videos** (`public/recruter-video/`) and **10 demo candidate profiles, intro videos, and CVs** (`public/candidate/`), persisted in `localStorage`.

```bash
# 1. Clone the repository
git clone https://github.com/mondalankur011-ctrl/Recruvate-App.git
cd Recruvate-App

# 2. Install dependencies
npm install

# 3. Start the local Vite development server
npm run dev
```

Open **http://localhost:5173/** in your browser.

*(Note: If you cloned a wrapper folder containing `Recruvate-App/` inside it, run `npm install` and `npm run dev` inside the `Recruvate-App/` directory.)*

---

## Exploring the App Locally

### Job Seeker Flow
- **Landing / Sign Up / Log In:** `/landing`, `/register`, `/login`
- You can sign up with any email locally or log in directly with any pre-seeded demo candidate (for example, `demo.aditya.recruvate@gmail.com` or `demo.palak.recruvate@gmail.com` with any password in local mode) to view matched vacancies, watch recruiter videos, review application status, and inspect candidate CVs/videos.

### HR & Recruiter Portal
- **HR Login:** `/employer/login`
  - **Login ID:** `demo-hr`
  - **Password:** `recruvate2026` *(case-sensitive)*
  - Solve the math verification check and enter **OTP:** `123456`
- **Mobile HR Dashboard:** `/employer/dashboard` — watch recruiter vacancy videos, post new openings, and swipe-review candidate video pitches & CVs.
- **Enterprise Web ATS:** `/employer-web/dashboard` & `/employer-web/workspace`

---

## Optional: Connect a Live Supabase Backend

If you want persistent multi-user auth, Postgres Realtime sync, and file uploads to Supabase Storage:

1. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
2. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in `.env` from **Supabase Dashboard → Project Settings → API**.
3. Run `supabase/schema.sql` once in **Supabase Dashboard → SQL Editor** to create the tables, RLS policies, realtime publication, and `resumes` / `videos` storage buckets.
4. Restart `npm run dev`.

---

## Available Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Start Vite dev server (`http://localhost:5173/`) |
| `npm run build` | Build production bundle into `dist/` |
| `npm run preview` | Preview the production build locally |
| `npm run lint` | Run ESLint checks |
| `npm run typecheck` | Run TypeScript/JS config check (`jsconfig.json`) |
