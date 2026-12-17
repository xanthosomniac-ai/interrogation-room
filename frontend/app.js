(function () {
  const API_BASE = 'http://127.0.0.1:8000';

  const FALLBACK_REPO = {
    name: 'havkfinity/fin-ledger-api',
    stack: 'Python / FastAPI',
    filesCount: 14,
    summary: 'Demo fallback loaded (start the Python backend on port 8000 to scan live GitHub repos).',
    risks: [
      {
        id: 'r1',
        severity: 'CRITICAL',
        title: 'Race condition on wallet balance check',
        file: 'app/routes/transfer.py',
        line: 42,
        summary: 'Reads balance and writes debit in two separate queries without row locking.',
        code: [
          '39 | async def create_transfer(payload: TransferReq, db=Depends(get_db)):',
          '40 |     sender = await db.fetch_one("SELECT * FROM wallets WHERE id = :id", {"id": payload.from_id})',
          '41 |     # BUG: Concurrent requests can both pass this check',
          '42 |     if sender["balance"] < payload.amount:',
          '43 |         raise HTTPException(400, "Insufficient funds")',
          '44 |     await db.execute("UPDATE wallets SET balance = balance - :amt WHERE id = :id", {"amt": payload.amount})'
        ],
        question: 'In app/routes/transfer.py at line 42, what happens if two transfer requests hit this endpoint at the exact same millisecond?',
        followUp: 'How do you prevent a double-spend at the database level on line 42 without locking the whole table?',
        strongAnswer: 'Use a database transaction with SELECT FOR UPDATE or an atomic conditional UPDATE ... WHERE balance >= :amt.',
        suggestedFix: 'UPDATE wallets SET balance = balance - :amt WHERE id = :id AND balance >= :amt RETURNING balance;'
      },
      {
        id: 'r2',
        severity: 'HIGH',
        title: 'Negative transfer amount bypasses debit logic',
        file: 'app/schemas/transfer.py',
        line: 11,
        summary: 'amount is typed as float without gt=0 validation.',
        code: [
          '08 | class TransferReq(BaseModel):',
          '09 |     from_id: str',
          '10 |     to_id: str',
          '11 |     amount: float  # Missing Field(gt=0)',
          '12 |     note: Optional[str] = None'
        ],
        question: 'Look at app/schemas/transfer.py line 11: amount is a plain float. What stops an attacker from sending -5000?',
        followUp: 'Why is float itself risky for financial amounts on line 11?',
        strongAnswer: 'Use Pydantic Decimal with Field(gt=0) to reject negative values and prevent floating-point rounding bugs.',
        suggestedFix: 'amount: Decimal = Field(gt=0, max_digits=12, decimal_places=2)'
      }
    ]
  };

  const state = {
    screen: 'intake',
    judgeName: 'A. Sharma',
    repoData: null,
    severityFilter: 'ALL',
    selectedRiskIndex: 0,
    qIndex: 0,
    awaitingFollowUp: false,
    ttsEnabled: true,
    transcript: [],
    answers: [],
    liveMode: false
  };

  const screens = {
    intake: document.getElementById('screen-intake'),
    briefing: document.getElementById('screen-briefing'),
    interrogation: document.getElementById('screen-interrogation'),
    verdict: document.getElementById('screen-verdict')
  };

  function showToast(msg) {
    const toast = document.getElementById('toast');
    document.getElementById('toastMsg').textContent = msg;
    toast.classList.remove('hidden');
    toast.classList.add('flex');
    setTimeout(() => {
      toast.classList.add('hidden');
      toast.classList.remove('flex');
    }, 2400);
  }

  function escapeHtml(str) {
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function setScreen(name) {
    state.screen = name;
    Object.keys(screens).forEach((k) => screens[k].classList.toggle('hidden', k !== name));
    document.querySelectorAll('.step-pill').forEach((btn) => {
      const active = btn.dataset.nav === name;
      btn.classList.toggle('bg-room-limeDim', active);
      btn.classList.toggle('text-room-lime', active);
      btn.classList.toggle('text-room-muted', !active);
    });
    const showMeta = name !== 'intake';
    document.getElementById('judgeBadge').classList.toggle('hidden', !showMeta);
    document.getElementById('resetBtn').classList.toggle('hidden', !showMeta);
    document.getElementById('modeBadge').classList.toggle('hidden', !showMeta);
    if (showMeta) {
      document.getElementById('judgeBadge').textContent = 'Judge: ' + state.judgeName;
      document.getElementById('modeBadge').textContent = state.liveMode ? 'Backend: LIVE' : 'Backend: DEMO';
    }
  }

  // Screen 1: Submit Repo URL -> Try Python Backend, fallback to Demo
  document.getElementById('intakeForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    state.judgeName = document.getElementById('judgeName').value.trim() || 'Judge';
    const repoUrl = document.getElementById('repoUrl').value.trim();

    const progress = document.getElementById('scanProgress');
    const bar = document.getElementById('scanBar');
    const statusText = document.getElementById('scanStatusText');
    const pct = document.getElementById('scanPercent');
    const btn = document.getElementById('analyzeBtn');

    btn.disabled = true;
    progress.classList.remove('hidden');
    bar.style.width = '40%';
    pct.textContent = '40%';
    statusText.textContent = 'Sending repo to Python analyzer...';

    try {
      const res = await fetch(`${API_BASE}/api/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repo_url: repoUrl })
      });
      if (!res.ok) throw new Error('Backend returned ' + res.status);
      state.repoData = await res.json();
      state.liveMode = true;
    } catch (err) {
      state.repoData = FALLBACK_REPO;
      state.liveMode = false;
      showToast('Python backend offline — loaded Demo Repo so you can test UI & Voice');
    }

    state.selectedRiskIndex = 0;
    bar.style.width = '100%';
    pct.textContent = '100%';
    statusText.textContent = 'Briefing ready.';
    setTimeout(() => {
      btn.disabled = false;
      progress.classList.add('hidden');
      bar.style.width = '15%';
      renderBriefing();
      setScreen('briefing');
    }, 300);
  });

  function renderCodeLines(codeArr, targetLine, container) {
    container.innerHTML = codeArr.map((lineText) => {
      const m = lineText.match(/^(\d+)\s*\|/);
      const num = m ? parseInt(m[1], 10) : -1;
      const hit = num === targetLine;
      return `<div class="px-2 rounded ${hit ? 'bg-room-limeDim border-l-2 border-room-lime text-white' : 'text-gray-400'} whitespace-pre">${escapeHtml(lineText)}</div>`;
    }).join('');
  }

  function renderBriefing() {
    const repo = state.repoData;
    document.getElementById('briefingRepoName').textContent = repo.name;
    document.getElementById('briefingSummary').textContent = repo.summary;
    document.getElementById('metricFiles').textContent = repo.filesCount;
    document.getElementById('metricHigh').textContent = repo.risks.filter(r => r.severity === 'CRITICAL' || r.severity === 'HIGH').length;
    document.getElementById('metricEdge').textContent = repo.risks.length;
    document.getElementById('metricStack').textContent = repo.stack;

    const filtered = repo.risks.filter(r => state.severityFilter === 'ALL' || r.severity === state.severityFilter);
    const listEl = document.getElementById('riskList');
    listEl.innerHTML = '';

    filtered.forEach((risk) => {
      const idx = repo.risks.indexOf(risk);
      const selected = idx === state.selectedRiskIndex;
      const sevColor = risk.severity === 'CRITICAL'
        ? 'bg-red-500/15 text-red-400 border-red-500/30'
        : risk.severity === 'HIGH'
          ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
          : 'bg-room-limeDim text-room-lime border-room-lime/30';

      const card = document.createElement('button');
      card.type = 'button';
      card.className = `w-full text-left p-4 rounded-xl border transition-all ${selected ? 'bg-room-elevated border-room-lime/60' : 'bg-room-surface hairline hover:border-gray-600'}`;
      card.innerHTML = `
        <div class="flex items-center justify-between gap-2 mb-1.5">
          <span class="font-mono text-[10px] px-2 py-0.5 rounded border ${sevColor}">${risk.severity}</span>
          <span class="font-mono text-[11px] text-room-muted">${escapeHtml(risk.file)}:${risk.line}</span>
        </div>
        <div class="text-sm font-medium text-white">${escapeHtml(risk.title)}</div>
        <div class="text-xs text-room-muted mt-1">${escapeHtml(risk.summary)}</div>
      `;
      card.addEventListener('click', () => {
        state.selectedRiskIndex = idx;
        renderBriefing();
      });
      listEl.appendChild(card);
    });

    const preview = repo.risks[state.selectedRiskIndex] || repo.risks[0];
    if (preview) {
      document.getElementById('previewFileTitle').textContent = preview.file;
      document.getElementById('previewLineBadge').textContent = 'Line ' + preview.line;
      renderCodeLines(preview.code, preview.line, document.getElementById('previewCodeBox'));
    }
  }

  document.querySelectorAll('.sev-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.severityFilter = btn.dataset.sev;
      document.querySelectorAll('.sev-btn').forEach((b) => {
        const active = b.dataset.sev === state.severityFilter;
        b.className = active
          ? 'sev-btn px-3 py-1.5 rounded-md bg-room-elevated text-white border hairline'
          : 'sev-btn px-3 py-1.5 rounded-md text-room-muted hover:text-white border border-transparent';
      });
      renderBriefing();
    });
  });

  // Voice Output (works on localhost in Chrome/Edge)
  function speakText(text) {
    const wave = document.getElementById('waveContainer');
    const label = document.getElementById('voiceStateLabel');
    if (!state.ttsEnabled || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 1.02;
    utter.onstart = () => {
      wave.classList.add('wave-active');
      label.textContent = 'Interrogator Speaking...';
    };
    utter.onend = () => {
      wave.classList.remove('wave-active');
      label.textContent = 'Interrogator Ready';
    };
    window.speechSynthesis.speak(utter);
  }

  function askCurrentQuestion() {
    const risks = state.repoData.risks;
    const risk = risks[state.qIndex];
    if (!risk) {
      renderVerdict();
      setScreen('verdict');
      return;
    }
    document.getElementById('questionCounter').textContent = `Question ${state.qIndex + 1} of ${risks.length}`;
    document.getElementById('pinnedFileName').textContent = risk.file;
    document.getElementById('pinnedLineTag').textContent = `Pinned: Line ${risk.line}`;
    document.getElementById('pinnedRiskBanner').textContent = `Flagged Risk (${risk.severity}): ${risk.title}`;
    renderCodeLines(risk.code, risk.line, document.getElementById('pinnedCodeView'));

    const promptText = state.awaitingFollowUp ? risk.followUp : risk.question;
    state.transcript.push({ role: 'ai', text: promptText, isFollowUp: state.awaitingFollowUp });
    renderTranscript();
    speakText(promptText);
  }

  function renderTranscript() {
    const log = document.getElementById('transcriptLog');
    log.innerHTML = state.transcript.map((item) => {
      if (item.role === 'ai') {
        return `<div class="p-3 rounded-lg bg-room-bg border hairline">
          <div class="font-mono text-[10px] uppercase tracking-wider ${item.isFollowUp ? 'text-amber-400' : 'text-room-lime'} mb-1">
            ${item.isFollowUp ? 'Follow-Up Probe' : 'Interrogator'}
          </div>
          <div class="text-xs sm:text-sm text-gray-200 leading-relaxed">${escapeHtml(item.text)}</div>
        </div>`;
      }
      return `<div class="p-3 rounded-lg bg-room-elevated border border-gray-700/60 ml-6">
        <div class="font-mono text-[10px] uppercase tracking-wider text-room-muted mb-1">${escapeHtml(state.judgeName)}</div>
        <div class="text-xs sm:text-sm text-white leading-relaxed">${escapeHtml(item.text)}</div>
      </div>`;
    }).join('');
    log.scrollTop = log.scrollHeight;
  }

  function handleUserAnswer(rawText) {
    const text = rawText.trim();
    if (!text) return;
    const risk = state.repoData.risks[state.qIndex];
    if (!risk) return;

    document.getElementById('answerInput').value = '';
    state.transcript.push({ role: 'user', text });
    renderTranscript();

    const isVague = text.split(/\s+/).length < 8 || /probably|maybe|not sure|looks fine|i guess/i.test(text);
    if (isVague && !state.awaitingFollowUp) {
      state.awaitingFollowUp = true;
      setTimeout(askCurrentQuestion, 350);
      return;
    }

    state.answers.push({
      risk,
      userAnswer: text,
      score: isVague ? 58 : 88,
      critique: isVague
        ? 'Answer remained high-level without specifying a concrete safeguard.'
        : 'Clear root-cause explanation with an actionable fix.'
    });
    state.awaitingFollowUp = false;
    state.qIndex += 1;
    setTimeout(askCurrentQuestion, 400);
  }

  document.getElementById('startInterviewBtn').addEventListener('click', () => {
    state.qIndex = 0;
    state.awaitingFollowUp = false;
    state.transcript = [];
    state.answers = [];
    setScreen('interrogation');
    askCurrentQuestion();
  });

  document.getElementById('submitAnswerBtn').addEventListener('click', () => {
    handleUserAnswer(document.getElementById('answerInput').value);
  });

  document.getElementById('answerInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleUserAnswer(e.target.value);
    }
  });

  document.getElementById('ttsToggleBtn').addEventListener('click', (e) => {
    state.ttsEnabled = !state.ttsEnabled;
    e.target.textContent = 'AI Voice: ' + (state.ttsEnabled ? 'ON' : 'OFF');
    if (!state.ttsEnabled && 'speechSynthesis' in window) window.speechSynthesis.cancel();
  });

  document.getElementById('replayQuestionBtn').addEventListener('click', () => {
    const lastAi = [...state.transcript].reverse().find(t => t.role === 'ai');
    if (lastAi) speakText(lastAi.text);
  });

  // Laptop Microphone Input (works on localhost in Chrome/Edge)
  document.getElementById('micBtn').addEventListener('click', () => {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      showToast('Use Chrome or Edge on localhost for live mic input.');
      return;
    }
    const rec = new SpeechRec();
    rec.lang = 'en-US';
    rec.onstart = () => {
      document.getElementById('waveContainer').classList.add('wave-active');
      document.getElementById('voiceStateLabel').textContent = 'Listening... Speak now';
    };
    rec.onresult = (e) => {
      const spoken = e.results[0][0].transcript;
      document.getElementById('answerInput').value = spoken;
      handleUserAnswer(spoken);
    };
    rec.onerror = () => showToast('Mic blocked or unavailable — check browser mic permission.');
    rec.onend = () => {
      document.getElementById('waveContainer').classList.remove('wave-active');
      document.getElementById('voiceStateLabel').textContent = 'Interrogator Ready';
    };
    rec.start();
  });

  document.getElementById('endEarlyBtn').addEventListener('click', () => {
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    renderVerdict();
    setScreen('verdict');
  });

  function renderVerdict() {
    const hasAnswers = state.answers.length > 0;
    const answered = hasAnswers ? state.answers : state.repoData.risks.map(r => ({
      risk: r,
      userAnswer: 'Skipped.',
      score: 0,
      critique: 'No defense recorded.'
    }));
    const avg = hasAnswers
      ? Math.round(answered.reduce((a, b) => a + b.score, 0) / answered.length)
      : 0;
    document.getElementById('finalScoreNum').textContent = avg;
    document.getElementById('scoreSec').textContent = (hasAnswers ? Math.max(45, avg - 4) : 0) + '%';
    document.getElementById('scoreEdge').textContent = (hasAnswers ? Math.max(48, avg - 2) : 0) + '%';
    document.getElementById('scoreClarity').textContent = (hasAnswers ? Math.min(98, avg + 8) : 0) + '%';
    document.getElementById('verdictHeadline').textContent = !hasAnswers
      ? 'Incomplete — No Defense Recorded'
      : avg >= 82
        ? 'Approved — Strong Defense'
        : 'Conditional Pass — Hardening Needed';

    const container = document.getElementById('verdictCards');
    container.innerHTML = answered.map((item, idx) => `
      <div class="bg-room-surface border hairline rounded-xl p-5 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b hairline pb-3">
          <div>
            <span class="font-mono text-xs text-room-lime">${escapeHtml(item.risk.file)}:${item.risk.line}</span>
            <h4 class="text-sm font-semibold text-white mt-0.5">${escapeHtml(item.risk.title)}</h4>
          </div>
          <span class="font-mono text-xs px-2.5 py-1 rounded bg-room-elevated border hairline text-white">Score: ${item.score}/100</span>
        </div>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div class="bg-room-bg border hairline rounded-lg p-3.5 space-y-1.5">
            <div class="font-mono text-[10px] uppercase text-room-muted">Your Defense</div>
            <p class="text-gray-200">${escapeHtml(item.userAnswer)}</p>
            <p class="text-amber-300/90 font-mono text-[11px]">${escapeHtml(item.critique)}</p>
          </div>
          <div class="bg-room-bg border border-room-lime/25 rounded-lg p-3.5 space-y-1.5">
            <div class="font-mono text-[10px] uppercase text-room-lime">Stronger Answer</div>
            <p class="text-gray-200">${escapeHtml(item.risk.strongAnswer)}</p>
          </div>
        </div>
        <div class="bg-room-bg border hairline rounded-lg overflow-hidden">
          <div class="px-3.5 py-2 border-b hairline bg-room-elevated flex items-center justify-between">
            <span class="font-mono text-[11px] text-room-muted">Suggested Fix</span>
            <button type="button" data-copy-idx="${idx}" class="copy-fix-btn font-mono text-[11px] text-room-lime hover:underline">Copy Fix</button>
          </div>
          <pre class="p-3.5 font-mono text-xs text-gray-200 overflow-x-auto code-scroll">${escapeHtml(item.risk.suggestedFix)}</pre>
        </div>
      </div>
    `).join('');

    container.querySelectorAll('.copy-fix-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const fix = answered[parseInt(btn.dataset.copyIdx, 10)].risk.suggestedFix;
        navigator.clipboard?.writeText(fix).then(() => showToast('Suggested fix copied'));
      });
    });
  }

  function resetAll() {
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    state.qIndex = 0;
    state.selectedRiskIndex = 0;
    state.awaitingFollowUp = false;
    state.transcript = [];
    state.answers = [];
    setScreen('intake');
  }

  document.getElementById('resetBtn').addEventListener('click', resetAll);
  document.getElementById('restartBtn').addEventListener('click', resetAll);
  setScreen('intake');
})();