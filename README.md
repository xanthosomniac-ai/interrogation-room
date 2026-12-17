THE INTERROGATION ROOM — Repo-to-Interview and Code Auditor

A dark-mode developer tool built for the Havkfinity27 hackathon. Paste any public GitHub repository URL, let the Python backend audit its code and flag concrete security or edge-case risks, and defend your code in a live voice interview pinned to the exact file:line.

LIVE LINKS-

App (Frontend — Netlify):
https://interrogation-room-havk27.netlify.app

API (Backend — Render):
https://interrogation-room-z88y.onrender.com

Note: On the very first request after sitting idle, the free Render backend may take around 30 to 40 seconds to wake up.

DEMO VIDEO-

Watch Demo: https://your-demo-link

Pitch Deck (PDF): [View Slides](pitch-deck.pdf)

FEATURES-

- Repo Audit: Paste any public GitHub repo URL and get an instant audit
- Stack Detection: Auto-detects Python, JS/TS, React, Node, etc.
- Risk Flagging: Flags issues with CRITICAL, HIGH, MEDIUM severity plus exact file:line
- AI plus Static Analysis: Uses Gemini AI with automatic fallback to static analysis if AI fails
- Live Voice Interrogation: Browser TTS plus Speech Recognition for real interview practice
- Smart Follow-ups: Vague answers trigger sharper, deeper probes
- Verdict Report Card: Score (0-100), category breakdown, and copyable fixes

HOW IT WORKS-

1. 01 Intake Gate: Enter a reviewer name and paste any public GitHub repository URL.

2. 02 Architecture and Risk Briefing: The Python FastAPI backend fetches source files via the GitHub API, detects the stack, and uses Gemini AI (with automatic static-analysis fallback) to flag risks with severity badges (CRITICAL, HIGH, MEDIUM) and exact line numbers.

3. 03 Live Voice Interrogation: Split-screen room pairing browser voice synthesis plus Web Speech API microphone input with a pinned code viewer. Vague answers automatically trigger sharper follow-up probes.

4. 04 Verdict Report Card: Gives an overall score (0-100), category breakdown (Security, Edge Cases, Clarity), comparison of your defense vs. a stronger answer, and copyable code fixes.

TECH STACK-

- Frontend: HTML5, Tailwind CSS, Vanilla JavaScript, Web Speech API (SpeechRecognition and speechSynthesis)
- Backend: Python, FastAPI, Uvicorn, HTTPX, google-genai (Gemini API), python-dotenv
- Hosting: Netlify (Frontend) plus Render (Backend)

PROJECT STRUCTURE-

interrogation-room/
├── frontend/
│   ├── index.html
│   ├── styles.css
│   └── app.js
└── backend/
    ├── main.py
    ├── analyzer.py
    └── requirements.txt

GETTING STARTED-

Prerequisites

- Python 3.10+
- A Gemini API Key from Google AI Studio
- Optional: GitHub Personal Access Token (for higher API rate limits)

1. Clone the Repo

git clone https://github.com/YOUR-USERNAME/interrogation-room.git
cd interrogation-room

2. Backend Setup

cd backend
pip install -r requirements.txt

Create a .env file in backend/:

GEMINI_API_KEY=your_gemini_api_key_here
GITHUB_TOKEN=your_github_token_here

Run the backend:

uvicorn main:app --reload --port 8000

Backend will run at: http://localhost:8000

3. Frontend Setup

Open frontend/index.html with Live Server, or just open it in browser.

Update the API URL in frontend/app.js if running locally:

const API_BASE = "http://localhost:8000";

API Endpoints

GET / — Health check
POST /analyze — Analyze a GitHub repo
POST /interrogate — Generate next interview question based on answer
POST /verdict — Generate final score plus report card

Example Request:

curl -X POST https://interrogation-room-z88y.onrender.com/analyze -H "Content-Type: application/json" -d '{"repo_url": "https://github.com/octocat/hello-world", "reviewer_name": "Nisha"}'

Environment Variables

GEMINI_API_KEY — Required — Gemini API key for AI analysis
GITHUB_TOKEN — Optional — Increases GitHub API rate limit

DEPLOYMENT-

- Frontend: Deployed on Netlify from /frontend 
- Backend: Deployed on Render using
  uvicorn main:app --host 0.0.0.0 --port $PORT

FUTURE IMPROVEMENTS-

- Private repo support via GitHub OAuth
- PDF export of Verdict Reports
- Multi-language voice support
- Save interview history
- Full Gemini-graded scoring for spoken defenses

TEAM - TINY PEBBLES
Built for Havkfinity27 Hackathon

License
MIT License
