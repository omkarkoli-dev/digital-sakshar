# Digital Sakshar — Learn Digital. Live Safe.

A full-stack, trilingual (**English, Hindi, Marathi**) digital literacy platform built with a **Node.js + SQLite** backend (`server.js`, `node:sqlite`) and a warm glassmorphism SPA frontend packed with smooth animations, View Transitions, and interactive 3D effects.

## Folder Structure

```text
digital-sakshar/
├── server.js           # Node.js HTTP server (port 3000) serving frontend + REST API
├── package.json        # Scripts (`npm start`, `npm test`)
├── src/
│   ├── db.js           # SQLite schema & persistence layer (node:sqlite)
│   ├── seed.js         # Curriculum seeder (topics, lessons, videos, quizzes, glossary)
│   └── routes.js       # REST API endpoints & safe static file router
├── tests/
│   └── server.test.js  # Full-stack API & SQLite integration tests
├── data/               # Auto-created SQLite database (`digital-sakshar.db`)
├── index.html          # Main application shell
├── README.md           # This guide
├── css/
│   └── style.css       # Warm glassmorphism tokens, Devanagari typography, 3D & motion styles
└── js/
    ├── data.js         # Canonical trilingual curriculum (4 topics, 16 lessons, 12 videos, quizzes)
    ├── engine3d.js     # 3D hero canvas, 3D tilt/glare cards, parallax, confetti, QR & PNG certificates
    └── app.js          # SPA router, API integration, Try-It labs, LiteYouTube modal & dashboard
```

## How to Run (Full Stack on Port 3000)

Requires **Node.js 22.5+** (uses built-in `node:http` and `node:sqlite` with zero `npm install` dependencies).

```powershell
node server.js
```

Then open **http://localhost:3000** in your browser.

To run the automated full-stack test suite:

```powershell
node --test tests/server.test.js
```

> **Note:** Opening `index.html` directly via `file://` still works in offline local fallback mode.

## Key Features Included

- **Full-Stack Persistence (Node.js + SQLite)**: Server-seeded curriculum, persistent learner sessions (`ds_learner_id` cookie), saved preferences & profiles, server-side quiz grading, globally verifiable certificates (`/api/certificates/:code`), live platform stats, and persisted community feedback.

## Key Features Included

- **Warm Glassmorphism + 3D Effects**: Interactive mouse-driven 3D geodesic hero diorama, 3D perspective tilt cards with dynamic specular glare, scroll parallax orbs, and a 3D flip-in completion certificate.
- **Smooth Motion & Transitions**: Word-by-word hero mask reveal with copper sweep, sliding active pill nav indicator, floating left side dock (mobile bottom bar), odometer carousel (`01/04`), count-up stats, View Transitions API page routing, click ripples, SVG self-drawing checkmarks, and confetti bursts.
- **4 Topics & 16 Step-by-Step Lessons (EN / HI / MR)**: Computer Basics, Internet Knowledge, Digital Payments (UPI), and Cyber Security, with Read-Aloud (Web Speech API), glossary hover tooltips, and "Stay Safe" callouts.
- **Interactive "Try It" Labs**: On-screen Keyboard Practice, Safe Mock UPI QR Payment Simulator, 100% Local Password Strength Checker, and Phishing SMS Spotter.
- **Videos, Quizzes & Certificates**: Privacy-enhanced click-to-load `LiteYouTube` modal, animated Quiz Engine (70% pass mark), animated SVG Progress Rings, QR-coded downloadable PNG certificates, and built-in certificate verification.
- **Accessibility**: **Simple Mode** (`Aa` toggle) for solid high-contrast surfaces and reduced motion, keyboard navigation, `/` global search shortcut, and `prefers-reduced-motion` support.
