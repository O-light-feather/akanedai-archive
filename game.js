// ===== 拡張子自動フォールバック ＆ ライトボックス =====
function tryNextExt(img, baseName) {
  const exts = ['.jpg', '.png', '.webp', '.jpeg'];
  const currentIdx = parseInt(img.dataset.extIdx || '0', 10);
  if (currentIdx + 1 < exts.length) {
    img.dataset.extIdx = String(currentIdx + 1);
    img.src = baseName + exts[currentIdx + 1];
  } else {
    img.onerror = null;
    img.alt = `[画像未配置: ${baseName}.jpg または .png を同じフォルダに置いてください]`;
  }
}

function openLightbox(src) {
  document.getElementById('lightbox-img').src = src;
  document.getElementById('lightbox').classList.add('open');
}
function closeLightbox() {
  document.getElementById('lightbox').classList.remove('open');
}

// ===== 状態管理 =====
const STORAGE_KEY = 'nobuyo_archive_v10';
function createDefaultState() {
  return {
    visualMode: null,
    mobileTab: 'story',
    unlockedPages: ['p01'],
    activePage: 'p01',
    albumPage: 0,
    pageSteps: {
      p01: 1, p02: 1, p03: 1,
      a01: 1, a02: 1, a03: 1, a04: 1,
      b00a: 1, b00b: 1,
      b01: 1, b02: 1, b03: 1, b04: 1, b05: 1, b06: 1, b07: 1
    },
    unreadPages: [],
    interviews: {
      shop: { started: false, asked: [], ended: false },
      mai: { status: 'idle', asked: [] },
      kenta: { status: 'idle', asked: [] }
    },
    unlockedDocs: [],
    activeDoc: null,
    searchHistory: [],
    deadEndReached: false,
    truthBranchUnlocked: false,
    badEndReached: false,
    slideBlackedOut: false,
    slidePaintDataUrl: null,
    trueEndReached: false
  };
}

let state = createDefaultState();

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.unlockedPages)) {
        const def = createDefaultState();
        state = { ...def, ...parsed };
        state.pageSteps = { ...def.pageSteps, ...(parsed.pageSteps || {}) };
        state.searchHistory = Array.isArray(parsed.searchHistory) ? parsed.searchHistory : [];
        state.interviews = {
          shop: { ...def.interviews.shop, ...(parsed.interviews?.shop || {}) },
          mai: { ...def.interviews.mai, ...(parsed.interviews?.mai || {}) },
          kenta: { ...def.interviews.kenta, ...(parsed.interviews?.kenta || {}) }
        };
        if (state.interviews.mai.status === 'ringing') state.interviews.mai.status = 'live';
        if (state.interviews.kenta.status === 'ringing') state.interviews.kenta.status = 'live';
      }
    }
  } catch (e) {}
}

function saveState() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) {}
}

function isMildMode() { return state.visualMode === 'mild'; }
function isContaminated() { return state.badEndReached && !state.trueEndReached; }
function imgBase(baseName) { return isMildMode() ? `${baseName}_mild` : baseName; }

function triggerVibrate(pattern) {
  if (isMildMode()) return;
  try { if (navigator.vibrate) navigator.vibrate(pattern); } catch (e) {}
}

// ===== Web Audio API サウンドエンジン =====
let audioCtx = null;
let audioEnabled = true;
let lastMarkerSoundTime = 0;
let droneNodes = null;
let droneCurrentMild = null;
let heartbeatTimeout = null;
let idlePushbackTimer = null;
let currentPaintIntensity = 0;

function ensureAudio() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === 'suspended') audioCtx.resume();
}

function playRingback() {
  if (!audioEnabled) return;
  try {
    ensureAudio();
    const now = audioCtx.currentTime;
    const ringOnce = (offset) => {
      const carrier = audioCtx.createOscillator();
      const mod = audioCtx.createOscillator();
      const modGain = audioCtx.createGain();
      const mainGain = audioCtx.createGain();
      carrier.type = 'sine'; carrier.frequency.setValueAtTime(400, now + offset);
      mod.type = 'sine'; mod.frequency.setValueAtTime(16, now + offset);
      modGain.gain.setValueAtTime(0.032, now + offset);
      mainGain.gain.setValueAtTime(0.038, now + offset);
      mod.connect(modGain); modGain.connect(mainGain.gain);
      carrier.connect(mainGain); mainGain.connect(audioCtx.destination);
      carrier.start(now + offset); mod.start(now + offset);
      carrier.stop(now + offset + 0.85); mod.stop(now + offset + 0.85);
    };
    ringOnce(0.05);
    ringOnce(1.15);
  } catch (e) {}
}

function playHangupBeep() {
  if (!audioEnabled) return;
  try {
    ensureAudio();
    const now = audioCtx.currentTime;
    for (let i = 0; i < 3; i++) {
      const t = now + i * 0.45;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine'; osc.frequency.setValueAtTime(400, t);
      gain.gain.setValueAtTime(0.045, t); gain.gain.setValueAtTime(0.0001, t + 0.24);
      osc.connect(gain); gain.connect(audioCtx.destination);
      osc.start(t); osc.stop(t + 0.26);
    }
  } catch (e) {}
}

function stopDrone(immediate = false) {
  if (!droneNodes) return;
  try {
    const { master, sources } = droneNodes;
    const now = audioCtx ? audioCtx.currentTime : 0;
    if (audioCtx && !immediate) {
      master.gain.cancelScheduledValues(now);
      master.gain.setValueAtTime(master.gain.value, now);
      master.gain.linearRampToValueAtTime(0.0001, now + 0.35);
      setTimeout(() => sources.forEach(s => { try { s.stop(); } catch (e) {} }), 380);
    } else {
      sources.forEach(s => { try { s.stop(); } catch (e) {} });
    }
  } catch (e) {}
  droneNodes = null;
  droneCurrentMild = null;
}

function startDrone() {
  if (!audioEnabled) return;
  const mild = isMildMode();
  if (droneNodes && droneCurrentMild === mild) return;
  if (droneNodes) stopDrone(true);
  try {
    ensureAudio();
    const now = audioCtx.currentTime;
    const master = audioCtx.createGain();
    master.gain.setValueAtTime(0.0001, now);
    master.gain.linearRampToValueAtTime(mild ? 0.02 : 0.052, now + 1.2);
    master.connect(audioCtx.destination);

    const sources = [];
    const osc1 = audioCtx.createOscillator();
    osc1.type = 'sine'; osc1.frequency.setValueAtTime(mild ? 58 : 52, now);
    osc1.connect(master); osc1.start(now); sources.push(osc1);

    if (!mild) {
      const osc2 = audioCtx.createOscillator();
      const g2 = audioCtx.createGain();
      osc2.type = 'triangle'; osc2.frequency.setValueAtTime(53.4, now);
      g2.gain.setValueAtTime(0.35, now);
      osc2.connect(g2); g2.connect(master); osc2.start(now); sources.push(osc2);

      const buzz = audioCtx.createOscillator();
      const buzzFilter = audioCtx.createBiquadFilter();
      const buzzGain = audioCtx.createGain();
      buzz.type = 'sawtooth'; buzz.frequency.setValueAtTime(120, now);
      buzzFilter.type = 'bandpass'; buzzFilter.frequency.setValueAtTime(420, now); buzzFilter.Q.setValueAtTime(3.2, now);
      buzzGain.gain.setValueAtTime(0.11, now);
      buzz.connect(buzzFilter); buzzFilter.connect(buzzGain); buzzGain.connect(master);
      buzz.start(now); sources.push(buzz);
    }
    droneNodes = { master, sources };
    droneCurrentMild = mild;
  } catch (e) {}
}

function syncDroneAudio() {
  if (!audioEnabled || state.trueEndReached || !state.visualMode) {
    stopDrone(state.trueEndReached);
    return;
  }
  const shouldPlay =
    isContaminated() ||
    (state.activeDoc === 'doc05' && !state.slideBlackedOut);
  if (shouldPlay) startDrone();
  else stopDrone(false);
}

function playTinnitus(duration = 1.6, intensity = 1.0) {
  if (!audioEnabled) return;
  try {
    ensureAudio();
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    if (isMildMode()) {
      osc.type = 'sine'; osc.frequency.setValueAtTime(190, now); osc.frequency.linearRampToValueAtTime(160, now + 0.6);
      gain.gain.setValueAtTime(0.001, now); gain.gain.linearRampToValueAtTime(0.025, now + 0.08); gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.65);
      osc.connect(gain); gain.connect(audioCtx.destination);
      osc.start(now); osc.stop(now + 0.68);
      return;
    }
    osc.type = 'sine'; osc.frequency.setValueAtTime(4450, now); osc.frequency.linearRampToValueAtTime(4180, now + duration);
    gain.gain.setValueAtTime(0.0001, now); gain.gain.linearRampToValueAtTime(0.032 * intensity, now + 0.06); gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain); gain.connect(audioCtx.destination);
    osc.start(now); osc.stop(now + duration + 0.05);
  } catch (e) {}
}

function playScareStinger() {
  if (!audioEnabled || isMildMode()) return;
  try {
    ensureAudio();
    const now = audioCtx.currentTime;
    const sub = audioCtx.createOscillator();
    const subGain = audioCtx.createGain();
    sub.type = 'sawtooth';
    sub.frequency.setValueAtTime(115, now);
    sub.frequency.exponentialRampToValueAtTime(28, now + 0.45);
    subGain.gain.setValueAtTime(0.24, now);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.55);
    sub.connect(subGain); subGain.connect(audioCtx.destination);
    sub.start(now); sub.stop(now + 0.58);

    [622.25, 659.25, 932.33].forEach((freq) => {
      const osc = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.linearRampToValueAtTime(freq * 0.94, now + 0.75);
      g.gain.setValueAtTime(0.045, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.8);
      osc.connect(g); g.connect(audioCtx.destination);
      osc.start(now); osc.stop(now + 0.82);
    });
  } catch (e) {}
}

function triggerSlideFaceZoom() {
  if (state.slideBlackedOut) return;

  if (isMildMode()) {
    setTimeout(() => {
      const img = document.querySelector('#paint-stage img');
      if (!img) return;
      img.classList.remove('mild-face-zoom');
      void img.offsetWidth;
      img.classList.add('mild-face-zoom');
      playTinnitus(1.1, 0.7);
    }, 450);
    return;
  }

  setTimeout(() => {
    if (state.activeDoc !== 'doc05' || state.slideBlackedOut) return;
    const overlay = document.getElementById('jumpscare-overlay');
    const img = document.getElementById('jumpscare-img');
    if (!overlay || !img) return;

    const base = imgBase('slide_corrupted');
    img.dataset.extIdx = '0';
    img.onerror = () => tryNextExt(img, base);
    img.src = `${base}.jpg`;

    overlay.classList.remove('active');
    void overlay.offsetWidth;
    overlay.classList.add('active');

    playScareStinger();
    playTinnitus(2.0, 1.15);
    triggerVibrate([160, 40, 220]);

    const veil = document.getElementById('red-flash-veil');
    if (veil) {
      veil.classList.add('active');
      setTimeout(() => veil.classList.remove('active'), 320);
    }

    setTimeout(() => {
      overlay.classList.remove('active');
    }, 940);
  }, 650);
}

function playHeartbeatPulse(level01) {
  if (!audioEnabled) return;
  try {
    ensureAudio();
    const mild = isMildMode();
    const volBase = mild ? (0.045 + level01 * 0.035) : (0.09 + level01 * 0.13);
    const now = audioCtx.currentTime;
    const thump = (offset, freqStart, volMul) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freqStart, now + offset);
      osc.frequency.exponentialRampToValueAtTime(34, now + offset + 0.13);
      gain.gain.setValueAtTime(0.001, now + offset);
      gain.gain.linearRampToValueAtTime(volBase * volMul, now + offset + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.17);
      osc.connect(gain); gain.connect(audioCtx.destination);
      osc.start(now + offset); osc.stop(now + offset + 0.19);
    };
    thump(0, 82, 1.0);
    thump(0.16, 68, 0.72);
  } catch (e) {}
}

function stopHeartbeatLoop() {
  if (heartbeatTimeout) { clearTimeout(heartbeatTimeout); heartbeatTimeout = null; }
  currentPaintIntensity = 0;
}

function scheduleNextHeartbeat() {
  if (heartbeatTimeout) clearTimeout(heartbeatTimeout);
  if (state.activeDoc !== 'doc05' || state.slideBlackedOut || !state.badEndReached || currentPaintIntensity <= 0) return;
  playHeartbeatPulse(currentPaintIntensity);
  const mild = isMildMode();
  const intervalMs = mild
    ? Math.round(950 - currentPaintIntensity * 390)
    : Math.round(900 - currentPaintIntensity * 485);
  heartbeatTimeout = setTimeout(scheduleNextHeartbeat, intervalMs);
}

function updateHeartbeatIntensity(ratio) {
  const wasOff = currentPaintIntensity <= 0;
  currentPaintIntensity = Math.max(0, Math.min(1, ratio));
  if (currentPaintIntensity <= 0) stopHeartbeatLoop();
  else if (wasOff) scheduleNextHeartbeat();
}

function playCassetteStart() {
  if (!audioEnabled) return;
  try {
    ensureAudio();
    const now = audioCtx.currentTime;
    const mild = isMildMode();
    const clickBufLen = Math.floor(audioCtx.sampleRate * 0.09);
    const clickBuf = audioCtx.createBuffer(1, clickBufLen, audioCtx.sampleRate);
    const cd = clickBuf.getChannelData(0);
    for (let i = 0; i < clickBufLen; i++) {
      const env = i < clickBufLen * 0.35 ? 1 : (i > clickBufLen * 0.55 && i < clickBufLen * 0.8 ? 0.75 : 0.1);
      cd[i] = (Math.random() * 2 - 1) * env;
    }
    const clickSrc = audioCtx.createBufferSource(); clickSrc.buffer = clickBuf;
    const clickFilter = audioCtx.createBiquadFilter(); clickFilter.type = 'bandpass'; clickFilter.frequency.setValueAtTime(950, now);
    const clickGain = audioCtx.createGain(); clickGain.gain.setValueAtTime(mild ? 0.1 : 0.17, now);
    clickSrc.connect(clickFilter); clickFilter.connect(clickGain); clickGain.connect(audioCtx.destination);
    clickSrc.start(now);

    const hissDur = 2.1;
    const hissBuf = audioCtx.createBuffer(1, Math.floor(audioCtx.sampleRate * hissDur), audioCtx.sampleRate);
    const hd = hissBuf.getChannelData(0);
    for (let i = 0; i < hd.length; i++) hd[i] = (Math.random() * 2 - 1) * 0.5;
    const hissSrc = audioCtx.createBufferSource(); hissSrc.buffer = hissBuf;
    const hissFilter = audioCtx.createBiquadFilter(); hissFilter.type = 'bandpass'; hissFilter.frequency.setValueAtTime(2200, now + 0.1);
    const hissGain = audioCtx.createGain();
    hissGain.gain.setValueAtTime(0.0001, now + 0.1);
    hissGain.gain.linearRampToValueAtTime(mild ? 0.022 : 0.048, now + 0.35);
    hissGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.1 + hissDur);
    hissSrc.connect(hissFilter); hissFilter.connect(hissGain); hissGain.connect(audioCtx.destination);
    hissSrc.start(now + 0.1);
  } catch (e) {}
}

function playNotification(kind = 'urgent') {
  if (!audioEnabled) return;
  try {
    ensureAudio();
    const now = audioCtx.currentTime;
    const mild = isMildMode();
    const vol = mild ? 0.042 : 0.072;
    const ping = (offset, f1, f2) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f1, now + offset);
      osc.frequency.setValueAtTime(f2, now + offset + 0.08);
      gain.gain.setValueAtTime(vol, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.28);
      osc.connect(gain); gain.connect(audioCtx.destination);
      osc.start(now + offset); osc.stop(now + offset + 0.3);
    };
    if (kind === 'urgent') {
      ping(0.0, 880, 1174.66);
      ping(0.42, 880, 1174.66);
      triggerVibrate([90, 80, 90]);
    } else {
      ping(0.0, 659.25, 880);
    }
  } catch (e) {}
}

function playMarkerScratch() {
  if (!audioEnabled) return;
  const nowMs = Date.now();
  if (nowMs - lastMarkerSoundTime < 65) return;
  lastMarkerSoundTime = nowMs;
  try {
    ensureAudio();
    const duration = 0.065;
    const buf = audioCtx.createBuffer(1, Math.floor(audioCtx.sampleRate * duration), audioCtx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * 0.6;
    const noise = audioCtx.createBufferSource(); noise.buffer = buf;
    const filter = audioCtx.createBiquadFilter(); filter.type = 'bandpass'; filter.frequency.value = 1400 + Math.random() * 600; filter.Q.value = 2.8;
    const gain = audioCtx.createGain(); gain.gain.setValueAtTime(0.08, audioCtx.currentTime); gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + duration);
    noise.connect(filter); filter.connect(gain); gain.connect(audioCtx.destination);
    noise.start();
  } catch (e) {}
}

function playSound(mode) {
  if (!audioEnabled) return;
  try {
    ensureAudio();
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain); gain.connect(audioCtx.destination);
    if (mode === 'click') {
      osc.type = 'sine'; osc.frequency.setValueAtTime(480, now);
      gain.gain.setValueAtTime(0.032, now); gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
      osc.start(now); osc.stop(now + 0.05);
    } else if (mode === 'hit') {
      osc.type = 'triangle'; osc.frequency.setValueAtTime(390, now); osc.frequency.setValueAtTime(580, now + 0.07);
      gain.gain.setValueAtTime(0.048, now); gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.start(now); osc.stop(now + 0.22);
    } else if (mode === 'miss') {
      osc.type = 'sawtooth'; osc.frequency.setValueAtTime(135, now);
      gain.gain.setValueAtTime(0.032, now); gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.start(now); osc.stop(now + 0.16);
    } else if (mode === 'eerie') {
      osc.type = 'sine'; osc.frequency.setValueAtTime(112, now); osc.frequency.linearRampToValueAtTime(84, now + 0.55);
      gain.gain.setValueAtTime(isMildMode() ? 0.04 : 0.08, now); gain.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
      osc.start(now); osc.stop(now + 0.6);
    } else if (mode === 'dread') {
      osc.type = 'sawtooth'; osc.frequency.setValueAtTime(72, now); osc.frequency.linearRampToValueAtTime(46, now + 1.4);
      gain.gain.setValueAtTime(isMildMode() ? 0.04 : 0.09, now); gain.gain.exponentialRampToValueAtTime(0.001, now + 1.5);
      osc.start(now); osc.stop(now + 1.5);
    } else if (mode === 'seal') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(330, now);
      osc.frequency.setValueAtTime(440, now + 0.14);
      osc.frequency.setValueAtTime(554.37, now + 0.28);
      gain.gain.setValueAtTime(0.06, now); gain.gain.exponentialRampToValueAtTime(0.001, now + 0.85);
      osc.start(now); osc.stop(now + 0.85);
    }
  } catch (e) {}
}

function setPageShakeLevel(level) {
  document.body.classList.remove('shake-lv1', 'shake-lv2', 'shake-lv3');
  if (isMildMode()) return;
  if (level === 1) document.body.classList.add('shake-lv1');
  if (level === 2) document.body.classList.add('shake-lv2');
  if (level >= 3) document.body.classList.add('shake-lv3');
}

function spawnEdgePhantomWord(customText = null) {
  const layer = document.getElementById('edge-phantom-layer');
  if (!layer) return;
  const words = ['やめて', 'みてるよ', 'にげないで', 'けさないで', 'わすれないで', 'かおをみて'];
  const text = customText || words[Math.floor(Math.random() * words.length)];
  const el = document.createElement('div');
  const mild = isMildMode();
  el.className = 'edge-word' + (mild ? ' mild-word' : '');
  el.textContent = text;
  const side = Math.floor(Math.random() * 4);
  if (side === 0) { el.style.top = (6 + Math.random() * 14) + '%'; el.style.left = (8 + Math.random() * 72) + '%'; }
  else if (side === 1) { el.style.bottom = (6 + Math.random() * 16) + '%'; el.style.left = (8 + Math.random() * 72) + '%'; }
  else if (side === 2) { el.style.top = (20 + Math.random() * 60) + '%'; el.style.left = (2 + Math.random() * 10) + '%'; }
  else { el.style.top = (20 + Math.random() * 60) + '%'; el.style.right = (2 + Math.random() * 10) + '%'; }
  el.style.fontSize = (mild ? (0.95 + Math.random() * 0.35) : (1.15 + Math.random() * 0.75)) + 'rem';
  layer.appendChild(el);
  setTimeout(() => el.remove(), mild ? 1250 : 1000);
}

function triggerResistanceGlitch(strong = false) {
  const mild = isMildMode();
  const fig = document.getElementById('slide-figure');
  if (mild) {
    spawnEdgePhantomWord();
    if (fig) { fig.classList.remove('shake-subtle'); void fig.offsetWidth; fig.classList.add('shake-subtle'); }
    return;
  }
  spawnEdgePhantomWord();
  if (strong) spawnEdgePhantomWord('やめて');
  document.body.classList.add('glitch-skew');
  setTimeout(() => document.body.classList.remove('glitch-skew'), strong ? 220 : 120);
  if (strong || Math.random() < 0.45) {
    document.body.classList.add('glitch-invert');
    setTimeout(() => document.body.classList.remove('glitch-invert'), strong ? 140 : 80);
  }
  const veil = document.getElementById('red-flash-veil');
  if (veil && strong) {
    veil.classList.add('active');
    setTimeout(() => veil.classList.remove('active'), 240);
  }
  triggerVibrate(strong ? [110, 45, 160] : [55]);
}

function cleanupPaintEffects() {
  setPageShakeLevel(0);
  stopHeartbeatLoop();
  if (idlePushbackTimer) { clearTimeout(idlePushbackTimer); idlePushbackTimer = null; }
  document.body.classList.remove('glitch-invert', 'glitch-skew');
  const veil = document.getElementById('red-flash-veil');
  if (veil) veil.classList.remove('active');
  const scare = document.getElementById('jumpscare-overlay');
  if (scare) scare.classList.remove('active');
}

// ===== 複数ページ・卒園アルバムビューアー =====
function setAlbumPage(idx) {
  if (idx < 0 || idx > 3) return;
  playSound('click');
  state.albumPage = idx;
  saveState();
  renderStory();
}

function stepAlbumPage(delta) {
  setAlbumPage(state.albumPage + delta);
}

function renderAlbumViewer() {
  const idx = state.albumPage || 0;
  const contam = isContaminated();
  const sealed = state.trueEndReached;
  const shizukoName = sealed ? '██ ██' : '久世 静子';

  const pages = [
    {
      tab: '1/4 園庭',
      base: 'album_normal',
      alt: '木造の保育園の園庭で保育士と園児たちが笑顔で写る写真',
      capLeft: '昭和61年 春・あかね台保育園 園庭にて（クリックで拡大）',
      capRight: '1 / 4 ページ',
      note: '若い頃ののぶよ先生と、水色のスモックを着た園児たちが園庭で楽しそうに手を振っている。のどかで温かな普通の思い出写真だ。ここには問題の女の子は写っていない。'
    },
    {
      tab: '2/4 砂場',
      base: 'album_sandbox',
      alt: '砂場で遊ぶ4人の園児のうち1人だけ顔が黒く塗られた写真',
      capLeft: '昭和61年 初夏・園庭の砂場遊び（クリックで拡大）',
      capRight: '2 / 4 ページ',
      note: 'バケツやスコップで仲良く遊ぶ4人の園児。――ところが、右奥にいるおかっぱ頭の女の子1人だけ、顔の部分が太い黒の油性マジックで執拗に塗りつぶされている。最初は普通にみんなと遊んでいたように見えるのに、なぜこの子だけ消されているのだろう。'
    },
    {
      tab: '3/4 集合写真',
      base: 'album_blackout',
      alt: 'あかね台保育園すみれ組の集合写真（前列右端の顔が黒塗り）',
      capLeft: contam ? '警告: 黒塗り領域の透過率に異常を検知' : '昭和61年度 すみれ組 集合写真（クリックで拡大）',
      capRight: '3 / 4 ページ',
      note: '園舎の前で撮られたクラスの集合写真。ここでも前列右端にいる同じ女の子1人だけ、顔が真っ黒に塗りつぶされていた。何度も上から強く擦ったせいで、写真の表面が少し毛羽立っている。',
      extraHtml: (contam ? `
        <div class="corrupt-append">
          [2026/12/26 19:29 異常記録]<br>
          おかしい。さっきまで真っ黒だった前列右端のインクの下から、うっすらと「目」の輪郭が透けて見えている。<br>
          耳の奥に、のぶよの震える声が蘇る。「見たなら、黒く塗りつぶして。あんた自身の手で、早く……」
        </div>
      ` : '') + (sealed ? `
        <div class="sealed-append">
          [2026/12/26 19:41 記録]<br>
          アルバムの黒塗りは再び完全に不透明な黒に戻っている。不気味な気配も消えた。
        </div>
      ` : '')
    },
    {
      tab: '4/4 個人写真',
      base: 'album_portraits',
      alt: '先生と園児11名の個人写真が並んだページ（右下のみ黒塗り）',
      capLeft: '昭和61年度 すみれ組 個人写真一覧（クリックで拡大）',
      capRight: '4 / 4 ページ',
      note: 'アルバム巻末の個人写真と名簿のページ。左上からのぶよ先生と11人の園児の笑顔が並んでいるが、右下の一枠だけが顔ごと真っ黒に塗りつぶされていた。枠の下の名札欄だけは消し残したのか、うっすらと名前が読み取れる。',
      extraHtml: `
        <div class="album-roster">
          <div class="album-roster-title">
            <span>すみれ組 個人写真 対応名簿（左上より順）</span>
            <span>昭和61年度</span>
          </div>
          <div class="album-roster-grid">
            <div class="roster-cell"><span class="r-role">担任</span>高柳 信代</div>
            <div class="roster-cell"><span class="r-role">園児</span>森田 健太</div>
            <div class="roster-cell"><span class="r-role">園児</span>長谷川 麻衣</div>
            <div class="roster-cell"><span class="r-role">園児</span>佐藤 拓也</div>
            <div class="roster-cell"><span class="r-role">園児</span>高橋 由美</div>
            <div class="roster-cell"><span class="r-role">園児</span>渡辺 大輔</div>
            <div class="roster-cell"><span class="r-role">園児</span>伊藤 美穂</div>
            <div class="roster-cell"><span class="r-role">園児</span>小林 翔太</div>
            <div class="roster-cell"><span class="r-role">園児</span>中村 彩香</div>
            <div class="roster-cell"><span class="r-role">園児</span>山本 智也</div>
            <div class="roster-cell"><span class="r-role">園児</span>加藤 里奈</div>
            <div class="roster-cell smudged"><span class="r-role">転入（4月）</span>${shizukoName}</div>
          </div>
        </div>
      `
    }
  ];

  const cur = pages[idx];
  const base = imgBase(cur.base);
  const filterCls = (idx === 2 && contam && !isMildMode()) ? ' eerie-filter' : '';

  return `
    <div class="album-viewer">
      <div class="album-top-bar">
        <div class="album-label">📖 昭和61年度 あかね台保育園 卒園アルバム</div>
        <div class="album-page-tabs">
          ${pages.map((p, i) => `
            <button type="button" class="album-tab-btn ${i === idx ? 'active' : ''}" onclick="setAlbumPage(${i})">${p.tab}</button>
          `).join('')}
        </div>
      </div>
      <div class="album-body">
        <figure class="photo-figure${filterCls}">
          <img class="normal-img" src="${base}.jpg" data-ext-idx="0" onerror="tryNextExt(this, '${base}')" onclick="openLightbox(this.src)" alt="${cur.alt}">
          <figcaption class="photo-caption">
            <span>${cur.capLeft}</span>
            <span>${cur.capRight}</span>
          </figcaption>
        </figure>
        <div class="album-note">${cur.note}</div>
        ${cur.extraHtml || ''}
        <div class="album-nav-row">
          <button type="button" class="album-nav-btn" ${idx === 0 ? 'disabled' : ''} onclick="stepAlbumPage(-1)">◀ 前のページ</button>
          <span class="album-page-indicator">${idx + 1} / ${pages.length}</span>
          <button type="button" class="album-nav-btn" ${idx === pages.length - 1 ? 'disabled' : ''} onclick="stepAlbumPage(1)">次のページ ▶</button>
        </div>
      </div>
    </div>
  `;
}

// ===== 聞き込み・電話スクリプト（会話形式を維持・キーワード太字なし） =====
const INTERVIEW_SCRIPTS = {
  shop: {
    q1: {
      label: '「隣の駐車場、昔は保育園だったんですか？」',
      me: 'すみません、お隣って昔「あかね台保育園」があった場所ですよね？',
      replySpeaker: '文具店の店主（70代）',
      reply: 'ああ、懐かしいねえ。木造の立派な園舎でね、昼間は子どもたちの声が賑やかだったよ。高柳の信代ちゃんもあそこで働いてたねえ。よく画用紙やクレヨンを買いに来てくれたよ。'
    },
    q2: {
      label: '「当時の園内の雰囲気って、どんな感じだったんですか？」',
      me: '昭和61年の秋頃に急に休園して閉園になったと聞いたんですが、当時の保育室や園内の様子で何か覚えていることはありますか？',
      replySpeaker: '文具店の店主（70代）',
      reply: '……そうねえ、その年の秋に町報のカメラマンが園内の記録写真を撮りに行ったとき、「すみれ組だけ机の配置がおかしい」「1人だけ遠くに席が離されていた」なんて首を傾げてたよ。保護者会の連絡ノートにもそのことが書かれていたとかで、近所でも少し心配されてたねえ……。'
    },
    q3: {
      label: '「転園してきた久世静子ちゃんのこと、ご存知ですか？」',
      me: 'すみれ組にいた久世静子ちゃんっていう女の子、もしかして園の中で孤立していたんでしょうか？',
      replySpeaker: '文具店の店主（70代）',
      reply: '…………。ごめんね、その名前はこの辺りでは口にしないことになってるんだ。信代ちゃんもあの年の暮れ、店の前で顔を真っ青にして「押入れの奥の菓子缶に全部封じた」って呟いてたよ。昔の園の話はもうしないでやっておくれ。そろそろ店を閉める時間だから。',
      ends: true
    }
  },
  mai: {
    q1: {
      label: '「昔のあかね台保育園（すみれ組）のこと、覚えていますか？」',
      me: '突然すみません。高柳信代の親戚の者なのですが……昔通われていた、あかね台保育園のことで少しお聞きしたくて。',
      replySpeaker: '長谷川 麻衣（電話口）',
      reply: '……あ、のぶよ先生の？ 先生、お元気なんですか。……でも、あかね台保育園のことは、私、ほとんど覚えてないんです。まだ5歳でしたし……。'
    },
    q2: {
      label: '「昭和61年11月に全国で起きた騒動や、面談のこと」',
      me: '実は、昭和61年の11月に全国で起きた騒動の新聞記事を見つけて……当時、園児だった皆さんにもお医者さんの面談があったんですよね？',
      replySpeaker: '長谷川 麻衣（電話口）',
      reply: '……その話は、本当に覚えてないことにしてるんです。親からも、東京から来たお医者さんからも、二度と話題にするなって言われて。……すみません、私からは何も言えません。'
    },
    q3: {
      label: '「日誌にあった久世静子ちゃんのこと」',
      me: 'のぶよの日誌と園内の記録を読んだんです。静子ちゃんは仲間外れにされていたわけじゃないんですよね……あのとき、園で何が起きていたんですか？',
      replySpeaker: '長谷川 麻衣（電話口）',
      reply: '…………っ。やめてください、その名前を声に出さないで……！ あなた、まさかのぶよ先生にその名前を言ったりしてないですよね！？ 私、小学生になるまで家の鏡を全部布で隠してもらわないと眠れなかったんです……。もし詳しく知りたいなら、同じ組だった森田健太くんが何年か前にネットに何か書いてたって聞いたけど……私は見ませんでした。もう二度と電話しないでください。',
      ends: true
    }
  },
  kenta: {
    q1: {
      label: '「2024年にSNSに書かれていた、おゆうぎ室の写真撮影について」',
      me: '夜分にすみません。以前SNSに書かれていた、1986年11月19日のおゆうぎ室の撮影の件でお聞きしたくて。',
      replySpeaker: '森田 健太（電話口）',
      reply: '……ああ、あの投稿か。書いた翌日に急に気持ち悪くなってアカウントごと消したんだよ。あそこに書いた以上のことは俺もはっきり覚えてない。子どもだったしな。'
    },
    q2: {
      label: '「しずこちゃんの顔って、どんな感じだったんですか？」',
      me: '当時、のぞき込まれたときのしずこちゃんの顔って……具体的にどうおかしかったんですか？',
      replySpeaker: '森田 健太（電話口）',
      reply: '……悪いけど、それは聞くな。思い出しそうになるだけで吐き気がすんだよ。俺は絶対に思い出さないようにしてる。あんたも変に掘り起こさないほうがいい。'
    },
    q3: {
      label: '「あの騒動のあと、国や医師の調査が入ったんですよね？」',
      me: 'あの騒動のあと、園やご家庭にどんな調査が入ったのかだけでも教えていただけませんか。',
      replySpeaker: '森田 健太（電話口）',
      reply: '……それだけなら言うけどな。11月末くらいに、東京の研究班だかの佐伯耕作（さえき こうさく）っていう小児精神科の医者が来て、園児も親も全員、妙な誓約書みたいなのを書かされて完全に口止めされたんだよ。のぶよ先生もそれで辞めたはずだ。……俺が知ってるのはこれだけ。もう切るぞ。',
      ends: true
    }
  }
};

function askShopQuestion(qKey) {
  const s = state.interviews.shop;
  if (s.asked.includes(qKey) || s.ended) return;
  if (qKey === 'q3' && (!s.asked.includes('q1') || !s.asked.includes('q2'))) return;
  playSound('click');
  s.started = true;
  s.asked.push(qKey);
  if (INTERVIEW_SCRIPTS.shop[qKey].ends) {
    s.ended = true;
    playSound('eerie');
  }
  saveState();
  renderStory();
  updateHint();
}

function startPhoneCall(target) {
  const iv = state.interviews[target];
  if (!iv || iv.status !== 'idle') return;
  iv.status = 'ringing';
  playRingback();
  saveState();
  renderStory();
  setTimeout(() => {
    if (state.interviews[target].status === 'ringing') {
      state.interviews[target].status = 'live';
      playSound('click');
      saveState();
      renderStory();
    }
  }, 2150);
}

function askPhoneQuestion(target, qKey) {
  const iv = state.interviews[target];
  if (!iv || iv.status !== 'live' || iv.asked.includes(qKey)) return;
  if (qKey === 'q3' && (!iv.asked.includes('q1') || !iv.asked.includes('q2'))) return;
  playSound('click');
  iv.asked.push(qKey);
  const qData = INTERVIEW_SCRIPTS[target][qKey];
  if (qData.ends) {
    iv.status = 'ended';
    setTimeout(() => playHangupBeep(), 320);
  }
  saveState();
  renderStory();
  updateHint();
}

function renderShopInterview() {
  const s = state.interviews.shop;
  const script = INTERVIEW_SCRIPTS.shop;
  const canAskQ3 = s.asked.includes('q1') && s.asked.includes('q2');
  let logHtml = '';
  s.asked.forEach(k => {
    const q = script[k];
    logHtml += `
      <div class="chat-msg me"><div class="chat-speaker">私</div>${q.me}</div>
      <div class="chat-msg"><div class="chat-speaker">${q.replySpeaker}</div>${q.reply}</div>
    `;
  });
  const keys = ['q1', 'q2', 'q3'];
  const buttonsHtml = s.ended
    ? `<div class="call-ended-note">店主は店の奥へ引っ込んでしまった。これ以上は聞けそうにない。</div>`
    : `<div class="action-q-list">${keys.map(k => {
        const isAsked = s.asked.includes(k);
        const isLocked = (k === 'q3' && !canAskQ3);
        const cls = 'btn-q' + (isAsked ? ' asked' : '') + (isLocked ? ' locked' : '');
        const label = isLocked ? `🔒 ${script[k].label}（先に上の2つを聞いてください）` : script[k].label;
        return `<button type="button" class="${cls}" ${(isAsked || isLocked) ? 'disabled' : ''} onclick="askShopQuestion('${k}')">${label}</button>`;
      }).join('')}</div>`;
  return `
    <div class="action-card">
      <div class="action-card-head">
        <div class="action-card-title">🏪 聞き込み：保育園跡地となりの文具店</div>
        <span class="call-status ${s.ended ? 'ended' : (s.started ? 'live' : '')}">${s.ended ? '会話終了' : (s.started ? '聞き込み中' : '立ち寄り')}</span>
      </div>
      <div class="action-card-body">
        ${logHtml ? `<div class="chat-list">${logHtml}</div>` : '<p class="narration" style="margin-bottom:4px; font-size:0.86rem;">レジの奥に、昔から店をやっているらしき店主のおばあさんが座っている。買い物のついでに声をかけてみよう。</p>'}
        ${buttonsHtml}
      </div>
    </div>
  `;
}

function renderPhoneUI(target, personLabel, subNote) {
  const iv = state.interviews[target];
  const script = INTERVIEW_SCRIPTS[target];
  const canAskQ3 = iv.asked.includes('q1') && iv.asked.includes('q2');
  const statusMap = {
    idle: { text: '未発信', cls: '' },
    ringing: { text: '呼び出し中…', cls: 'live' },
    live: { text: '通話中', cls: 'live' },
    ended: { text: '通話終了', cls: 'ended' }
  };
  const st = statusMap[iv.status] || statusMap.idle;
  let bodyHtml = '';
  if (iv.status === 'idle') {
    bodyHtml = `
      <p class="narration" style="font-size:0.85rem; margin-bottom:10px;">${subNote}</p>
      <button type="button" class="btn-call-start" onclick="startPhoneCall('${target}')">📞 ${personLabel}に電話をかける</button>
    `;
  } else if (iv.status === 'ringing') {
    bodyHtml = `<div class="call-ringing-note">プルルルル…… プルルルル……（呼び出し中）</div>`;
  } else {
    let logHtml = `<div class="chat-msg"><div class="chat-speaker">${personLabel}（電話口）</div>……はい、もしもし。</div>`;
    iv.asked.forEach(k => {
      const q = script[k];
      logHtml += `
        <div class="chat-msg me"><div class="chat-speaker">私</div>${q.me}</div>
        <div class="chat-msg"><div class="chat-speaker">${q.replySpeaker}</div>${q.reply}</div>
      `;
    });
    const keys = ['q1', 'q2', 'q3'];
    const qButtons = iv.status === 'ended'
      ? `<div class="call-ended-note">ツーツーツー……（相手側から通話が切断されました）</div>`
      : `<div class="action-q-list">${keys.map(k => {
          const isAsked = iv.asked.includes(k);
          const isLocked = (k === 'q3' && !canAskQ3);
          const cls = 'btn-q' + (isAsked ? ' asked' : '') + (isLocked ? ' locked' : '');
          const label = isLocked ? `🔒 ${script[k].label}（先に上の2つを聞いてください）` : script[k].label;
          return `<button type="button" class="${cls}" ${(isAsked || isLocked) ? 'disabled' : ''} onclick="askPhoneQuestion('${target}', '${k}')">${label}</button>`;
        }).join('')}</div>`;
    bodyHtml = `<div class="chat-list">${logHtml}</div>${qButtons}`;
  }
  return `
    <div class="action-card">
      <div class="action-card-head">
        <div class="action-card-title">📞 電話取材：${personLabel}</div>
        <span class="call-status ${st.cls}">${st.text}</span>
      </div>
      <div class="action-card-body">${bodyHtml}</div>
    </div>
  `;
}

// ===== 全ページ常時再入力可能ゲート（問題文にネタバレ・検索ヒット語を含めない設計） =====
const PAGE_GATES = {
  'p01': {
    kicker: 'RECORD LOCK // 次の記録へ進む',
    question: '20代前半ののぶよがかつて先生として働いていた施設は？',
    placeholder: 'キーワードを入力…',
    routes: [
      {
        nextPage: 'p02',
        answers: ['保育園', 'ほいくえん', '町の保育園', 'あかね台保育園']
      }
    ]
  },
  'p02': {
    kicker: 'RECORD LOCK // 検索アーカイブの練習',
    question: '昭和61年春の広報紙に載っていた、毎年4月に開かれていた催しの名前は？',
    placeholder: 'キーワードを入力…',
    routes: [
      {
        nextPage: 'p03',
        answers: ['さくら市', '桜市', 'さくらいち', '赤根さくら市', 'さくらまつり', '桜まつり']
      }
    ]
  },
  'p03': {
    kicker: 'RECORD LOCK // 最初の情報整理',
    question: '調査の起点として確認した「場所」を入力してください。',
    placeholder: '場所・キーワードを入力…',
    routes: [
      {
        nextPage: 'a01',
        answers: ['町営駐車場', 'ちょうえいちゅうしゃじょう', '駐車場', 'ちゅうしゃじょう', 'あかね台2丁目', 'あかね台二丁目', '赤根町あかね台2丁目']
      },
      {
        nextPage: 'b00a',
        reqDeadEnd: true,
        triggersTruth: true,
        answers: ['大字深沢', '深沢', 'ふかさわ', 'おおあざふかさわ', '赤根町大字深沢', '大字深沢312', '赤根町大字深沢312', '赤根町大字深沢312番地', '廃村', '水没', 'おゆうぎ室', 'お遊戯室', 'おゆうぎしつ', '中庭', 'なかにわ']
      }
    ]
  },
  'a01': {
    kicker: 'RECORD LOCK // 園内環境の記録を照合',
    question: '昭和61年秋、クラスの中で1人だけ離されていた席は部屋のどこにあった？',
    placeholder: '例：〇〇際 / 〇〇側',
    routes: [
      {
        nextPage: 'a02',
        answers: ['窓際', 'まどぎわ', '窓側', 'まどがわ', '右隅', 'みぎすみ', '右側', 'みぎがわ', '右の窓際']
      }
    ]
  },
  'a02': {
    kicker: 'RECORD LOCK // 10月の記録を照合',
    question: '10月の親たちの記録で、教室の席と並んで気がかりだと記されていた箇所は？',
    placeholder: 'キーワードを入力…',
    routes: [
      {
        nextPage: 'a03',
        answers: ['下駄箱', 'げたばこ', '玄関の下駄箱', 'げんかんのげたばこ', '玄関下駄箱', '靴箱', 'くつばこ', '玄関の靴箱', 'げんかんのくつばこ', '上履き', 'うわばき']
      }
    ]
  },
  'a03': {
    kicker: 'RECORD LOCK // 当時の私物を探す',
    question: '信代が当時の私物を押入れの奥に封じたと呟いていたものは？',
    placeholder: 'キーワードを入力…',
    routes: [
      {
        nextPage: 'a04',
        answers: ['菓子缶', 'かしかん', 'お菓子の缶', 'おかしの缶', 'おかしかん', 'ブリキ缶', 'おせんべいの缶', 'せんべい缶', '缶']
      }
    ]
  },
  // 真相ルート：園内異常（b00a〜b00b） → 外部・全国調査（b01〜b05）
  'b00a': {
    kicker: 'RECORD LOCK // 園内の異常記録を照合',
    question: '破り取られていた日誌の空白日に起きた出来事で、彼女が周囲の園児たちへ問いかけた言葉（「これから、〇〇〇〇は？」の空欄）は？',
    placeholder: '空欄の言葉を入力…',
    routes: [
      {
        nextPage: 'b00b',
        answers: ['木になる人', 'きになるひと', '木になる', 'きになる', '木', 'き']
      }
    ]
  },
  'b00b': {
    kicker: 'RECORD LOCK // 別の職員控えを照合',
    question: '別の担任が残していた10月下旬の控えの中で、後日「それに近い状態」と説明された現象の名称は？',
    placeholder: 'キーワードを入力…',
    routes: [
      {
        nextPage: 'b01',
        answers: ['幻肢痛', 'げんしつう', '尻尾', 'しっぽ']
      }
    ]
  },
  'b01': {
    kicker: 'RECORD LOCK // 11月下旬の記録を照合',
    question: '11月下旬に全国で報じられた、園児たちの異常反応につけられた現象の名称は？',
    placeholder: 'キーワードを入力…',
    routes: [
      {
        nextPage: 'b02',
        answers: ['幼児集団ヒステリー', 'ようじしゅうだんひすてりー', '集団ヒステリー', 'しゅうだんひすてりー', 'ヒステリー', 'ひすてりー']
      }
    ]
  },
  'b02': {
    kicker: 'RECORD LOCK // 拡散媒体を照合',
    question: '当時の同級生による投稿に記されていた、写真が掲載された冊子の名前は？',
    placeholder: 'キーワードを入力…',
    routes: [
      {
        nextPage: 'b03',
        answers: ['すくすく', '広報誌すくすく', 'すくすく第114号', 'すくすく114号']
      }
    ]
  },
  'b03': {
    kicker: 'RECORD LOCK // 封じ込め手順を照合',
    question: '東京の研究班がまとめた記録で、【手順2】として同意・実行が記された書類の名称は？',
    placeholder: 'キーワードを入力…',
    routes: [
      {
        nextPage: 'b04',
        answers: ['忘却誓約書', 'ぼうきゃくせいやくしょ', '誓約書', 'せいやくしょ']
      }
    ]
  },
  'b04': {
    kicker: 'RECORD LOCK // 未回収媒体の記録を照合',
    question: '誤公開キャッシュに添付された障害報告の中で、紛失していた媒体の枠に記されていた日付は？',
    placeholder: '例：〇月〇日',
    routes: [
      {
        nextPage: 'b05',
        answers: ['11月20日', '十一月二十日', 'じゅういちがつはつか', '11/20', '1120']
      }
    ]
  },
  'b05': {
    kicker: 'RECORD LOCK // 最後の音声記録を照合する',
    question: '書き起こした音声記録の終盤で、彼女が告げた言葉――「つぎは せんせいの 〇〇〇 に いくね」の空欄は？',
    placeholder: '空欄の言葉を入力…',
    routes: [
      {
        nextPage: 'b06',
        triggersBadEnd: true,
        answers: ['おうち', 'お家', '家', 'いえ', 'せんせいのおうち', '先生のおうち', '先生の家']
      }
    ]
  }
};

// ===== 物語ページ定義（全16ページ・一人称調査スタイル・キーワード太字なし） =====
const PAGES = {
  'p01': {
    id: 'p01',
    tabLabel: '12/20 13:20',
    date: '2026年12月20日（日）13:20',
    title: '年末の大掃除、のぶよの家',
    route: 'common',
    nextBtnLabel: ['台所でお茶をもらう ▼'],
    steps: [
      () => {
        const base = imgBase('living_room');
        return `
          <p class="narration">
            12月も下旬に入った日曜の昼下がり。私は親戚ののぶよ（高柳 信代・64歳）の家の大掃除を手伝いに来ていた。毎年暮れになると少しだけ顔を出すのが、ここ数年の恒例になっている。
          </p>
          <figure class="photo-figure">
            <img class="normal-img" src="${base}.jpg" data-ext-idx="0" onerror="tryNextExt(this, '${base}')" onclick="openLightbox(this.src)" alt="冬の陽が差し込むのぶよ宅の居間とコタツ">
            <figcaption class="photo-caption">
              <span>2026/12/20 13:22 高柳信代（のぶよ）宅・居間（クリックで拡大）</span>
              <span>縁側から冬の陽射しが差し込んでいる</span>
            </figcaption>
          </figure>
          <p class="narration">
            冬の澄んだ陽射しが縁側から差し込み、畳の上がぽかぽかと暖かい。コタツの上には籠いっぱいの早生みかんと、少し熱めのほうじ茶。テレビからは昼の旅番組がのんびり流れている。私が子どもの頃に遊びに来たときと、部屋の匂いまでほとんど変わっていない。
          </p>
          <div class="chat-list">
            <div class="chat-msg">
              <div class="chat-speaker">のぶよ</div>
              いやあ、わざわざ手伝いに来てもらえて本当に助かるわ。毎年「今年こそ天袋と戸棚を片付けよう」って思うんだけど、一人だと高いところの出し入れが年々億劫になっちゃってねえ。お礼に夕飯はいつもの煮物を作っておくからね。
            </div>
          </div>
        `;
      },
      () => `
        <p class="narration">
          ひと通り縁側の窓拭きを終えてコタツで一息ついていると、のぶよが台所から黒豆の入ったお茶菓子を持ってきた。湯呑みを傾けながら、ふと以前母から聞いた話を思い出し、のぶよに尋ねてみた。ずっと今の事務の仕事だったのか、若い頃は別の仕事をしていたはずでは、と。
        </p>
        <div class="chat-list">
          <div class="chat-msg">
            <div class="chat-speaker">のぶよ</div>
            あら、よく覚えてるわねえ。20代の前半だけ、町の保育園で先生をやってたのよ。子どもと走り回って楽しかったわあ。……まあ、すぐ辞めちゃって、それっきりなんだけどね。
          </div>
        </div>
        <p class="narration">
          のぶよは懐かしそうに目を細めたあと、「さあ、お茶を飲んだら少しずつ始めようか」と台所の片付けへ戻っていった。私は脚立を居間の隅へ運び、天袋と戸棚の上の段を順番に降ろしていくことにした。
        </p>
      `
    ]
  },

  'p02': {
    id: 'p02',
    tabLabel: '12/20 13:50',
    date: '2026年12月20日（日）13:50',
    title: '天袋の段ボール箱と、古い町報',
    route: 'common',
    nextBtnLabel: ['箱の中身をもう少し整理する ▼'],
    steps: [
      () => {
        const base = imgBase('closet_box');
        return `
          <p class="narration">
            脚立に乗って天袋の奥へ手を伸ばすと、埃をかぶった古い段ボール箱がずっしりと手に当たった。畳の上へ降ろして蓋を開くと、昭和の終わり頃の懐かしい品々がぎっしり詰まっていた。
          </p>
          <figure class="photo-figure">
            <img class="normal-img" src="${base}.jpg" data-ext-idx="0" onerror="tryNextExt(this, '${base}')" onclick="openLightbox(this.src)" alt="畳の上に置かれた古い年賀状や町報が入った段ボール箱">
            <figcaption class="photo-caption">
              <span>2026/12/20 13:52 天袋から降ろした段ボール箱（クリックで拡大）</span>
              <span>古い年賀状の束、商店街のタオル、折りたたまれたエプロンなど</span>
            </figcaption>
          </figure>
          <p class="narration">
            紐で丁寧に縛られた年賀状の束、色褪せた商店街の景品タオル、小さな缶バッジがついたまま折りたたまれた水色のエプロン。おそらく、さっき話していた保育園勤務時代に使っていたものだろう。
          </p>
          <p class="narration">
            エプロンの横に挟まれていた四つ折りの紙を広げると、「あかね町だより」と題字が見えた。昭和61年4月に発行された赤根商店街の広報紙らしい。
          </p>
        `;
      },
      () => `
        <p class="narration">
          手元の広報紙は端が破れて湿気で文字がかすれていたが、この町の古い町報や施設記録は、地域の公開アーカイブにデジタル保存されているはずだ。
        </p>
        <p class="narration">
          休憩がてら、スマートフォンから公開アーカイブを開いてみた。右（資料検索）の検索窓で「赤根商店街」や「あかね町だより」を調べれば、昭和61年春の誌面がそのまま読めるかもしれない。当時の町の空気を少し覗きつつ、箱の底のほうも整理を進めていくことにした。
        </p>
      `
    ]
  },

  'p03': {
    id: 'p03',
    tabLabel: '12/20 14:35',
    date: '2026年12月20日（日）14:35',
    title: '箱の底の卒園アルバム',
    route: 'common',
    nextBtnLabel: ['お茶を運んできたのぶよに聞いてみる ▼'],
    steps: [
      () => `
        <p class="narration">
          古い町報や年賀状の束を畳の上へ並べていくと、段ボール箱の一番底に、重たい布張りのファイルが押し込まれているのに気づいた。表紙の埃を払うと、「昭和61年度 あかね台保育園 卒園アルバム」と印字されている。ちょうど40年前の記録だ。
        </p>
        <p class="narration">
          若い頃ののぶよが写っているのかもしれないと思い、私は静かに表紙を開いた。
        </p>
        ${renderAlbumViewer()}
        <p class="narration">
          1ページ目の園庭の写真は、どこにでもある穏やかな思い出の1枚だった。――ところが、2ページ目以降をめくった指が止まった。砂場遊びの写真でも、クラスの集合写真でも、巻末の個人写真でも、同じおかっぱ頭の女の子1人だけが太い黒の油性マジックで執拗に塗りつぶされていたのだ。
        </p>
        <p class="narration">
          インクをこぼしたような汚れ方ではない。何度も上から強く擦ったせいで写真の表面が毛羽立っており、明らかに何らかの意図で顔を隠した痕跡だった。4ページ目の名簿欄だけは消し残したのか、右下の枠に「${state.trueEndReached ? '██ ██' : '久世 静子'}」という名前がうっすらと残っている。
        </p>
      `,
      () => `
        <p class="narration">
          ちょうどそのとき、新しいお茶を淹れて戻ってきたのぶよに、私はアルバムを差し出して何気なく聞いてみた。「この一番右の久世静子ちゃんって子、覚えている？」と。
        </p>
        <div class="chat-list">
          <div class="chat-msg">
            <div class="chat-speaker">のぶよ</div>
            あら、昔のアルバムね。どれどれ……さあ、そんな子、いたかしらね。もう40年も前だもの、すっかり忘れちゃったわよ。
          </div>
        </div>
        <p class="narration">
          最初はあっさりと笑って答えたのぶよ。――ところが、アルバムの黒塗りに目を落とした数秒後、居間の空気がすっと冷えた。のぶよの顔から血の気が引き、湯呑みを乗せたお盆がカタカタと小さく鳴り始めたのだ。具体的な出来事を思い出した様子はない。まるで頭より先に身体が、本能的にそれを拒絶しているような異様な反応だった。
        </p>
        <div class="chat-list">
          <div class="chat-msg">
            <div class="chat-speaker">のぶよ</div>
            ……ごめんね、急にちょっと眩暈がして。奥で少し横になってくるわね。そのアルバム、もうしまってちょうだい。
          </div>
        </div>
        <p class="narration">
          普段は肝の据わったのぶよが、あんな顔をするのを見たのは初めてだった。1人だけ顔を黒く塗りつぶすほど、当時の園で何があったのか。私はアルバムをそっと閉じ、まずは「あかね台保育園」がどんな場所だったのか、資料検索で当時の環境から調べてみることにした。
        </p>
      `
    ]
  },

  // ===== 仮説ルート（16:10〜18:45・4ページ構成） =====
  'a01': {
    id: 'a01',
    tabLabel: '12/20 16:10',
    date: '2026年12月20日（日）16:10',
    title: '跡地の駐車場と、角の文具店',
    route: 'routeA',
    steps: [
      () => {
        const base = imgBase('stationery_shop');
        return `
          <p class="narration">
            施設の沿革記録によると、あかね台保育園は昭和62年（1987年）3月に閉園し、跡地は町営駐車場になっていた。しかも閉園より前の1986年12月末に、のぶよは年度途中で依願退職し、久世静子も11月20日を最後に登園記録が途絶えている。
          </p>
          <p class="narration">
            のぶよが奥の部屋で休んでいるあいだ、夕飯の食材を買い足すついでに少し外へ出てみることにした。あかね台2丁目は歩いて10分ほどの距離だ。かつて保育園があった町営駐車場の前を通りかかると、すぐ隣に古くから営業していそうな小さな文具店が建っていた。
          </p>
          <figure class="photo-figure">
            <img class="normal-img" src="${base}.jpg" data-ext-idx="0" onerror="tryNextExt(this, '${base}')" onclick="openLightbox(this.src)" alt="旧あかね台保育園跡地の駐車場と隣の古い文具店">
            <figcaption class="photo-caption">
              <span>2026/12/20 16:12 赤根町あかね台2丁目（左：旧園舎跡地／右：文具店）</span>
              <span>夕暮れの薄明かりが店内に灯っている</span>
            </figcaption>
          </figure>
          <p class="narration">
            ちょうど整理用のゴミ袋やノートも必要だった。私はガラス戸を引いて中へ入り、当時の園の雰囲気を知っていないか、店主のおばあさんに声をかけてみることにした。
          </p>
          ${renderShopInterview()}
        `;
      }
    ]
  },

  'a02': {
    id: 'a02',
    tabLabel: '12/20 16:50',
    date: '2026年12月20日（日）16:50',
    title: '離された机と、保護者会の連絡ノート',
    route: 'routeA',
    steps: [
      () => {
        const base = imgBase('isolated_desk');
        return `
          <p class="narration">
            文具店の店主が口にした「保育室の記録写真」をアーカイブから探し出し、画面に開いた瞬間、私は胸が詰まるような思いがした。
          </p>
          <figure class="photo-figure">
            <img class="normal-img" src="${base}.jpg" data-ext-idx="0" onerror="tryNextExt(this, '${base}')" onclick="openLightbox(this.src)" alt="他の机から離れた窓際に1つだけ置かれた小さな机">
            <figcaption class="photo-caption">
              <span>昭和61年10月 すみれ組保育室（クリックで拡大）</span>
              <span>※左側に集められた机から大きく離され、窓際に1脚だけ置かれている</span>
            </figcaption>
          </figure>
          <p class="narration">
            他の園児たちの机が左側に寄り添うように並べられているのに対し、たった1脚だけ、遠く離れた窓際の隅にぽつんと切り離されている。机の上には画用紙と黒いクレヨンが1本だけ置かれていた。
          </p>
          <p class="narration">
            アルバムの2ページ目、初夏の砂場ではみんなと普通に遊んでいたはずなのに――秋になる頃には、教室でこんなふうに1人だけ離されていたことになる。店主は、当時の「保護者会の連絡ノート」にも園の様子が書かれていたと言っていた。町のアーカイブにその記録が残っていないか、もう少し辿ってみることにした。
          </p>
        `;
      }
    ]
  },

  'a03': {
    id: 'a03',
    tabLabel: '12/20 17:30',
    date: '2026年12月20日（日）17:30',
    title: '下駄箱の記録と、浮かび上がる孤立の構図',
    route: 'routeA',
    steps: [
      () => {
        const base = imgBase('muddy_shoes');
        return `
          <p class="narration">
            保護者会連絡ノート（DOC-01C）には、転園してきた静子が秋頃から周囲と馴染めず孤立しているように見える様子と、玄関の下駄箱で起きている異変への懸念が記されていた。
          </p>
          <p class="narration">
            同じ町報カメラマンが残していた玄関の下駄箱の記録写真を開いたとき、思わず息をのんだ。
          </p>
          <figure class="photo-figure">
            <img class="normal-img" src="${base}.jpg" data-ext-idx="0" onerror="tryNextExt(this, '${base}')" onclick="openLightbox(this.src)" alt="名札が黒く塗られ泥で汚れた上履きが置かれた下駄箱">
            <figcaption class="photo-caption">
              <span>昭和61年10月撮影 あかね台保育園 玄関下駄箱（クリックで拡大）</span>
              <span>※右下の一枠のみ名札が黒く塗りつぶされ、上履きが泥と水で汚れている</span>
            </figcaption>
          </figure>
          <p class="narration">
            整然と並ぶ白い上履きの中で、一番端の枠だけ名札が黒く塗りつぶされ、中に入った小さな上履きは泥と水でひどく汚れていた。
          </p>
          <p class="narration">
            4月に転園してきた女の子1人だけが机を離され、下駄箱の名札も消され、11月20日を最後に登園しなくなる。その翌月に担任だったのぶよが退職し、翌春には保育園そのものが閉園――。閉鎖的な小さな園で起きていた孤立を止められなかった後ろめたさから、のぶよはアルバムの顔を塗りつぶし、今も名前を聞くだけで動揺するのではないか。
          </p>
          <p class="narration">
            文具店の店主が最後に呟いた言葉が頭をよぎる。のぶよが押入れの奥に封じたという当時の私物――家に戻ったら、奥の和室を確かめてみることにした。
          </p>
        `;
      }
    ]
  },

  'a04': {
    id: 'a04',
    tabLabel: '12/20 18:45',
    date: '2026年12月20日（日）18:45',
    title: '押入れの菓子缶 — 崩れ落ちる前提',
    route: 'routeA',
    nextBtnLabel: ['菓子缶の中身を開いてみる ▼'],
    steps: [
      () => `
        <p class="narration">
          家に戻ると、のぶよは落ち着いた様子で台所に立ち、煮物の支度を始めていた。さっきのアルバムのことは何事もなかったかのように「寒い中買い物までありがとうね」と穏やかに笑っている。
        </p>
        <p class="narration">
          私は掃除の続きをするふりをして奥の和室へ入り、押入れの下段を探った。古い座布団のさらに奥、壁際に押し込まれるようにして、ガムテープで厳重に封をされたおせんべいの菓子缶が隠されていた。蓋の裏にはのぶよの旧姓の印が押してある。
        </p>
        <p class="narration">
          もし本当に静子ちゃんを孤立させてしまった後ろめたさがあるのなら、ここには謝罪や後悔の記録が残っているはずだ――そう思いながら、私は錆びついた蓋を静かにこじ開けた。
        </p>
      `,
      () => {
        const base = imgBase('diary_crayon');
        return `
          <figure class="photo-figure">
            <img class="normal-img" src="${base}.jpg" data-ext-idx="0" onerror="tryNextExt(this, '${base}')" onclick="openLightbox(this.src)" alt="押入れから見つかった保育日誌とクレヨン画">
            <figcaption class="photo-caption">
              <span>押入れの菓子缶の底から見つかった大学ノートと画用紙（クリックで拡大）</span>
              <span>※画用紙の裏に「すみれぐみ もりたけんた」「しずこちゃん」</span>
            </figcaption>
          </figure>
          <p class="narration">
            中に入っていた大学ノートを開いた瞬間、私が思い描いていた「可哀想な孤立」という前提が、音を立てて崩れ落ちた。
          </p>
          <div class="diary-sheet">
            <div class="diary-entry">
              <div class="diary-date">昭和61年 5月12日</div>
              4月に転園してきた久世静子ちゃん。とてもおとなしいが、お絵かきの時間に他の子の顔を10センチほどの距離まで近づけてじっと覗き込む癖がある。森田くんが怯えて泣き出してしまった。
            </div>
            <div class="diary-entry">
              <div class="diary-date">昭和61年 9月3日</div>
              静子ちゃんと目が合い続けると、理由のわからない吐き気がする。まぶたの位置と口角の上がり方が、人間の筋肉の動きじゃないように見える。子どもたち全員が近づくのを怖がって部屋に入れなくなるため、やむを得ず静子ちゃんの机だけを窓際へ離した。
            </div>
            <div class="diary-entry">
              <div class="diary-date">昭和61年 10月14日</div>
              静子ちゃんの上履きが毎日泥と水でびしょ濡れになっている。誰かの悪戯かと思ったが違った。入園願書に書かれた住所「赤根町大字深沢312」は、昭和44年のダム建設で水没した廃村のはずだ。なのに彼女は毎日、その山奥の方向からひとりで歩いて通っている。下駄箱の名札も、子どもたちが「見たくない」と怯えて黒く塗りつぶしてしまった。
            </div>
            <div class="diary-entry">
              <div class="diary-date">（10月中旬〜下旬のページ：数枚が乱暴に破り取られている）</div>
              綴じ目の切れ端に、「10月18日 中庭」「鬼ごっこ」「彰子先生」「別室」といった文字のかけらだけがかすかに残っている。
            </div>
            <div class="diary-entry">
              <div class="diary-date">昭和61年 10月28日</div>
              お昼寝のあと、長谷川麻衣ちゃんがトイレの鏡の前で震えて動けなくなり、「静子ちゃんが鏡の奥からずっと覗いている」と泣き叫んだ。他の子たちも、クレヨンで静子ちゃんの顔を描くとき、みんな顔を真っ黒に塗りつぶすようになった。
            </div>
            <div class="diary-entry">
              <div class="diary-date">昭和61年 11月19日（筆跡が極端に乱れている）</div>
              今日、おゆうぎ室で全国保育連盟の広報写真撮影があった。カメラマンがフラッシュを焚いた瞬間、みんな一斉に耳と目を塞いで床に突っ伏した。静子ちゃんだけが真ん中に立って、カメラをまっすぐ見て笑っていた。あの顔を見てしまった。目が頭の裏側に焼き付いて離れない。
            </div>
            <div class="diary-entry">
              <div class="diary-date">最後のページ（赤ペンで何度も重ね書き）</div>
              <span class="scrawl">
                わすれろ わすれろ わすれろ あの子の顔を思い出したら終わりだ<br>
                写真を全部ぬりつぶせ おゆうぎ室のことは誰にも言うな<br>
                11月20日にあったことは テープに録って押入れの底に封じた 二度と再生するな
              </span>
            </div>
          </div>

          <div class="deadend-box">
            <div class="deadend-kicker">DEAD END // 仮説崩壊</div>
            <h3>久世静子は「孤立させられた被害者」ではなかった</h3>
            <p>
              机が離されていたのも、下駄箱の名札が塗りつぶされていたのも、アルバムの顔が真っ黒だったのも――すべては周囲が彼女を恐れ、距離を置かざるを得なかった結果だった。
            </p>
            <p>
              「保育園の跡地」という場所から辿った仮説は、ここで完全に崩れた。……最初から見直すとしたら、調査の起点にするべき「場所」そのものが間違っていたのかもしれない。
            </p>
          </div>
        `;
      }
    ]
  },

  // ===== 真相ルート：園内の異常（b00a〜b00b） → 外部・全国調査（b01〜b07） =====
  'b00a': {
    id: 'b00a',
    tabLabel: '12/21 09:30',
    date: '2026年12月21日（月）09:30',
    title: '破られた日誌の空白と、10月18日の中庭',
    route: 'routeB',
    steps: [
      () => `
        <p class="narration">
          昨夜読んだのぶよの日誌の内容が頭から離れず、ほとんど眠れないまま朝を迎えた。
        </p>
        <p class="narration">
          久世静子は孤立していたわけではない。水没したはずの廃村「大字深沢」の方向から毎日ひとりで通い、近づいた園児や大人たちに言いようのない恐怖を与えていた存在だった。
        </p>
        <p class="narration">
          それにしても引っかかるのが、10月14日と10月28日のあいだ――数ページにわたって乱暴に破り取られていた箇所だ。綴じ目の切れ端には、「10月18日」「中庭」「鬼ごっこ」という断片が残っていた。
        </p>
        <p class="narration">
          まずは、あかね台保育園の中で何が起きていたのかを正確に掴む必要がある。町の旧施設アーカイブや職員記録の控えの中に、10月18日の中庭で起きた出来事が残っていないか、資料検索で調べてみることにした。
        </p>
      `
    ]
  },

  'b00b': {
    id: 'b00b',
    tabLabel: '12/21 14:15',
    date: '2026年12月21日（月）14:15',
    title: '中庭の木と、彰子先生の職員控え',
    route: 'routeB',
    steps: [
      () => {
        const base = imgBase('courtyard_tree');
        return `
          <p class="narration">
            10月18日の園庭での記録（DOC-01D）と、園児たちが室内へ引き上げたあとに職員が撮影した無人の現場写真を見て、私はしばらく画面から目を離せなかった。
          </p>
          <figure class="photo-figure ${!isMildMode() ? 'eerie-filter' : ''}">
            <img class="normal-img" src="${base}.jpg" data-ext-idx="0" onerror="tryNextExt(this, '${base}')" onclick="openLightbox(this.src)" alt="無人の保育園の中庭の木の枝に、水色スモックの袖がついた左腕が掛かっている現場写真">
            <figcaption class="photo-caption">
              <span>昭和61年10月18日 午後・あかね台保育園 中庭（クリックで拡大）</span>
              <span>※園児を保育室へ戻したあと、職員が記録用に撮影</span>
            </figcaption>
          </figure>
          <p class="narration">
            曇天の無人の園庭で、大きな木の低い枝に掛かっている小さな水色スモックの袖と左腕。そこには血の気も痛みもなく、まるで木彫りの人形の部品のように滑らかに外れていたという。そして何より恐ろしいのは、それを見た園児たちが怖がるどころか、「つぎは私を木にして」と無邪気に列を作って笑っていたことだ。
          </p>
          <p class="narration">
            久世静子は、単に見た目が不気味な子どもなどではない。周囲の子どもたちの認識や、当たり前の身体感覚そのものを書き換えてしまう異質な存在だったのだ。
          </p>
          <p class="narration">
            のぶよの日誌の切れ端には、もうひとつ「彰子先生」「別室」という言葉が残っていた。別のクラスの担任だった彰子先生が、10月の終わり頃に何か別の異常を記録していたはずだ。その控えもアーカイブから探し出してみることにした。
          </p>
        `;
      }
    ]
  },

  'b01': {
    id: 'b01',
    tabLabel: '12/21 20:30',
    date: '2026年12月21日（月）20:30',
    title: '鏡に貼られたタオルと、同級生への電話',
    route: 'routeB',
    steps: [
      () => {
        const base = imgBase('towel_mirror');
        return `
          <p class="narration">
            彰子先生の職員控え（DOC-01E）を読み終えたとき、背筋に冷たいものが走った。恐竜ごっこで静子が尻尾役を務めた数日後、胴体役だったこう君が存在しないはずの「尻尾」に強烈な幻肢痛を訴えたのだ。あかね台保育園の中では、すでに10月の段階で異常が深刻化していた。
          </p>
          <p class="narration">
            その日の夜、昨日の掃除で居間へ置き忘れた手袋を取りに、私はもう一度のぶよの家へ立ち寄った。のぶよ本人は普段どおり元気そうに見えた。――けれど、帰る前に洗面所を借りて扉を開けた瞬間、私は思わず立ちすくんだ。
          </p>
          <figure class="photo-figure">
            <img class="normal-img" src="${base}.jpg" data-ext-idx="0" onerror="tryNextExt(this, '${base}')" onclick="openLightbox(this.src)" alt="鏡にバスタオルがガムテープで貼られたのぶよ宅の洗面所">
            <figcaption class="photo-caption">
              <span>2026/12/21 19:52 高柳信代（のぶよ）宅・洗面所にて撮影（クリックで拡大）</span>
              <span>※鏡の全面がバスタオルとガムテープで覆われている</span>
            </figcaption>
          </figure>
          <p class="narration">
            「どうしたの、あれ」と控えめに尋ねても、のぶよは「なんとなく夜になると鏡が眩しくてねぇ」と笑うだけだった。40年前の記憶は消えているはずなのに、身体だけが無意識のうちに鏡を隠しているのだろうか。
          </p>
          <p class="narration">
            そして、この異常はあかね台保育園の中だけでは終わらなかったはずだ。11月19日のおゆうぎ室撮影のあと、世間で何が起きたのか――私は自宅へ戻り、1986年11月の記録を調べるとともに、アルバム裏の連絡網に残っていた元園児・長谷川麻衣さんへ電話をかけてみることにした。
          </p>
          ${renderPhoneUI('mai', '長谷川 麻衣', '1986年当時、すみれ組に在籍していた元園児。のぶよの日誌には「トイレの鏡の前で震えて動けなくなった」とある。')}
        `;
      }
    ]
  },

  'b02': {
    id: 'b02',
    tabLabel: '12/22 22:10',
    date: '2026年12月22日（火）22:10',
    title: '森田健太との通話',
    route: 'routeB',
    steps: [
      () => `
        <p class="narration">
          昭和61年11月25日の新聞記事。全国14都府県で200人以上の園児が鏡を見て激しく怯えた騒動の、最初の大規模発症現場があかね台保育園だった。園内で起きていた異常が、11月19日の撮影を境に全国へ飛び火したのだ。
        </p>
        <p class="narration">
          長谷川麻衣さんが通話の最後に漏らした同級生・森田健太さんの名前。連絡網の控えから当時の実家へ問い合わせたところ、現在は独立しているという本人の連絡先をなんとか教えてもらうことができた。夜の10時過ぎ、少し緊張しながら番号を押す。
        </p>
        ${renderPhoneUI('kenta', '森田 健太', '1986年当時、すみれ組の園児。2024年にSNSへ当時の記憶を投稿したが、翌日にアカウントごと削除している。')}
      `
    ]
  },

  'b03': {
    id: 'b03',
    tabLabel: '12/24 23:15',
    date: '2026年12月24日（木）23:15',
    title: '非公開報告書の衝撃と、深まる違和感',
    route: 'routeB',
    steps: [
      () => `
        <p class="narration">
          森田さんの話に出てきた小児精神科医・佐伯耕作の非公開報告書を読み終えたとき、部屋の暖房がついているはずなのに、指先が氷のように冷たくなっていた。
        </p>
        <p class="narration">
          これは単なる噂や錯覚ではない。あるいは、それよりずっとたちの悪い「顔を鮮明に記憶した人間の認知を侵食する異常」だった。のぶよは40年前、自分を守るためにアルバムの顔を黒く塗りつぶし、記憶ごと封印したのだ。
        </p>
        <p class="narration">
          昼間、念のため様子を見にのぶよの家の前を通ったとき、居間のカーテンが昼間からぴったりと閉め切られているのが気になっていた。これ以上首を突っ込むべきではないのかもしれない――そう思いながらも、報告書の最後の行が頭から離れない。
        </p>
        <p class="narration">
          「研修スライド原板『86-11』が1枚だけ、県教育センターの地下倉庫から紛失したまま未回収」。もし40年経った今、誰かがそれをデジタル化したりしていたら――。私は震える指で再び画面に向き直った。
        </p>
      `
    ]
  },

  'b04': {
    id: 'b04',
    tabLabel: '12/26 18:40',
    date: '2026年12月26日（土）18:40',
    title: '見てしまった素顔',
    route: 'routeB',
    steps: [
      () => `
        <p class="narration">
          県教育センターの誤公開キャッシュを開いてしまった瞬間、耳の奥で不快な音が鳴り、胃のあたりがぎゅっと重くなった。
        </p>
        <p class="narration">
          おゆうぎ室で顔を伏せて怯える子どもたち。その真ん中で、一人だけカメラをまっすぐ見て微笑むおかっぱ頭の少女。――アルバムでは真っ黒に塗りつぶされていた久世静子の素顔を、とうとう見てしまったのだ。
        </p>
        <p class="narration">
          急いで画面を閉じようとしても、瞼の裏にあの目の輪郭が焼き付いて離れない。暖房の低い稼働音だけが響く部屋が妙に静まり返り、さっきから耳の奥で細い音が鳴り続けている。
        </p>
        <p class="narration">
          それなのに、プラスチック枠に赤いマジックで書かれていた日付を見た瞬間、私は押入れの日誌の最後の行を思い出してしまった。
        </p>
      `
    ]
  },

  'b05': {
    id: 'b05',
    tabLabel: '12/26 19:05',
    date: '2026年12月26日（土）19:05',
    title: '押入れの底のマイクロカセット',
    route: 'routeB',
    steps: [
      () => `
        <p class="narration">
          胸騒ぎが抑えきれず、私はコートを羽織ってのぶよの家へ向かった。玄関のチャイムを鳴らしても返事がない。鍵が開いていたため声をかけながら上がると、薄暗い居間の隅で、のぶよが下を向いたまま小さく何かを呟いていた。
        </p>
        <p class="narration">
          「黒いのが薄くなってる」「思い出させないで」――そう繰り返すのぶよの肩をさすり、温かいお茶を置いて少し落ち着いたのを見計らって、私は奥の和室へ向かった。
        </p>
        <p class="narration">
          押入れの床板の隙間を覗き込むと、日誌の最後に記されていた「11月20日のテープ」――ラベルのない黒いマイクロカセットが本当に隠されていた。棚の隅にあった古いラジカセと一緒にそっと借りて自宅へ戻り、震える手で再生して音声を文字起こしし、アーカイブへ登録した。
        </p>
        <p class="narration">
          ちょうど作業を終えたその瞬間、机の上のスマートフォンが激しく鳴り始めた。画面には「のぶよ」の名前が表示されている。
        </p>
      `
    ]
  },

  'b06': {
    id: 'b06',
    tabLabel: '12/26 19:24',
    date: '2026年12月26日（土）19:24',
    title: '私はその記憶に触れてはいけなかった',
    route: 'danger',
    steps: [
      () => {
        const base = imgBase('mirror_night');
        return `
          <p class="narration">
            1986年11月20日の録音テープ――若いのぶよの必死の警告を読み終えた直後、電話に出そびれたスマートフォンの画面へ、のぶよからの切羽詰まったメッセージが立て続けに届いた。
          </p>
          <div class="chat-list">
            <div class="chat-msg urgent">
              <div class="chat-speaker">のぶよ（19:18）</div>
              お願い、今すぐ出てちょうだい……！ 家の鏡という鏡に新聞紙や布を貼って押入れに隠れているの。あんたがあの名前を言ったから、全部思い出しちゃったじゃないの……！ 静子ちゃんが玄関の前で笑っているのよ……！！
            </div>
            <div class="chat-msg urgent">
              <div class="chat-speaker">のぶよ（19:24）</div>
              あんた、86-11の写真、見てしまったのね……！？ 今すぐ消して、家の鏡を見ないで。<br>
              もう、あの子はこっちにはいない。玄関の前から消えたの。――顔をはっきり見た、あんたの家に行ったわ。
            </div>
          </div>
          <p class="narration">
            背筋が凍りつき、私は思わず暗い廊下のほうへスマートフォンのカメラを向けた。
          </p>
          <figure class="photo-figure ${!isMildMode() ? 'eerie-filter' : ''}">
            <img class="normal-img" src="${base}.jpg" data-ext-idx="0" onerror="tryNextExt(this, '${base}')" onclick="openLightbox(this.src)" alt="夜の洗面台の鏡に映る小さな影">
            <figcaption class="photo-caption">
              <span>【自動同期画像】2026年12月26日 19:24 自宅廊下より撮影</span>
              <span>※洗面台の鏡の左下を確認してください</span>
            </figcaption>
          </figure>
          <div class="dread-box">
            <h3>■ ARCHIVE TERMINATED — 私はその記憶に触れてはいけなかった</h3>
            <p>
              40年間、のぶよが必死に黒く塗りつぶし、記憶の底に閉じ込めてきた久世静子の顔。
              過去の記事を掘り起こし、隠されていたスライド原板を開いてしまったことで、封印は完全に解かれた。洗面所のほうから、畳を擦るような小さな足音が近づいてくる。
            </p>
            <p class="subtle-clue">
              ……けれど、震える頭の中で、ひとつの事実だけが引っかかっている。<br>
              40年前、のぶよも、おゆうぎ室にいた子どもたちも、一度はあの顔を真正面から見てしまったはずだ。それでも彼女たちは、40年間を生き延びてきた。<br>
              あのとき、のぶよは写真の顔を自分の手で真っ黒に塗りつぶし、佐伯の報告書にある手順で蓋を閉じた。――そして今、私が見てしまった「あの写真」は、まだこのアーカイブの中に、顔が剥き出しのまま残っている。
            </p>
          </div>
        `;
      }
    ]
  },

  'b07': {
    id: 'b07',
    tabLabel: '12/26 19:44',
    date: '2026年12月26日（土）19:44',
    title: '蓋は、ふたたび閉じられた',
    route: 'true',
    steps: [
      () => {
        const base = imgBase('mirror_clear');
        return `
          <div class="true-end-box">
            <h3>■ TRUE END：再封印完了</h3>
            <p>
              スライド原板の顔を真っ黒に塗りつぶし、忘却誓約書を実行した瞬間、画面が一瞬だけ白く明滅した。
              直前まで耳の奥に響いていた不快な唸り音と、廊下の奥の小さな足音、背筋を凍らせる視線の圧迫感が、嘘のように完全な無音へと消え去った。
            </p>
            <p>
              恐る恐る廊下の電気をつけ、洗面台の鏡を覗き込む。そこにはただ、明かりのついたいつもの洗面所が映っていた。鏡の隅にも、背後の暗がりにも、もう誰もいない。
            </p>
          </div>
          <figure class="photo-figure">
            <img class="normal-img" src="${base}.jpg" data-ext-idx="0" onerror="tryNextExt(this, '${base}')" onclick="openLightbox(this.src)" alt="明かりがついたいつもの洗面所と誰も映っていない鏡">
            <figcaption class="photo-caption">
              <span>2026/12/26 19:43 自宅廊下・洗面所（クリックで拡大）</span>
              <span>鏡の中にはもう何も映っていない</span>
            </figcaption>
          </figure>
          <p class="narration">
            しばらくして、スマートフォンが静かに鳴った。のぶよからのメッセージだった。
          </p>
          <div class="chat-list">
            <div class="chat-msg calm">
              <div class="chat-speaker">のぶよ（19:44）</div>
              ごめんなさいね、さっきなんだか急に変な夢を見てうなされていたみたい。変な連絡をしてしまっていたら、どうか忘れてちょうだいね。洗面所の鏡もなんてことなかったのに、おかしなこともあるものね。
            </div>
            <div class="chat-msg">
              <div class="chat-speaker">のぶよ（19:47）</div>
              そういえば、こないだ大掃除を手伝ってくれたとき、戸棚の奥から何か古いものを調べていたんでしたっけ？ 私もすっかり忘れちゃったわ。また今度、お茶でも飲みに来てね。
            </div>
          </div>
          <div class="fade-memory">
            <div style="font-family:var(--mono); font-size:0.74rem; color:var(--highlight); margin-bottom:8px;">
              ■ 調査者・最後のメモ（2026年12月26日 19:52）
            </div>
            のぶよからのメッセージを読んで、自分の机に広げたメモを見返した。<br>
            たしかに私は、のぶよの家の天袋から古い<span class="blank-word">保育園</span>のアルバムを見つけ、そこである女の子の顔が黒く塗りつぶされているのを不審に思って調べていたはずだ。<br><br>
            ……あれ。<br>
            その女の子の名前は、なんだったっけ。<br>
            さっきまで何度も検索して、写真まで見たはずなのに――名前も、声も、どんな<span class="blank-word">顔</span>をしていたのかも、霧がかかったようにどうしても思い出せない。<br><br>
            ただ、心の奥底で、なにか強い本能だけが静かにこう告げている。<br>
            「それでいい。二度と思い出すな」と。
          </div>
          <div class="memo-card" style="margin-top:16px; border-left-color:#366953;">
            <h3>調査完了・アーカイブ収集状況</h3>
            <p>
              到達結末：TRUE END（再封印完了）<br>
              補足資料の収集：<span id="true-sub-count"></span> / 6 件
            </p>
            <p style="font-size:0.82rem; color:var(--text-dim);">
              ※このまま「資料検索」で未回収の補足資料を探したり、卒園アルバム（12/20 14:35）の変化を確認したりできます。最初から遊び直す場合は「履歴リセット」を押してください。
            </p>
          </div>
        `;
      }
    ]
  }
};

// ===== 公開資料・Web検索アーカイブ（主要11件＋補足6件・キーワード太字なし） =====
const DOCUMENTS = {
  'doc00': {
    code: 'DOC-00',
    type: 'main',
    title: '広報「あかね町だより」昭和61年4月号（赤根商店街 特集）',
    source: 'TOWN-NEWS: AKANE-1986-04',
    render: () => `
      <div class="paper-clip">
        <div class="paper-head">
          <span>広報 あかね町だより（第214号）</span>
          <span>昭和61年（1986年）4月5日発行</span>
        </div>
        <div class="paper-headline">赤根商店街に春の訪れ<br>恒例の「さくら市」今年もにぎやかに開催</div>
        <div class="paper-text">
           穏やかな春の陽気に恵まれ、赤根商店街の通り沿いでは桜並木が満開を迎えている。毎年四月の第二日曜に開かれる恒例の催し「さくら市」では、今年も地元の商店や婦人会による甘酒・団子の振る舞いが行われ、家族連れや町内の園児たちで終日にぎわいを見せる予定だ。<br><br>
           また、商店街の角にある文具店前では、あかね台保育園の園児たちが描いた春の塗り絵も展示されている。
        </div>
      </div>
    `
  },

  'doc01': {
    code: 'DOC-01',
    type: 'main',
    title: '赤根町 施設沿革・あかね台保育園 閉園記録',
    source: 'ARCHIVE: AKANE-MUNICIPAL-1987',
    render: () => `
      <div class="memo-card">
        <h3>赤根町 町立認可「あかね台保育園」 施設概要・沿革</h3>
        <p>
          所在地：赤根町あかね台2丁目（現・町営駐車場）<br>
          開園：昭和48年（1973年）4月<br>
          閉園：昭和62年（1987年）3月31日（諸般の事情および園児数急減による廃園。同年夏に木造園舎を解体）
        </p>
      </div>
      <div class="memo-card">
        <h3>昭和61年度（1986年）すみれ組 在籍・職員記録（抜粋）</h3>
        <p>
          ・園長：田村 義雄<br>
          ・すみれ組担任：高柳 信代（昭和61年12月28日付で年度途中の依願退職。以後、保育職への復職記録なし）<br>
          ・在籍園児（抜粋）：久世 静子（昭和61年4月転入／11月20日以降、登園記録なし）、森田 健太、長谷川 麻衣 ほか計12名。
        </p>
        <p style="font-size:0.82rem; color:var(--text-dim);">
          ※昭和61年11月下旬より翌年3月の閉園まで、園は「無期限休園」となっていた記録が残っている。
        </p>
      </div>
    `
  },

  'doc01b': {
    code: 'DOC-01B',
    type: 'main',
    title: '赤根町報・未掲載アーカイブ（1986年10月 すみれ組保育室）',
    source: 'MUNICIPAL-PHOTO: AKANE-1986-10-ROOM',
    render: () => {
      const base = imgBase('isolated_desk');
      return `
        <figure class="photo-figure">
          <img class="normal-img" src="${base}.jpg" data-ext-idx="0" onerror="tryNextExt(this, '${base}')" onclick="openLightbox(this.src)" alt="他の机から離れた窓際に1つだけ置かれた小さな机">
          <figcaption class="photo-caption">
            <span>昭和61年10月 放課後のすみれ組保育室（クリックで拡大）</span>
            <span>撮影：赤根町広報課 嘱託カメラマン</span>
          </figcaption>
        </figure>
        <div class="memo-card">
          <h3>カメラマンの撮影メモ（1986年10月16日）</h3>
          <p>
            町報の施設紹介用に放課後の保育室を撮影したが、机の並びがどうにも不自然で掲載を見送った。
          </p>
          <p>
            教室の左側に10脚ほどの机が寄り添うように固まっているのに対し、1脚だけが遠く離れた窓際にぽつんと孤立して置かれている。机の上には画用紙と黒いクレヨンが1本だけ残されていた。担任の先生に尋ねたが、口ごもって答えてくれなかった。
          </p>
        </div>
      `;
    }
  },

  'doc01c': {
    code: 'DOC-01C',
    type: 'main',
    title: 'あかね台保育園 保護者会連絡ノート抜粋（1986年10月）',
    source: 'PTA-ARCHIVE: AKANE-1986-10',
    render: () => `
      <div class="diary-sheet">
        <div class="diary-entry">
          <div class="diary-date">昭和61年 10月8日（すみれ組 保護者役員メモ）</div>
          4月に転園してきた久世さんのお子さんの件、少し気がかりです。お迎えのときに教室を覗くと、他の子たちは固まって遊んでいるのに、静子ちゃんだけ離れた席にひとりで座っていることが増えました。転入してすぐの春先は砂場で一緒に遊んでいたのに、秋になって急に距離が開いてしまったように見えます。
        </div>
        <div class="diary-entry">
          <div class="diary-date">昭和61年 10月19日（保護者会 意見控え）</div>
          玄関の下駄箱のことも少し気になります。一番端の静子ちゃんの枠だけ名札が黒く汚れていて、中に入っている上履きも毎回ひどく泥で湿っています。園のなかで何か行き違いや仲間外れのようなことが起きていないか、次回、田村園長先生と高柳先生にお話を伺ったほうがよさそうです。
        </div>
      </div>
    `
  },

  'doc01d': {
    code: 'DOC-01D',
    type: 'main',
    title: 'あかね台保育園 職員業務日誌控え（1986年10月18日・園庭での異常事態）',
    source: 'STAFF-LOG: AKANE-1986-1018',
    render: () => {
      const base = imgBase('courtyard_tree');
      return `
        <figure class="photo-figure ${!isMildMode() ? 'eerie-filter' : ''}">
          <img class="normal-img" src="${base}.jpg" data-ext-idx="0" onerror="tryNextExt(this, '${base}')" onclick="openLightbox(this.src)" alt="無人の保育園の中庭の木の枝に掛かった小さな左腕とスモックの袖">
          <figcaption class="photo-caption">
            <span>【添付写真】昭和61年10月18日 15:10頃 中庭にて職員撮影（クリックで拡大）</span>
            <span>※園児を全員保育室へ戻したあとに現場を記録</span>
          </figcaption>
        </figure>
        <div class="diary-sheet">
          <div class="diary-entry">
            <div class="diary-date">昭和61年 10月18日 園庭での異常事態（園長提出用・未公開控え）</div>
            鬼ごっこの最中、久世静子が中庭の大きな木の下で立ち止まった。<br><br>
            そして次の瞬間、まるで着せ替え人形の部品でも扱うかのように、自分の左腕を肩のあたりから音もなくすっと外し、頭上の木の枝にそっと掛けた。周囲の園児たちを振り返り、嬉しそうに笑いながらこう言った。<br><br>
            「これから、木になる人は？」<br><br>
            あまりにも現実感のない光景に、子どもたちは一瞬だけ黙り込んだ。けれど、すぐさま数人の園児が笑いながら自分の肩や袖口を引っ張り始め、うまく外れないと分かると、「つぎは私を木にして」「ぼくも枝にかけて」と、楽しそうに静子の前へ一列に並び始めたのだ。<br><br>
            何より理解できなかったのは、外れた静子の肩口だった。そこには痛みも乱れもなく、最初から木彫りの人形のつなぎ目のように、つるりと滑らかだった。静子は笑っていた。園児たちも、まるで新しい遊びを教わったばかりのように無邪気に笑っていた。<br><br>
            異変に気づいた高柳・彰子ほか職員たちが慌てて間に入り、園児たちを部屋へ戻そうとしたが、子どもたちは「まだ順番が来ていない」と不満そうに木のほうを振り返り続けていた。<br><br>
            目の前で起きたことが理解できない。理解できないのに、子どもたちだけはそれを当たり前の遊びとして受け入れている。
          </div>
        </div>
      `;
    }
  },

  'doc01e': {
    code: 'DOC-01E',
    type: 'main',
    title: '元職員・彰子 業務メモ控え（1986年10月25日・30日 自由時間と別室の記録）',
    source: 'STAFF-MEMO: AKANE-AKIKO-1986-1030',
    render: () => {
      const base = imgBase('rest_room_tail');
      return `
        <figure class="photo-figure ${!isMildMode() ? 'eerie-filter' : ''}">
          <img class="normal-img" src="${base}.jpg" data-ext-idx="0" onerror="tryNextExt(this, '${base}')" onclick="openLightbox(this.src)" alt="無人の別室に倒れた小さな椅子と動物のお面、恐竜と黒い尻尾のクレヨン画">
          <figcaption class="photo-caption">
            <span>【添付写真】昭和61年10月30日 14:40頃 別室にて撮影（クリックで拡大）</span>
            <span>※こう君が病院へ向かったあと、室内を記録</span>
          </figcaption>
        </figure>
        <div class="diary-sheet">
          <div class="diary-entry">
            <div class="diary-date">昭和61年 10月25日 自由時間での遊び</div>
            保育園では以前から、一部の男児たちの間で動物ごっこが流行していた。牛や鳥など、それぞれ好きな動物になりきって遊ぶもので、普段は微笑ましい光景だった。<br><br>
            この日、珍しく久世静子も遊びに加わっていた。中でも目についたのは恐竜ごっこで、大きな恐竜を再現するため、複数人で胴体や尻尾、翼などを分担していた。久世静子は、こう君がブラキオサウルスの胴体を担当しているとき、その尻尾役をやっていた。特に変わった様子もなく、二人とも楽しそうに遊んでいた。
          </div>
          <div class="diary-entry">
            <div class="diary-date">昭和61年 10月30日 遊びの中断と、不可解な訴え</div>
            動物ごっこは日を追うごとに熱を帯び、部屋中を激しく走り回って大声を上げるなど、収拾がつかなくなっていた。危ないと判断した私は遊びを中断させ、特に興奮状態にあったこう君、久世静子、昌君らを一時的に別室で落ち着かせることにした。<br><br>
            ところが、その約20分後だった。椅子に座っていたこう君が、突然うつむいて腰の後ろを両手で強く押さえ、「痛い、痛い」と震えながら訴え始めた。どこかにぶつけた様子もなく、持病があるわけでもない。慌ててどこが痛むのか尋ねると、こう君は涙を浮かべて答えた。<br><br>
            「尻尾が痛い。さっきからずっと引っ張られてる」<br><br>
            意味が分からなかった。けれど、こう君はあまりの痛みに立ち上がることもできず、保護者に連絡のうえ念のため病院を受診してもらうことになった。<br><br>
            後日、医師に確認したところ、検査上の異常は一切なく、強いて言えば「幻肢痛（失った手足に痛みを感じる現象）」に近い状態だとの説明を受けた。しかし、そもそも人間には尻尾など存在しない。存在しないはずの身体の一部に、これほど鮮明な痛みを感じることなどあり得るのだろうか。
          </div>
        </div>
      `;
    }
  },

  'doc02': {
    code: 'DOC-02',
    type: 'main',
    title: '中央毎日新聞（1986/11/25）「幼児の集団ヒステリー200人超」',
    source: 'NEWS-ARCHIVE: NATION-19861125',
    render: () => `
      <div class="paper-clip">
        <div class="paper-head">
          <span>中央毎日新聞（朝刊・社会面）</span>
          <span>昭和61年（1986年）11月25日</span>
        </div>
        <div class="paper-headline">全国の保育園・幼稚園で異変<br>幼児の「集団ヒステリー」200人超に<br>鏡を見て激しく怯え、「顔が違う」と叫ぶ</div>
        <div class="paper-text">
           今月二十日ごろから、関東・中部・九州など十四都府県の保育施設で、主に五〜六歳の園児たちが突然強いパニックを起こす「幼児集団ヒステリー」が相次いでいることが分かった。厚生省のまとめでは発症者はすでに二百人を超えている。<br><br>
           症状は極めて特異で、園児たちは昼寝後や帰宅後に鏡や他人の顔を見るなり「顔が違う」「黒い目がこっちを見ている」と激しく怯えて泣き叫び、固く目を閉じて顔を隠そうとするという。調査にあたっている厚生省の小児精神科研究班は「特定の映像刺激や模倣による心因性反応の可能性が高い」とコメントしているが、地域的に全く離れた施設で同時多発した原因は不明のままとなっている。<br><br>
           なお、最初に大規模な発症が確認されたのは、赤根町の「あかね台保育園」（園長・田村義雄氏）とみられており、同園は現在無期限の休園措置をとっている。
        </div>
      </div>
    `
  },

  'doc03': {
    code: 'DOC-03',
    type: 'main',
    title: '元・すみれ組園児のSNS投稿キャッシュ（2024年8月・削除済）',
    source: 'SNS-CACHE // @kenta_m_1980',
    render: () => `
      <div class="sns-feed">
        <div class="sns-head">
          <div>SNS投稿キャッシュ（2024年8月・アカウント削除済）</div>
          <div style="font-family:var(--mono); font-size:0.72rem; color:var(--text-dim);">@kenta_m_1980（森田 健太）</div>
        </div>
        <div class="sns-post">
          <div class="sns-meta">2024/08/14 02:31</div>
          <div class="sns-text">
            俺が5歳のとき通ってた保育園（あかね台ってとこ）、ある日を境に急に潰れたんだよな。1986年11月19日だったと思う。おゆうぎ室に外部のカメラマンが来て、全国保育連盟の広報誌『すくすく』と研修スライドの写真を撮るって日だった。
          </div>
        </div>
        <div class="sns-post">
          <div class="sns-meta">2024/08/14 02:35</div>
          <div class="sns-text">
            その日、同じクラスの「しずこちゃん」って子が、撮影直前に俺たちの机の間をゆっくり歩いて、一人ひとりの顔を10センチくらいの距離まで近づけて覗き込んだんだ。口が不自然なほど横に広がってて、目が全く瞬きしてなかった。俺も他の子も怖すぎて机に突っ伏して目を塞いだ。
          </div>
        </div>
        <div class="sns-post">
          <div class="sns-meta">2024/08/14 02:40</div>
          <div class="sns-text">
            数日後にニュースで「全国の保育園で子供が一斉に怯えてる」って流れたんだ。親が震えながら「あかね台で撮ったスライドが全国に配られたせいだ」って電話で話してたのを覚えてる。昔ネットの掲示板でも『かおとり騒動』とか噂になってたよな。
          </div>
        </div>
      </div>
    `
  },

  'doc04': {
    code: 'DOC-04',
    type: 'main',
    title: '小児精神科医・佐伯耕作「昭和61年 幼児集団異常反応 非公開報告書」',
    source: 'MEDICAL-ARCHIVE: SAEKI-CONFIDENTIAL-1987-02',
    render: () => {
      const base = imgBase('medical_file');
      return `
      <figure class="photo-figure">
        <img class="normal-img" src="${base}.jpg" data-ext-idx="0" onerror="tryNextExt(this, '${base}')" onclick="openLightbox(this.src)" alt="佐伯耕作医師の非公開調査報告書と資料">
        <figcaption class="photo-caption">
          <span>県立資料館・旧衛生部書庫から見つかった調査ファイル一式（クリックで拡大）</span>
          <span>※机上にマイクロカセットおよび35mmスライドマウントを確認</span>
        </figcaption>
      </figure>
      <div class="report-sheet">
        <div class="report-stamp">取扱注意 ／ 部外秘</div>
        <div class="report-title">昭和61年11月 幼児集団異常反応（通称：顔隠し騒動）特別調査報告書</div>
        <p style="font-size:0.86rem; margin-bottom:10px;">
          作成者：国立小児精神衛生研究班 主任 佐伯 耕作（昭和62年2月10日）
        </p>
        <table class="report-table">
          <thead>
            <tr><th>調査項目</th><th>所見・確認事実</th></tr>
          </thead>
          <tbody>
            <tr>
              <td>感染源（媒体）</td>
              <td>全国14都府県・37施設で発症した園児218名全員が、全国保育連盟配布の研修用35mmスライド『No.86-11』または広報誌『すくすく』第114号を閲覧していた。</td>
            </tr>
            <tr>
              <td>認知的反応</td>
              <td>被験体K（久世静子）の顔面を鮮明に記憶・想起し続けている者ほど、暗所や鏡面において「被験体Kがこちらを覗き込んでいる」という視覚異常が急速に悪化する。また、発端となった園内では10月時点で、身体認知そのものが書き換わる異常事例も複数確認されている。</td>
            </tr>
            <tr>
              <td>緊急封じ込め処置<br>（必須2段階）</td>
              <td>
                万が一、顔面画像が再露出し認知汚染が発生した場合は、以下の2段階処置を速やかに実施すること。<br>
                【手順1：物理遮断】 閲覧可能な媒体上の被験体Kの顔面を、本人の手で完全に黒く塗りつぶし、視認不可能な状態にすること。<br>
                【手順2：認知遮断】 顔面遮断の直後、『忘却誓約書』に同意・実行し、記憶および関連記録を封じること。
              </td>
            </tr>
          </tbody>
        </table>
        <div class="memo-card" style="margin-top:12px; border-left-color:#c93b3b;">
          <h3>付記：未回収案件に関する重大懸念</h3>
          <p>
            焼却リストを精査したところ、研修スライド原板『86-11』のマスター1枚が、県教育センターの地下倉庫から紛失したまま未回収となっている。もし将来デジタル化等で再び人の目に触れれば、同じ認知汚染が再発する恐れがある。
          </p>
        </div>
      </div>
    `;
    }
  },

  'doc05': {
    code: 'DOC-05',
    type: 'main',
    title: '県教育センター 誤公開キャッシュ（スライド原板 86-11）',
    source: 'EDU-CENTER-CACHE: SLIDE_86_11_RAW.JPG // PURGED',
    render: () => {
      const canSeal = state.badEndReached;
      const isBlacked = state.slideBlackedOut;
      const isTrue = state.trueEndReached;
      const base = imgBase('slide_corrupted');
      return `
      <figure class="photo-figure ${!isMildMode() ? 'eerie-filter' : ''}" id="slide-figure">
        <div class="paint-stage" id="paint-stage">
          <img src="${base}.jpg" data-ext-idx="0" onerror="tryNextExt(this, '${base}')" alt="1986年11月19日おゆうぎ室の未修正スライド写真">
          <canvas id="blackout-canvas" width="960" height="540" class="${canSeal && !isBlacked ? 'can-paint' : ''}"></canvas>
          <div class="paint-whisper" id="paint-whisper"></div>
        </div>
        <figcaption class="photo-caption">
          <span>${isBlacked ? '【顔面遮断済】研修スライド原板 No.86-11（黒塗り処置完了）' : '【閲覧注意】復元キャッシュ: 研修スライド原板 No.86-11（1986/11/19 おゆうぎ室）'}</span>
          <span>※周囲の園児全員が顔を伏せている</span>
        </figcaption>

        ${canSeal ? `
          <div class="quiet-paint-bar ${isBlacked ? 'done' : ''}" id="quiet-paint-bar">
            <div class="quiet-paint-top">
              <span id="paint-status-text">
                ${isBlacked
                  ? '✔ 顔面遮断完了：被験体Kの顔は完全に黒く塗りつぶされました'
                  : 'CACHE EDIT: 画像上をドラッグ／なぞることで黒インクを上書き可能'}
              </span>
              <div style="display:flex; align-items:center; gap:10px;">
                <span id="seal-pct" style="${isBlacked ? '' : 'display:none;'}">遮断率: ${isBlacked ? '100%' : '0%'}</span>
                ${!isBlacked ? '<button class="btn-action secondary" id="btn-clear-paint" type="button">やり直す</button>' : ''}
              </div>
            </div>
            <div class="seal-meter-wrap ${isBlacked ? 'show' : ''}" id="seal-meter-wrap">
              <div class="seal-meter-bar" id="seal-meter-bar" style="width:${isBlacked ? '100%' : '0%'};"></div>
            </div>
          </div>
        ` : ''}
      </figure>

      ${isBlacked && !isTrue ? `
        <div class="pledge-box" id="pledge-box">
          <h3>緊急封じ込めプロトコル STEP 2：『忘却誓約書』の実行</h3>
          <p style="font-size:0.84rem; color:#b8c7bf; margin-bottom:12px; font-family:var(--sans);">
            物理遮断（黒塗り）の完了を確認しました。以下の3項目に同意し、認知遮断プロトコルを実行してください。
          </p>
          <label class="pledge-check">
            <input type="checkbox" class="pledge-cb">
            <span>1. 私は、高柳信代（のぶよ）および関係者に対し、昭和61年あかね台保育園の記憶を二度と想起させないことを誓約します。</span>
          </label>
          <label class="pledge-check">
            <input type="checkbox" class="pledge-cb">
            <span>2. 私は、被験体K（久世静子）の顔面・氏名・おゆうぎ室の記憶を破棄し、鏡面および暗所においてその存在を認識しないことを誓約します。</span>
          </label>
          <label class="pledge-check">
            <input type="checkbox" class="pledge-cb">
            <span>3. 私は、本アーカイブ内の危険媒体を完全に封印し、調査を直ちに終了することに同意します。</span>
          </label>
          <div style="margin-top:12px;">
            <button class="btn-action success-btn" id="btn-execute-seal" type="button" disabled>記憶を封印し、再封印プロトコルを実行する</button>
          </div>
        </div>
      ` : ''}

      ${isTrue ? `
        <div class="sealed-append" style="margin-bottom:16px;">
          [SEAL COMPLETE] 顔面遮断および忘却誓約書の実行が完了しています。「物語進行」の最新記録をご確認ください。
        </div>
      ` : ''}

      <div class="sns-feed">
        <div class="sns-head">
          <div>県教育センター デジタル化委託業者 障害報告書（2026/10/18）</div>
          <div style="font-family:var(--mono); font-size:0.72rem; color:#d95b5b;">INCIDENT #26-1018</div>
        </div>
        <div class="sns-post">
          <div class="sns-meta">作業担当：K.T（スキャン工程責任者）</div>
          <div class="sns-text">
            地下書庫の古い35mmスライドの一括スキャン中、プラスチック枠に赤いマジックで「絶対に見るな／86-11／11月20日」と走り書きされた1枚を誤って読み取り、公開テストサーバーへ同期してしまいました。
          </div>
        </div>
        <div class="sns-post urgent">
          <div class="sns-meta">作業担当：K.T（追記：2026/10/19 04:12）</div>
          <div class="sns-text">
            検品をしていたアルバイト2名が画面を見た直後に体調を崩して早退しました。削除する直前に3回画像を開き直したのですが、開くたびに、真ん中に立っている女の子の目がこちらに焦点を合わせてきているように見えました。昨夜から、家の風呂場の鏡におかっぱ頭の小さい影が映るんです。
          </div>
        </div>
      </div>
    `;
    }
  },

  'doc06': {
    code: 'DOC-06',
    type: 'main',
    title: '1986/11/20 マイクロカセット音声 書き起こしデータ',
    source: 'TAPE-TRANSCRIPT: 19861120_NOBUYO',
    render: () => `
      <div class="tape-box">
        <div class="tape-header">
          <span>▶ PLAYBACK: MICRO-CASSETTE [UNLABELED] // 1986/11/20 22:40頃 // 音声：高柳信代</span>
          <button class="btn-action secondary" type="button" onclick="playCassetteStart()">▶ テープ再生音を鳴らす</button>
        </div>
        （激しいノイズと、荒い呼吸音。紙をマジックで強く擦るような音が断続的に聞こえる）<br><br>
        「……これを録ったら、私はぜんぶ忘れる。佐伯先生との誓約書どおり、名前も、顔も、あかね台にいたことも、全部頭から消す。……でも、もし誰かが何十年か後にあのアルバムを見つけてしまったときのために、これだけは残しておく。<br><br>
        今日、11月20日の夕方、静子ちゃんが休んだから家庭訪問に行ったんです。入園願書の住所に行ったら、そこはもう何十年も前に沈んだ古い村の空き地でした。家なんてなかった。久世なんて名字の人もいなかった。<br><br>
        怖くなって保育園に戻ったら、真っ暗な玄関に、静子ちゃんの上履きだけが綺麗に並んでいたんです。振り返ったら、暗いおゆうぎ室のガラス戸の向こうに静子ちゃんが立っていました。……顔が、昨日までと少し違っていた。笑っていたんです。そして、ガラス越しに口だけ動かして、はっきりこう言いました。<br><br>
        <span class="scrawl">『せんせい、わたしの かお、おぼえてくれて うれしい。つぎは せんせいの おうちに いくね』</span><br><br>
        ……あの子は、『顔をはっきり思い出した人間』のところにしか来られないんです。だから私は、アルバムの顔を全部黒く塗りつぶした。記憶ごと封印して、一生思い出さないって決めた。<br><br>
        もし、これを見ているあなたが――私のアルバムの黒塗りを見て、あの子の名前を調べて、あの子の『顔』まで見てしまったのなら……もう遅い。<br>
        お願いだから、私に思い出させないで……。あの子の顔を、もう誰の目にも触れさせないで……。」<br><br>
        （ガチャリと激しい物音。録音終了）
      </div>
    `
  },

  // 補足資料（6件）
  'sub01': {
    code: 'SUB-01',
    type: 'sub',
    title: 'アルバムの黒塗りインク・紙質観察メモ',
    source: 'NOTE: INK-ANALYSIS-01',
    render: () => `
      <div class="memo-card">
        <h3>拡大鏡による黒塗り痕跡の検証メモ</h3>
        <p>のぶよ宅で見つけた卒園アルバムの黒塗り部分を強い光に透かして観察したところ、奇妙な事実に気づいた。</p>
        <p>黒インクは一度に塗られたものではない。微妙に色味と光沢の異なる油性ペンで、少なくとも4回以上、何年も間隔を空けて上から重ね塗りされていたのだ。一番上の新しいインクの層はまだわずかに油性ペン特有の匂いが残っていた。</p>
        <p style="color:var(--accent-bright);">記憶を封印したはずののぶよが、なぜ何年おきかにアルバムを開いて上から黒く塗り直していたのか。……放っておくと「黒塗りの下から顔が浮き上がってくる」とでも感じていたのだろうか。</p>
      </div>
    `
  },
  'sub02': {
    code: 'SUB-02',
    type: 'sub',
    title: '全国保育連盟「広報誌・スライド緊急回収通達（極秘）」',
    source: 'FAX-ARCHIVE: HOIKU-RENMEI-861127',
    render: () => `
      <div class="report-sheet">
        <div class="report-stamp">至急・親展・焼却厳守</div>
        <div class="report-title">広報誌『すくすく』第114号 および 研修スライド『86-11』の即時回収について</div>
        <p style="font-size:0.88rem; line-height:1.9;">
          各加盟保育施設長 殿<br><br>
          昭和61年11月20日付で送付いたしました広報誌『すくすく』第114号および同封の研修用スライド『No.86-11』につきまして、重大な不備が確認されました。<br><br>
          本通達を受領次第、園児および職員の目に一切触れぬよう直ちに回収し、中身を確認せず焼却処分してください。<br>
          ※誤って閲覧した園児に「顔・鏡への異常な恐怖」が見られた場合は、速やかに厚生省対策室（担当：佐伯）まで連絡願います。
        </p>
      </div>
    `
  },
  'sub03': {
    code: 'SUB-03',
    type: 'sub',
    title: '赤根町 住宅地図（1986年版）および入園願書住所照合',
    source: 'MAP-ARCHIVE: AKANE-1986-FUKASAWA',
    render: () => `
      <div class="memo-card">
        <h3>久世静子の届出住所「赤根町大字深沢312番地」照合結果</h3>
        <p>あかね台保育園の旧名簿控えに記載されていた久世静子の住所は「赤根町大字深沢312番地」、保護者名は「久世 澄（くぜ すみ）」とあった。</p>
        <p>しかし、昭和61年当時の住宅地図および役場の除籍簿を確認したところ、大字深沢の300番台は昭和44年（1969年）のダム建設に伴う集団移転によりすでに廃村・水没していた区域であり、1986年時点で民家は一軒も存在しない。</p>
        <p style="color:var(--accent-bright);">当時の送迎記録には「久世静子：毎日徒歩にて単独登園・単独降園」と記されていた。5歳の子供が、水没したはずの旧集落の方向から毎日ひとりで歩いて通っていたことになる。</p>
      </div>
    `
  },
  'sub04': {
    code: 'SUB-04',
    type: 'sub',
    title: '元園長（田村義雄）に関する地元紙ベタ記事（1987年）',
    source: 'NEWS-CLIP: AKANE-LOCAL-19870509',
    render: () => `
      <div class="paper-clip">
        <div class="paper-head">
          <span>赤根タイムズ（夕刊・第3面）</span>
          <span>昭和62年（1987年）5月9日</span>
        </div>
        <div class="paper-headline">元保育園長、自宅で衰弱保護<br>室内の鏡すべてに新聞紙</div>
        <div class="paper-text">
           八日午後、今年三月に閉園した旧あかね台保育園の元園長・田村義雄さん（五八）が、赤根町内の自宅で激しい衰弱状態となっているのを訪ねてきた親族が発見し、病院へ搬送した。<br>
           発見当時、自宅の洗面所や居間の鏡、ガラス窓のすべてに黒い墨を塗った新聞紙が隙間なく貼り付けられていたという。田村さんは病院で「小さい子が外から顔を覗いている」「名前を呼ぶな」などと怯えた様子で繰り返していた。
        </div>
      </div>
    `
  },
  'sub05': {
    code: 'SUB-05',
    type: 'sub',
    title: 'オカルト匿名掲示板 過去ログ（2002年「かおとり騒動」）',
    source: 'BBS-CACHE: occult-ch/20020914-shizuko',
    render: () => `
      <div class="sns-feed">
        <div class="sns-head">
          <div>【昭和末期】封印された集団ヒステリー事件を語るスレ（2002/09/14）</div>
          <div style="font-family:var(--mono); font-size:0.71rem; color:var(--text-dim);">過去ログ倉庫</div>
        </div>
        <div class="sns-post">
          <div class="sns-meta">284 ：本当にあった怖い名無し ：02/09/14 01:12</div>
          <div class="sns-text">1986年の秋に全国の保育園で子供が一斉にパニックになった「かおとり騒動（にらめっこ事件）」覚えてる奴いる？ 先生がプロジェクターで全国の保育園紹介のスライドを見せた日、クラスの半分くらいが急に泣き出して大変なことになった。</div>
        </div>
        <div class="sns-post">
          <div class="sns-meta">289 ：本当にあった怖い名無し ：02/09/14 01:19</div>
          <div class="sns-text">>>284 うわ、それ覚えてるわ。スライドの1枚に、周りの子が全員机に突っ伏してるのに、真ん中で1人だけカメラ見て笑ってるおかっぱの女の子が写ってたんだよな。お化けとかじゃないのに、見た瞬間に全身の毛が逆立つくらい生理的に気持ち悪かった。</div>
        </div>
        <div class="sns-post">
          <div class="sns-meta">295 ：本当にあった怖い名無し ：02/09/14 01:28</div>
          <div class="sns-text">>>289 やめろ思い出すな。「顔を思い出したら夜に鏡から見てくる」ってガチで噂になってた。この話するな、スレ落とせ。</div>
        </div>
      </div>
    `
  },
  'sub06': {
    code: 'SUB-06',
    type: 'sub',
    title: 'のぶよのかかりつけ医 診察メモ（解離性健忘の所見）',
    source: 'CLINIC-MEMO: TAKAYANAGI-202612',
    render: () => `
      <div class="memo-card">
        <h3>かかりつけ内科・神経内科 相談メモ（2026年12月22日）</h3>
        <p>「高柳信代さんの認知機能検査は年齢相応以上に極めて良好ですが、昭和61年（1986年）の1年間に関するエピソード記憶だけが、まるで外科的に切り取られたように完全に欠落しています。<br>
        典型的な『解離性健忘』の所見です。ご本人の脳が耐え難い恐怖体験から心身を守るために無意識に蓋をしている状態ですので、当時の写真を見せたり、無理に思い出させようとしたりするのは極めて危険です。」</p>
      </div>
    `
  }
};

// ===== 検索インデックス（物語本文・聞き込み・電話・資料本文の語句のみ登録／問題文の語句とは非重複） =====
const SEARCH_INDEX = [
  {
    id: 'doc00',
    reqPage: 'p02',
    reqDocs: [],
    keywords: ['赤根商店街', 'あかね町だより', '町報', '商店街', 'さくら市', '桜', '春祭り', 'エプロン', 'バッジ'],
    desc: '広報「あかね町だより」昭和61年4月号（赤根商店街 特集）'
  },
  {
    id: 'doc01',
    reqPage: 'p03',
    reqDocs: [],
    keywords: ['あかね台保育園', 'あかね台', '赤根町', 'すみれ組', 'すみれぐみ', '高柳信代', 'のぶよ'],
    desc: '赤根町 施設沿革・あかね台保育園の閉園および職員記録'
  },
  {
    id: 'doc01b',
    reqPage: 'a01',
    reqDocs: ['doc01'],
    keywords: ['保育室', '机', '配置', 'カメラマン', '園内', '記録写真', '環境'],
    desc: '赤根町報・未掲載アーカイブ（1986年10月 すみれ組保育室）'
  },
  {
    id: 'doc01c',
    reqPage: 'a02',
    reqDocs: ['doc01b'],
    keywords: ['保護者会', '連絡ノート', '連絡帳', 'ノート', '役員', '下駄箱'],
    desc: 'あかね台保育園 保護者会連絡ノート抜粋（1986年10月）'
  },
  {
    id: 'doc01d',
    reqPage: 'b00a',
    reqDocs: [],
    keywords: ['中庭', 'なかにわ', '10月18日', '十月十八日', '鬼ごっこ', 'おにごっこ'],
    desc: 'あかね台保育園 職員業務日誌控え（1986年10月18日・園庭での異常事態）'
  },
  {
    id: 'doc01e',
    reqPage: 'b00b',
    reqDocs: ['doc01d'],
    keywords: ['彰子', 'しょうこ', '彰子先生', '別室', 'べっしつ', '動物ごっこ', '恐竜ごっこ', '恐竜', 'ブラキオサウルス', '尻尾', 'しっぽ', 'こう君', '幻肢痛', '10月25日', '10月30日'],
    desc: '元職員・彰子 業務メモ控え（1986年10月25日・30日 自由時間と別室の記録）'
  },
  {
    id: 'doc02',
    reqPage: 'b01',
    reqDocs: ['doc01e'],
    keywords: ['久世静子', 'くぜしずこ', '静子', 'しずこ', '1986年11月', '昭和61年11月', '集団ヒステリー', '幼児集団ヒステリー', 'ヒステリー', '騒動'],
    desc: '昭和61年11月25日 中央毎日新聞「幼児の集団ヒステリー200人超」'
  },
  {
    id: 'doc03',
    reqPage: 'b01',
    reqDocs: ['doc02'],
    keywords: ['森田健太', 'もりたけんた', '森田', '11月19日', '十一月十九日', 'おゆうぎ室', 'お遊戯室'],
    desc: '元すみれ組園児・森田健太のSNS投稿キャッシュ（2024年）'
  },
  {
    id: 'doc04',
    reqPage: 'b02',
    reqDocs: ['doc03'],
    keywords: ['佐伯耕作', 'さえきこうさく', '佐伯', '小児精神科', '非公開報告書', '厚生省', '顔隠し'],
    desc: '小児精神科医・佐伯耕作による昭和61年非公開調査報告書'
  },
  {
    id: 'doc05',
    reqPage: 'b03',
    reqDocs: ['doc04'],
    keywords: ['86-11', '8611', '研修スライド', 'スライド', '県教育センター', '教育センター'],
    desc: '県教育センター 誤公開キャッシュ（スライド原板 86-11）'
  },
  {
    id: 'doc06',
    reqPage: 'b05',
    reqDocs: ['doc05'],
    keywords: ['11月20日', '十一月二十日', 'マイクロカセット', 'カセット', 'テープ'],
    desc: '1986/11/20 押入れのマイクロカセット音声書き起こし'
  },
  {
    id: 'sub01',
    reqPage: 'p03',
    reqDocs: [],
    keywords: ['黒塗り', 'くろぬり', '塗りつぶし', '油性マジック', 'マジック', 'インク', 'アルバム'],
    desc: '卒園アルバムの黒塗りインク・紙質観察メモ'
  },
  {
    id: 'sub02',
    reqPage: 'b02',
    reqDocs: ['doc03'],
    keywords: ['すくすく', '全国保育連盟', '保育連盟', '広報誌', '回収', '通達', '114号'],
    desc: '全国保育連盟 広報誌・スライド緊急回収通達（極秘）'
  },
  {
    id: 'sub03',
    reqPage: 'a04',
    reqDocs: ['doc01'],
    keywords: ['久世', 'くぜ', '深沢', 'ふかさわ', '大字深沢', '住所', '入園願書', '空き地', '久世澄', 'ダム', '水没'],
    desc: '久世静子の届出住所「赤根町大字深沢312」住宅地図照合'
  },
  {
    id: 'sub04',
    reqPage: 'a01',
    reqDocs: ['doc01'],
    keywords: ['田村義雄', 'たむらよしお', '田村', '園長', '廃園', '閉園'],
    desc: '元園長・田村義雄に関する1987年地元紙ベタ記事'
  },
  {
    id: 'sub05',
    reqPage: 'b02',
    reqDocs: ['doc03'],
    keywords: ['かおとり', 'にらめっこ', '都市伝説', '噂', '掲示板', '2ch', 'オカルト'],
    desc: '2002年匿名掲示板過去ログ「かおとり騒動」'
  },
  {
    id: 'sub06',
    reqPage: 'b01',
    reqDocs: ['doc02'],
    keywords: ['解離性健忘', '健忘', '記憶', '記憶喪失', 'かかりつけ', '病院', '診察', '認知症'],
    desc: 'のぶよのかかりつけ医 診察メモ（解離性健忘の所見）'
  }
];

const EERIE_RESPONSES = [
  { words: ['顔', 'かお'], msg: 'ERROR: 顔面データの照会は禁止されています。思い出そうとしないでください。' },
  { words: ['鏡', 'かがみ'], msg: 'NOTICE: 今、部屋の鏡を確認しましたか？ 端のほうに誰も映っていませんか？' },
  { words: ['後ろ', 'うしろ'], msg: 'SYSTEM: 後ろを振り返る必要はありません。まだ廊下のほうです。' },
  { words: ['助けて', 'たすけて'], msg: 'LOG: 40年前、同じ状況に置かれた人間は「2つの手順」を実行しました。' },
  { words: ['怖い', 'こわい', '気持ち悪い', 'きもちわるい'], msg: 'LOG: 生理的嫌悪感および視線恐怖は、初期の認知反応と一致しています。' },
  { words: ['忘れる', 'わすれる', 'わすれろ'], msg: 'WARNING: 見たままでは忘れられません。まず視認できない状態にする必要があります。' },
  { words: ['幽霊', 'ゆうれい', '心霊', '呪い', 'のろい', 'お化け'], msg: 'NO RECORD: 心霊現象としての記録はありません。確認されているのは「視認と記憶による伝播」のみです。' }
];

function normalize(str) {
  return str
    .trim()
    .replace(/[\s ・\-_「」『』()（）]/g, '')
    .replace(/[Ａ-Ｚａ-ｚ０-９]/g, s => String.fromCharCode(s.charCodeAt(0) - 0xFEE0))
    .toLowerCase();
}

// ===== 検索履歴の記録・削除・表示 =====
function recordSearchHistory(rawQuery, status, resultLabel) {
  const norm = normalize(rawQuery);
  if (!norm) return;
  state.searchHistory = state.searchHistory.filter(item => item.norm !== norm);
  state.searchHistory.unshift({
    query: rawQuery,
    norm,
    status,
    resultLabel
  });
  if (state.searchHistory.length > 30) {
    state.searchHistory = state.searchHistory.slice(0, 30);
  }
  saveState();
  renderSearchHistory();
}

function deleteSearchHistory(norm) {
  playSound('click');
  state.searchHistory = (state.searchHistory || []).filter(item => item.norm !== norm);
  saveState();
  renderSearchHistory();
  if (state.searchHistory.length === 0) {
    closeSearchHistory();
  }
}

function renderSearchHistory() {
  const listEl = document.getElementById('sh-list');
  if (!listEl) return;
  listEl.innerHTML = '';

  if (!state.searchHistory || state.searchHistory.length === 0) {
    listEl.innerHTML = '<div style="font-size:0.76rem; color:var(--text-dim); padding:6px 4px;">まだ検索履歴はありません。</div>';
    return;
  }

  state.searchHistory.forEach(item => {
    const row = document.createElement('div');
    row.className = 'sh-item';

    const wordSpan = document.createElement('span');
    wordSpan.className = 'sh-word';
    wordSpan.textContent = item.query;

    const rightWrap = document.createElement('div');
    rightWrap.className = 'sh-right';

    const badgeSpan = document.createElement('span');
    badgeSpan.className = `sh-badge ${item.status}`;
    badgeSpan.textContent = item.resultLabel;

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'sh-del-btn';
    delBtn.textContent = '×';
    delBtn.title = 'この履歴を削除';
    delBtn.setAttribute('aria-label', `${item.query} を履歴から削除`);
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      deleteSearchHistory(item.norm);
    });

    rightWrap.appendChild(badgeSpan);
    rightWrap.appendChild(delBtn);

    row.appendChild(wordSpan);
    row.appendChild(rightWrap);
    row.addEventListener('click', () => {
      const inputEl = document.getElementById('search-input');
      if (inputEl) inputEl.value = item.query;
      executeSearch(item.query);
    });
    listEl.appendChild(row);
  });
}

function openSearchHistory() {
  const box = document.getElementById('search-history-box');
  if (!box) return;
  if (!state.searchHistory || state.searchHistory.length === 0) {
    box.classList.remove('open');
    return;
  }
  renderSearchHistory();
  box.classList.add('open');
}

function closeSearchHistory() {
  const box = document.getElementById('search-history-box');
  if (box) box.classList.remove('open');
}

function syncMoodTheme() {
  let mood = 0;
  if (state.trueEndReached) mood = 4;
  else if (state.badEndReached) mood = 3;
  else if (state.truthBranchUnlocked) mood = 2;
  else if (state.unlockedPages.includes('a01') || state.unlockedDocs.includes('doc01')) mood = 1;

  document.body.classList.remove('mood-0', 'mood-1', 'mood-2', 'mood-3', 'mood-4');
  document.body.classList.add(`mood-${mood}`);

  const titleEl = document.getElementById('sys-title');
  const subEl = document.getElementById('sys-sub');
  const dot = document.getElementById('sys-dot');
  dot.className = 'sys-dot' + (mood === 3 ? ' alert' : '');

  if (mood === 0) {
    document.title = '年末の片付けメモ ＆ 地域公開アーカイブ';
    titleEl.textContent = '年末の片付けメモ ＆ 地域公開アーカイブ';
    subEl.textContent = '2026/12/20 — 高柳宅 整理記録';
  } else if (mood === 1) {
    document.title = 'あかね台保育園・調査メモ';
    titleEl.textContent = 'あかね台保育園・調査メモ ＆ 公開アーカイブ';
    subEl.textContent = '2026/12/20 — 昭和61年度 記録照合中';
  } else if (mood === 2) {
    document.title = '個人調査アーカイブ：1986 あかね台保育園事案';
    titleEl.textContent = '個人調査アーカイブ：1986 あかね台保育園事案';
    subEl.textContent = 'LOCAL INDEX: AKANEDAI-86 // INVESTIGATION ACTIVE';
  } else if (mood === 3) {
    document.title = 'あの子の顔を思い出してしまった';
    titleEl.textContent = '個人調査アーカイブ：1986 あかね台保育園事案';
    subEl.textContent = 'ALERT: MEMORY CONTAMINATION DETECTED // 1986-11-20';
  } else {
    document.title = '調査記録：再封印完了';
    titleEl.textContent = '年末の片付けメモ ＆ 地域公開アーカイブ';
    subEl.textContent = '2026/12/26 — STATUS: RE-SEALED';
  }
}

function switchMobileTab(tab, userTriggered = false) {
  if (userTriggered) playSound('click');
  state.mobileTab = tab;
  document.getElementById('pane-story').classList.toggle('mobile-active', tab === 'story');
  document.getElementById('pane-archive').classList.toggle('mobile-active', tab === 'archive');
  document.getElementById('mtab-story').classList.toggle('active', tab === 'story');
  document.getElementById('mtab-archive').classList.toggle('active', tab === 'archive');

  if (tab === 'story') {
    document.getElementById('mdot-story').classList.remove('show');
  } else {
    document.getElementById('mdot-archive').classList.remove('show');
    if (state.activeDoc === 'doc05') setTimeout(() => initPaintCanvas(), 30);
  }
  if (userTriggered && window.innerWidth <= 960) {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}

function unlockPage(pageId, focusImmediately = true) {
  if (!PAGES[pageId]) return;
  if (!state.unlockedPages.includes(pageId)) {
    state.unlockedPages.push(pageId);
    if (!focusImmediately && !state.unreadPages.includes(pageId)) {
      state.unreadPages.push(pageId);
    }
    if (window.innerWidth <= 960 && state.mobileTab !== 'story') {
      document.getElementById('mdot-story').classList.add('show');
    }
  }
  if (focusImmediately) {
    state.activePage = pageId;
    state.unreadPages = state.unreadPages.filter(p => p !== pageId);
  }
}

// ===== キーワードゲート送信（全ページ常時再入力可能・正解で次ページへ移動） =====
function submitPageGate(e, pageId) {
  e.preventDefault();
  const gate = PAGE_GATES[pageId];
  if (!gate) return;
  const inputEl = document.getElementById(`gate-input-${pageId}`);
  const fbEl = document.getElementById(`gate-fb-${pageId}`);
  const val = normalize(inputEl ? inputEl.value : '');

  if (!val) {
    if (fbEl) fbEl.textContent = 'キーワードを入力してください。';
    return;
  }

  const matchedRoute = gate.routes.find(r =>
    (!r.reqDeadEnd || state.deadEndReached) &&
    r.answers.some(ans => normalize(ans) === val)
  );

  if (!matchedRoute) {
    playSound('miss');
    if (fbEl) fbEl.textContent = 'キーワードが一致しません。物語の記録や資料検索の結果を確認してください。';
    return;
  }

  const isNewlyUnlocked = !state.unlockedPages.includes(matchedRoute.nextPage);
  unlockPage(matchedRoute.nextPage, true);

  if (matchedRoute.triggersTruth && !state.truthBranchUnlocked) {
    state.truthBranchUnlocked = true;
    playSound('eerie');
    playTinnitus(1.1, 0.7);
    triggerVibrate([80, 50, 80]);
  } else if (matchedRoute.triggersBadEnd && !state.badEndReached) {
    state.badEndReached = true;
    playSound('dread');
    triggerVibrate([120, 60, 180]);
    setTimeout(() => playNotification('urgent'), 900);
  } else if (isNewlyUnlocked) {
    playSound('hit');
  } else {
    playSound('click');
  }

  saveState();
  syncMoodTheme();
  renderStory();
  renderArchive();
  syncDroneAudio();

  if (window.innerWidth <= 960) window.scrollTo({ top: 0, behavior: 'smooth' });
  else { const scroll = document.getElementById('story-scroll'); if (scroll) scroll.scrollTop = 0; }
}

function renderGateCard(pageId) {
  const gate = PAGE_GATES[pageId];
  if (!gate) return '';

  const anySolved = gate.routes.some(r => state.unlockedPages.includes(r.nextPage));
  return `
    <div class="gate-card ${anySolved ? 'solved' : ''}">
      <div class="gate-kicker">
        <span>${gate.kicker}</span>
        ${anySolved ? '<span class="gate-status-mini">照合済</span>' : ''}
      </div>
      <div class="gate-question">${gate.question}</div>
      <form class="gate-form" onsubmit="submitPageGate(event, '${pageId}')">
        <input type="text" class="gate-input" id="gate-input-${pageId}" placeholder="${gate.placeholder}" autocomplete="off">
        <button type="submit" class="gate-submit">進む</button>
      </form>
      <div class="gate-feedback" id="gate-fb-${pageId}"></div>
    </div>
  `;
}

function renderStory() {
  const bar = document.getElementById('chapter-bar');
  const scroll = document.getElementById('story-scroll');
  bar.innerHTML = '';

  state.unlockedPages.forEach(pId => {
    const p = PAGES[pId];
    if (!p) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    let extraCls = '';
    if (p.route === 'routeB') extraCls = ' route-b-pill';
    else if (p.route === 'danger') extraCls = ' danger-pill';
    else if (p.route === 'true') extraCls = ' true-pill';

    btn.className = 'ch-pill' + (state.activePage === pId ? ' active' : '') + extraCls;
    const isUnread = state.unreadPages.includes(pId);
    btn.innerHTML = `<span>${p.tabLabel}</span>${isUnread ? '<span class="ch-unread"></span>' : ''}`;
    btn.addEventListener('click', () => {
      playSound('click');
      state.activePage = pId;
      state.unreadPages = state.unreadPages.filter(x => x !== pId);
      saveState();
      renderStory();
    });
    bar.appendChild(btn);
  });

  const currentP = PAGES[state.activePage] || PAGES['p01'];
  const shownSteps = Math.min(state.pageSteps[currentP.id] || 1, currentP.steps.length);
  document.getElementById('story-progress-badge').textContent = currentP.tabLabel;

  let html = `
    <div class="chapter-heading">
      <div class="chapter-date">${currentP.date}</div>
      <div class="chapter-title">${currentP.title}</div>
    </div>
  `;

  for (let i = 0; i < shownSteps; i++) {
    html += `<div class="story-block">${currentP.steps[i]()}</div>`;
  }

  if (shownSteps < currentP.steps.length) {
    const btnText = (currentP.nextBtnLabel && currentP.nextBtnLabel[shownSteps - 1]) || '続きを読む ▼';
    html += `
      <div class="story-footer-action">
        <button type="button" class="btn-story-next" onclick="advanceStoryStep('${currentP.id}')">${btnText}</button>
      </div>
    `;
  } else {
    html += renderGateCard(currentP.id);
  }

  scroll.innerHTML = html;

  const trueSubEl = document.getElementById('true-sub-count');
  if (trueSubEl) {
    const subIds = ['sub01', 'sub02', 'sub03', 'sub04', 'sub05', 'sub06'];
    trueSubEl.textContent = subIds.filter(id => state.unlockedDocs.includes(id)).length;
  }
}

function advanceStoryStep(pageId) {
  const p = PAGES[pageId];
  if (!p) return;
  playSound('click');
  const cur = state.pageSteps[pageId] || 1;
  if (cur < p.steps.length) {
    state.pageSteps[pageId] = cur + 1;
    if (pageId === 'a04' && state.pageSteps[pageId] >= p.steps.length) {
      state.deadEndReached = true;
      playSound('eerie');
    }
    saveState();
    renderStory();
    updateHint();
    if (window.innerWidth > 960) {
      const scroll = document.getElementById('story-scroll');
      setTimeout(() => { scroll.scrollTop = scroll.scrollHeight; }, 40);
    }
  }
}

function renderArchive() {
  cleanupPaintEffects();
  const shelf = document.getElementById('doc-shelf');
  const view = document.getElementById('archive-scroll');
  shelf.innerHTML = '';

  const mainIds = ['doc00', 'doc01', 'doc01b', 'doc01c', 'doc01d', 'doc01e', 'doc02', 'doc03', 'doc04', 'doc05', 'doc06'];
  const subIds = ['sub01', 'sub02', 'sub03', 'sub04', 'sub05', 'sub06'];
  document.getElementById('main-pill').textContent = `主要資料: ${mainIds.filter(id => state.unlockedDocs.includes(id)).length} / 11`;
  document.getElementById('sub-pill').textContent = `補足: ${subIds.filter(id => state.unlockedDocs.includes(id)).length} / 6`;

  const bTrue = document.getElementById('badge-true');
  bTrue.classList.toggle('visible', state.trueEndReached);

  if (state.unlockedDocs.length === 0) {
    shelf.innerHTML = '<span style="font-family:var(--mono); font-size:0.72rem; color:var(--text-dim);">収集済み資料：まだありません</span>';
    view.innerHTML = `
      <div class="empty-archive">
        <p style="font-weight:700; color:var(--text-strong); margin-bottom:8px;">地域公開資料・Web検索アーカイブ</p>
        <p>
          気になった施設名・人名・日付などを上の検索窓に入力すると、関連する過去の記録や記事がここに表示されます。
        </p>
      </div>
    `;
    updateHint();
    return;
  }

  state.unlockedDocs.forEach(id => {
    const doc = DOCUMENTS[id];
    if (!doc) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'doc-chip' + (state.activeDoc === id ? ' active' : '') + (doc.type === 'sub' ? ' sub-chip' : '');
    btn.textContent = doc.code;
    btn.title = doc.title;
    btn.addEventListener('click', () => {
      playSound('click');
      state.activeDoc = id;
      saveState();
      renderArchive();
      syncDroneAudio();
      if (id === 'doc06') playCassetteStart();
    });
    shelf.appendChild(btn);
  });

  const doc = DOCUMENTS[state.activeDoc] || DOCUMENTS[state.unlockedDocs[state.unlockedDocs.length - 1]];
  if (!doc) return;
  view.innerHTML = `
    <div class="viewer-meta-head">
      <div class="viewer-doc-code">${doc.code}</div>
      <div class="viewer-doc-title">${doc.title}</div>
      <div class="viewer-doc-source">${doc.source}</div>
    </div>
    ${doc.render()}
  `;
  view.scrollTop = 0;

  if (doc.code === 'DOC-05') initPaintCanvas();
  updateHint();
}

function updateHint() {
  const hintBody = document.getElementById('hint-body');

  if (!state.unlockedPages.includes('p02')) {
    hintBody.innerHTML = '<strong>【ヒント：12/20 13:20】</strong><br>物語を最後まで読み、のぶよが若い頃に働いていた施設（<strong>保育園</strong>）を入力欄へ入れてください。';
  } else if (!state.unlockedPages.includes('p03')) {
    hintBody.innerHTML = '<strong>【ヒント：12/20 13:50】</strong><br>検索窓で<strong>「赤根商店街」</strong>または<strong>「あかね町だより」</strong>を調べ、毎年4月に開かれていた催し（<strong>さくら市</strong>）を入力欄へ入れてください。';
  } else if (!state.unlockedPages.includes('a01')) {
    hintBody.innerHTML = '<strong>【ヒント：12/20 14:35】</strong><br>アルバムを4ページ目まで確認したあと、検索窓で<strong>「あかね台保育園」</strong>を調べ、跡地になっている場所（<strong>町営駐車場</strong>）を入力欄へ入れてください。';
  } else if (!state.unlockedPages.includes('a02')) {
    hintBody.innerHTML = '<strong>【ヒント：12/20 16:10】</strong><br>文具店の店主に話を聞き、検索窓で<strong>「保育室」</strong>（または<strong>「机」</strong>）を調べてください。1つだけ離された机の場所（<strong>窓際</strong>）を入力欄へ入れます。';
  } else if (!state.unlockedPages.includes('a03')) {
    hintBody.innerHTML = '<strong>【ヒント：12/20 16:50】</strong><br>検索窓で<strong>「保護者会」</strong>または<strong>「連絡ノート」</strong>を調べ、気がかりとされていた玄関の設備（<strong>下駄箱</strong>）を入力欄へ入れてください。';
  } else if (!state.unlockedPages.includes('a04')) {
    hintBody.innerHTML = '<strong>【ヒント：12/20 17:30】</strong><br>文具店の店主が3つ目の質問で話した、信代が押入れの奥に封じたもの（<strong>菓子缶</strong>）を入力欄へ入れてください。';
  } else if (!state.deadEndReached) {
    hintBody.innerHTML = '<strong>【ヒント：12/20 18:45】</strong><br>「菓子缶の中身を開いてみる」を押して、観察日誌を最後まで読んでください。';
  } else if (!state.truthBranchUnlocked) {
    hintBody.innerHTML = '<strong>【ヒント：行き止まり】</strong><br>観察日誌に記されていた「場所」（<strong>大字深沢</strong>・<strong>中庭</strong>・<strong>おゆうぎ室</strong> のいずれか）を、最初の情報整理の入力欄へ入れ直してみてください。';
  } else if (!state.unlockedPages.includes('b00b')) {
    hintBody.innerHTML = '<strong>【ヒント：12/21 09:30】</strong><br>検索窓で<strong>「10月18日」</strong>・<strong>「中庭」</strong>・<strong>「鬼ごっこ」</strong>のいずれかを調べ、問いかけた言葉（<strong>木になる人</strong>）を入力欄へ入れてください。';
  } else if (!state.unlockedPages.includes('b01')) {
    hintBody.innerHTML = '<strong>【ヒント：12/21 14:15】</strong><br>検索窓で<strong>「彰子」</strong>または<strong>「別室」</strong>を調べ、説明された現象の名称（<strong>幻肢痛</strong>）を入力欄へ入れてください。';
  } else if (!state.unlockedPages.includes('b02')) {
    hintBody.innerHTML = '<strong>【ヒント：12/21 20:30】</strong><br>検索窓で<strong>「久世静子」</strong>または<strong>「1986年11月」</strong>を調べ、報じられた現象名（<strong>幼児集団ヒステリー</strong>）を入力欄へ入れてください。長谷川さんへの電話も確認しましょう。';
  } else if (!state.unlockedPages.includes('b03')) {
    hintBody.innerHTML = '<strong>【ヒント：12/22 22:10】</strong><br>長谷川さんの電話に出た<strong>「森田健太」</strong>を検索し、SNS投稿にある広報誌名（<strong>すくすく</strong>）を入力欄へ入れてください。健太さんへの電話も確認しましょう。';
  } else if (!state.unlockedPages.includes('b04')) {
    hintBody.innerHTML = '<strong>【ヒント：12/24 23:15】</strong><br>森田健太さんの電話に出た医師<strong>「佐伯耕作」</strong>を検索し、報告書の【手順2】の書類名（<strong>忘却誓約書</strong>）を入力欄へ入れてください。';
  } else if (!state.unlockedPages.includes('b05')) {
    hintBody.innerHTML = '<strong>【ヒント：12/26 18:40】</strong><br>報告書にあった未回収スライド番号<strong>「86-11」</strong>を検索し、障害報告書にある枠の日付（<strong>11月20日</strong>）を入力欄へ入れてください。';
  } else if (!state.unlockedPages.includes('b06')) {
    hintBody.innerHTML = '<strong>【ヒント：12/26 19:05】</strong><br>検索窓で<strong>「11月20日」</strong>または<strong>「カセット」</strong>を調べ、録音テープで静子が言った場所（<strong>おうち</strong>）を入力欄へ入れてください。';
  } else if (!state.slideBlackedOut) {
    hintBody.innerHTML = '<strong>【調査記録：完了？】</strong><br>……本当にこれで終わりだろうか。佐伯医師の報告書（DOC-04）に書かれていた「2つの処置」と、すでに開いてしまった「あの写真」をもう一度見返してみてほしい。';
  } else if (!state.trueEndReached) {
    hintBody.innerHTML = '<strong>【処置継続中】</strong><br>顔面の遮断は終わった。報告書にあった2つ目の手順を実行しよう。';
  } else {
    hintBody.innerHTML = '<strong>【再封印完了】</strong><br>すべての物語と再封印が完了しました。<br>※未回収の補足資料（6件）を探す場合は、<strong>黒塗り / すくすく / 深沢 / 園長 / かおとり / 解離性健忘</strong> も検索してみてください。';
  }
}

// ===== Canvas 黒塗りギミック（DOC-05） =====
function initPaintCanvas() {
  const canvas = document.getElementById('blackout-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');

  if (state.slidePaintDataUrl) {
    const savedImg = new Image();
    savedImg.onload = () => ctx.drawImage(savedImg, 0, 0, canvas.width, canvas.height);
    savedImg.src = state.slidePaintDataUrl;
  }

  if (!state.badEndReached || state.slideBlackedOut) {
    initPledgeControls();
    return;
  }

  const mild = isMildMode();
  const GRID_COLS = 6;
  const GRID_ROWS = 6;
  const TARGET_X0 = canvas.width * (mild ? 0.455 : 0.465);
  const TARGET_X1 = canvas.width * (mild ? 0.545 : 0.535);
  const TARGET_Y0 = canvas.height * (mild ? 0.285 : 0.340);
  const TARGET_Y1 = canvas.height * (mild ? 0.425 : 0.455);
  const TARGET_CX = (TARGET_X0 + TARGET_X1) / 2;
  const TARGET_CY = (TARGET_Y0 + TARGET_Y1) / 2;
  const BRUSH_RADIUS = mild ? 22 : 18;

  const coveredCells = new Set();
  const totalCells = GRID_COLS * GRID_ROWS;
  const REQUIRED_RATIO = 0.80;

  let painting = false;
  let lastX = 0;
  let lastY = 0;
  let whispered30 = false;
  let pushedBack55 = false;
  let idlePushedBack = false;
  let whispered75 = false;
  let lastGlitchMs = 0;

  const whisperEl = document.getElementById('paint-whisper');
  const pctEl = document.getElementById('seal-pct');
  const barWrapEl = document.getElementById('seal-meter-wrap');
  const barEl = document.getElementById('seal-meter-bar');
  const paintBarEl = document.getElementById('quiet-paint-bar');
  const statusTextEl = document.getElementById('paint-status-text');
  const figureEl = document.getElementById('slide-figure');

  function currentPct() {
    const ratio = Math.min(1, coveredCells.size / (totalCells * REQUIRED_RATIO));
    return Math.round(ratio * 100);
  }

  function refreshMeterUI(customStatus = null) {
    const pct = currentPct();
    if (pct > 0) {
      if (paintBarEl) paintBarEl.classList.add('active-paint');
      if (barWrapEl) barWrapEl.classList.add('show');
      if (pctEl) { pctEl.style.display = 'inline'; pctEl.style.color = '#e88080'; pctEl.textContent = `遮断率: ${pct}%`; }
      if (statusTextEl) { statusTextEl.style.color = '#e88080'; statusTextEl.textContent = customStatus || '被験体Kの顔面領域を遮断中…'; }
      if (barEl) barEl.style.width = `${pct}%`;
    }
    updateHeartbeatIntensity(pct / 100);
    if (pct >= 72) setPageShakeLevel(3);
    else if (pct >= 40) setPageShakeLevel(2);
    else if (pct >= 15) setPageShakeLevel(1);
    else setPageShakeLevel(0);
  }

  function showWhisper(text, strong = false) {
    if (!whisperEl) return;
    whisperEl.textContent = text;
    whisperEl.classList.add('show');
    if (figureEl) { figureEl.classList.remove('shake-subtle'); void figureEl.offsetWidth; figureEl.classList.add('shake-subtle'); }
    playSound('eerie');
    triggerResistanceGlitch(strong);
    setTimeout(() => { if (whisperEl) whisperEl.classList.remove('show'); }, 1750);
  }

  function performInkPushback(reasonText) {
    if (state.slideBlackedOut) return;
    const fadeSteps = mild ? 4 : 7;
    const fadeAlpha = mild ? 0.14 : 0.22;
    const eraseRadius = mild ? 68 : 78;
    let step = 0;

    playTinnitus(1.5, 1.1);
    showWhisper(reasonText, true);

    const fadeInterval = setInterval(() => {
      if (state.slideBlackedOut || state.activeDoc !== 'doc05') { clearInterval(fadeInterval); return; }
      ctx.save();
      ctx.globalCompositeOperation = 'destination-out';
      const grad = ctx.createRadialGradient(TARGET_CX, TARGET_CY, 8, TARGET_CX, TARGET_CY, eraseRadius);
      grad.addColorStop(0, `rgba(0, 0, 0, ${fadeAlpha})`);
      grad.addColorStop(0.65, `rgba(0, 0, 0, ${fadeAlpha * 0.55})`);
      grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath(); ctx.arc(TARGET_CX, TARGET_CY, eraseRadius, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      step++;
      if (step >= fadeSteps) clearInterval(fadeInterval);
    }, 65);

    const cellsToRemove = [];
    coveredCells.forEach(key => {
      const [r, c] = key.split('_').map(Number);
      if (r >= 1 && r <= 4 && c >= 1 && c <= 4) cellsToRemove.push(key);
    });
    const removeCount = mild ? Math.floor(cellsToRemove.length * 0.45) : Math.floor(cellsToRemove.length * 0.72);
    for (let i = 0; i < removeCount; i++) coveredCells.delete(cellsToRemove[i]);

    refreshMeterUI('警告：黒インクが押し戻されています――上から強く塗り潰してください！');
  }

  function scheduleIdlePushback() {
    if (idlePushbackTimer) clearTimeout(idlePushbackTimer);
    if (mild || idlePushedBack || state.slideBlackedOut) return;
    const pct = currentPct();
    if (pct >= 28 && pct < 92) {
      idlePushbackTimer = setTimeout(() => {
        if (!painting && !state.slideBlackedOut && state.activeDoc === 'doc05' && !idlePushedBack) {
          idlePushedBack = true;
          performInkPushback('にげないで まだみえてるよ');
        }
      }, 3500);
    }
  }

  function getCoords(e) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) * (canvas.width / rect.width),
      y: (e.clientY - rect.top) * (canvas.height / rect.height)
    };
  }

  function markCoverage(cx, cy, radius) {
    const cellW = (TARGET_X1 - TARGET_X0) / GRID_COLS;
    const cellH = (TARGET_Y1 - TARGET_Y0) / GRID_ROWS;
    for (let r = 0; r < GRID_ROWS; r++) {
      for (let c = 0; c < GRID_COLS; c++) {
        const gx = TARGET_X0 + (c + 0.5) * cellW;
        const gy = TARGET_Y0 + (r + 0.5) * cellH;
        if (Math.hypot(cx - gx, cy - gy) <= radius + 4) coveredCells.add(`${r}_${c}`);
      }
    }
  }

  function drawMarkerStroke(x1, y1, x2, y2) {
    ctx.save();
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(8, 8, 10, 0.94)'; ctx.lineWidth = BRUSH_RADIUS * 2;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.72)'; ctx.lineWidth = BRUSH_RADIUS * 1.4;
    ctx.beginPath();
    ctx.moveTo(x1 + (Math.random() - 0.5) * 4, y1 + (Math.random() - 0.5) * 4);
    ctx.lineTo(x2 + (Math.random() - 0.5) * 4, y2 + (Math.random() - 0.5) * 4);
    ctx.stroke();
    ctx.restore();

    const steps = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 8));
    for (let i = 0; i <= steps; i++) {
      markCoverage(x1 + ((x2 - x1) * i) / steps, y1 + ((y2 - y1) * i) / steps, BRUSH_RADIUS * 0.72);
    }

    const pct = currentPct();
    refreshMeterUI();

    const nowMs = Date.now();
    if (pct >= 40 && nowMs - lastGlitchMs > (mild ? 2200 : 1150) && Math.random() < 0.22) {
      lastGlitchMs = nowMs;
      triggerResistanceGlitch(false);
    }

    if (pct >= 30 && !whispered30) {
      whispered30 = true;
      showWhisper('なにをしてるの', false);
    } else if (pct >= 55 && !pushedBack55) {
      pushedBack55 = true;
      performInkPushback('やめて けさないで');
      return;
    } else if (pct >= 78 && pushedBack55 && !whispered75) {
      whispered75 = true;
      playTinnitus(1.2, 0.9);
      showWhisper('まだ みえてるよ', true);
    }

    if (pct >= 100 && !state.slideBlackedOut) {
      painting = false;
      cleanupPaintEffects();
      state.slideBlackedOut = true;
      try { state.slidePaintDataUrl = canvas.toDataURL('image/png'); } catch (e) {}
      saveState();
      playSound('hit');
      document.getElementById('search-feedback').className = 'search-feedback hit';
      document.getElementById('search-feedback').textContent = '物理遮断を確認：スライド原板上の顔面データが黒塗りされました。';
      renderArchive();
      syncDroneAudio();
    }
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (state.slideBlackedOut) return;
    e.preventDefault();
    if (idlePushbackTimer) { clearTimeout(idlePushbackTimer); idlePushbackTimer = null; }
    canvas.setPointerCapture(e.pointerId);
    painting = true;
    const p = getCoords(e);
    lastX = p.x; lastY = p.y;
    playMarkerScratch();
    drawMarkerStroke(p.x, p.y, p.x + 0.5, p.y + 0.5);
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!painting || state.slideBlackedOut) return;
    e.preventDefault();
    const p = getCoords(e);
    playMarkerScratch();
    drawMarkerStroke(lastX, lastY, p.x, p.y);
    lastX = p.x; lastY = p.y;
  });

  const stopPaint = () => { if (!painting) return; painting = false; scheduleIdlePushback(); };
  canvas.addEventListener('pointerup', stopPaint);
  canvas.addEventListener('pointercancel', stopPaint);

  const clearBtn = document.getElementById('btn-clear-paint');
  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      playSound('click');
      cleanupPaintEffects();
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      coveredCells.clear();
      whispered30 = false; pushedBack55 = false; idlePushedBack = false; whispered75 = false;
      if (paintBarEl) paintBarEl.classList.remove('active-paint');
      if (barWrapEl) barWrapEl.classList.remove('show');
      if (pctEl) { pctEl.style.display = 'none'; pctEl.textContent = '遮断率: 0%'; }
      if (statusTextEl) { statusTextEl.style.color = ''; statusTextEl.textContent = 'CACHE EDIT: 画像上をドラッグ／なぞることで黒インクを上書き可能'; }
      if (barEl) barEl.style.width = '0%';
    });
  }
}

function initPledgeControls() {
  const boxes = document.querySelectorAll('.pledge-cb');
  const execBtn = document.getElementById('btn-execute-seal');
  if (!boxes.length || !execBtn) return;
  boxes.forEach(cb => cb.addEventListener('change', () => {
    playSound('click');
    execBtn.disabled = !Array.from(boxes).every(c => c.checked);
  }));
  execBtn.addEventListener('click', () => executeTrueEnding());
}

function executeTrueEnding() {
  cleanupPaintEffects();
  stopDrone(true);
  const overlay = document.getElementById('flash-overlay');
  const l1 = document.getElementById('flash-line-1');
  const l2 = document.getElementById('flash-line-2');
  overlay.classList.add('active');
  playSound('seal');

  l1.textContent = 'EXECUTING MEMORY SEAL PROTOCOL...';
  l2.textContent = 'スライド原板 [86-11] 顔面データ遮断確認 / 忘却誓約書を受理';

  setTimeout(() => {
    l1.textContent = 'RE-SEALING COMPLETE.';
    l2.textContent = '記憶遮断プロセス完了 — あなたはもう、あの顔を思い出せない';
  }, 1100);

  setTimeout(() => {
    overlay.classList.remove('active');
    state.trueEndReached = true;
    unlockPage('b07', true);
    saveState();
    syncMoodTheme();
    renderStory();
    renderArchive();
    syncDroneAudio();
    if (window.innerWidth <= 960) switchMobileTab('story', false);
    document.getElementById('search-feedback').className = 'search-feedback hit';
    document.getElementById('search-feedback').textContent = '再封印プロトコルが完了しました。「物語進行」を確認してください。';
    setTimeout(() => playNotification('calm'), 650);
  }, 2400);
}

function openDocument(entry, feedbackEl) {
  const doc = DOCUMENTS[entry.id];
  const alreadyUnlocked = state.unlockedDocs.includes(entry.id);
  const shouldZoomScare = (entry.id === 'doc05' && !alreadyUnlocked && !state.slideBlackedOut);
  if (!alreadyUnlocked) state.unlockedDocs.push(entry.id);
  state.activeDoc = entry.id;
  saveState();

  if (entry.id === 'doc06' && !alreadyUnlocked) {
    playCassetteStart();
    feedbackEl.className = 'search-feedback eerie';
    feedbackEl.textContent = `復元完了: [${doc.code}] ${doc.title}`;
  } else if (entry.id === 'doc05' && !alreadyUnlocked) {
    playSound('hit');
    feedbackEl.className = 'search-feedback eerie';
    feedbackEl.textContent = `WARNING: [${doc.code}] 未回収スライド原板を展開しました。`;
  } else if ((entry.id === 'doc01d' || entry.id === 'doc01e') && !alreadyUnlocked) {
    playSound('eerie');
    feedbackEl.className = 'search-feedback eerie';
    feedbackEl.textContent = `非公開控えヒット: [${doc.code}] ${doc.title}`;
  } else if (!alreadyUnlocked) {
    playSound('hit');
    feedbackEl.className = 'search-feedback hit';
    feedbackEl.textContent = `資料ヒット: [${doc.code}] ${doc.title}`;
  } else {
    playSound('click');
    if (entry.id === 'doc06') playCassetteStart();
    feedbackEl.className = 'search-feedback hit';
    feedbackEl.textContent = `取得済みの資料 [${doc.code}] を表示しました。`;
  }

  document.getElementById('search-results-box').classList.remove('open');
  closeSearchHistory();
  syncMoodTheme();
  renderArchive();
  syncDroneAudio();

  if (shouldZoomScare) {
    triggerSlideFaceZoom();
  }
}

// ===== 検索処理（履歴記録対応） =====
function executeSearch(rawInput) {
  const inputEl = document.getElementById('search-input');
  const feedback = document.getElementById('search-feedback');
  const srBox = document.getElementById('search-results-box');
  const srList = document.getElementById('sr-list');
  const rawQuery = (rawInput || '').trim();
  const query = normalize(rawQuery);
  srBox.classList.remove('open');
  closeSearchHistory();

  if (!query) {
    feedback.className = 'search-feedback';
    feedback.textContent = '検索語を入力してください。';
    return;
  }

  const matched = SEARCH_INDEX.filter(entry =>
    entry.keywords.some(kw => {
      const nkw = normalize(kw);
      if (nkw === query) return true;
      if (query.length >= 2 && (nkw.includes(query) || query.includes(nkw))) return true;
      return false;
    })
  );

  const available = matched.filter(entry =>
    state.unlockedPages.includes(entry.reqPage) &&
    entry.reqDocs.every(r => state.unlockedDocs.includes(r))
  );
  const locked = matched.filter(entry => !available.includes(entry));

  if (available.length === 1) {
    const code = DOCUMENTS[available[0].id].code;
    recordSearchHistory(rawQuery, 'hit', code);
    openDocument(available[0], feedback);
    if (inputEl) inputEl.value = '';
    return;
  }

  if (available.length > 1) {
    const codes = available.map(e => DOCUMENTS[e.id].code).join(', ');
    recordSearchHistory(rawQuery, 'hit', codes);
    playSound('hit');
    feedback.className = 'search-feedback hit';
    feedback.textContent = `「${rawQuery}」で ${available.length} 件の資料が見つかりました。一覧から選択してください。`;
    document.getElementById('sr-count').textContent = `SEARCH RESULTS: 「${rawQuery}」 (${available.length}件)`;
    srList.innerHTML = '';
    available.forEach(entry => {
      const doc = DOCUMENTS[entry.id];
      const isNew = !state.unlockedDocs.includes(entry.id);
      const item = document.createElement('div');
      item.className = 'sr-item';
      item.innerHTML = `
        <div>
          <div class="sr-item-title">[${doc.code}] ${doc.title}</div>
          <div class="sr-item-meta">${entry.desc}</div>
        </div>
        ${isNew ? '<span class="sr-badge-new">NEW</span>' : '<span class="sr-item-meta">閲覧済</span>'}
      `;
      item.addEventListener('click', () => {
        openDocument(entry, feedback);
        if (inputEl) inputEl.value = '';
      });
      srList.appendChild(item);
    });
    srBox.classList.add('open');
    return;
  }

  if (locked.length > 0) {
    recordSearchHistory(rawQuery, 'locked', '今は閲覧不可');
    playSound('miss');
    feedback.className = 'search-feedback warn';
    feedback.textContent = `「${rawQuery}」に関連する記録がありますが、物語や聞き込みをもう少し進めると閲覧できます。`;
    return;
  }

  const eerie = EERIE_RESPONSES.find(item =>
    item.words.some(w => normalize(w) === query || (query.length >= 2 && query.includes(normalize(w))))
  );
  if (eerie && state.deadEndReached) {
    recordSearchHistory(rawQuery, 'eerie', '該当資料なし');
    playSound('eerie');
    triggerVibrate([60]);
    feedback.className = 'search-feedback eerie';
    feedback.textContent = eerie.msg;
    return;
  }

  recordSearchHistory(rawQuery, 'miss', '該当なし');
  playSound('miss');
  feedback.className = 'search-feedback miss';
  feedback.textContent = `「${rawQuery}」に一致する資料は見つかりませんでした。`;
}

document.getElementById('search-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const inputEl = document.getElementById('search-input');
  executeSearch(inputEl ? inputEl.value : '');
});

// 検索欄を押した・フォーカスしたときに履歴を表示
const searchInputEl = document.getElementById('search-input');
if (searchInputEl) {
  searchInputEl.addEventListener('focus', () => openSearchHistory());
  searchInputEl.addEventListener('click', () => openSearchHistory());
}

const shCloseBtn = document.getElementById('sh-close');
if (shCloseBtn) {
  shCloseBtn.addEventListener('click', () => closeSearchHistory());
}

document.addEventListener('click', (e) => {
  const area = document.querySelector('.search-box-area');
  if (area && !area.contains(e.target)) {
    closeSearchHistory();
  }
});

document.getElementById('sr-close').addEventListener('click', () => {
  document.getElementById('search-results-box').classList.remove('open');
});

document.getElementById('hint-toggle').addEventListener('click', () => {
  playSound('click');
  const body = document.getElementById('hint-body');
  const arrow = document.getElementById('hint-arrow');
  arrow.textContent = body.classList.toggle('open') ? '▲' : '▼';
});

document.getElementById('btn-sound').addEventListener('click', (e) => {
  audioEnabled = !audioEnabled;
  e.target.textContent = audioEnabled ? 'AUDIO: ON' : 'AUDIO: OFF';
  if (!audioEnabled) { stopDrone(true); stopHeartbeatLoop(); }
  else { playSound('click'); syncDroneAudio(); }
});

function updateModeButton() {
  const btn = document.getElementById('btn-mode');
  if (isMildMode()) {
    btn.textContent = '画像: 控えめ版';
    btn.classList.add('mode-mild-btn');
  } else {
    btn.textContent = '画像: リアル版';
    btn.classList.remove('mode-mild-btn');
  }
}

function selectVisualMode(mode) {
  state.visualMode = mode;
  saveState();
  playSound('click');
  document.getElementById('mode-overlay').classList.remove('open');
  updateModeButton();
  syncMoodTheme();
  renderStory();
  renderArchive();
  syncDroneAudio();
}

document.getElementById('btn-mode').addEventListener('click', () => {
  playSound('click');
  state.visualMode = isMildMode() ? 'scary' : 'mild';
  saveState();
  updateModeButton();
  cleanupPaintEffects();
  renderStory();
  renderArchive();
  syncDroneAudio();
  const fb = document.getElementById('search-feedback');
  fb.className = 'search-feedback';
  fb.textContent = isMildMode()
    ? 'VISUAL MODE: 怖さ控えめ版（ゆるめイラスト・マイルド演出）に切り替えました。'
    : 'VISUAL MODE: リアル版（オリジナル・標準ホラー演出）に切り替えました。';
});

document.getElementById('btn-reset').addEventListener('click', () => {
  if (!confirm('物語の進行・聞き込み履歴・資料・検索履歴・黒塗り状態を最初からリセットしますか？')) return;
  cleanupPaintEffects();
  stopDrone(true);
  localStorage.removeItem(STORAGE_KEY);
  state = createDefaultState();
  document.getElementById('search-results-box').classList.remove('open');
  closeSearchHistory();
  document.getElementById('search-feedback').className = 'search-feedback';
  document.getElementById('search-feedback').textContent = 'READY: 検索語を入力してください。';
  updateModeButton();
  syncMoodTheme();
  renderStory();
  renderArchive();
  renderSearchHistory();
  switchMobileTab('story', false);
  document.getElementById('mode-overlay').classList.add('open');
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) { stopDrone(true); stopHeartbeatLoop(); }
  else syncDroneAudio();
});

loadState();
updateModeButton();
syncMoodTheme();
renderStory();
renderArchive();
renderSearchHistory();
switchMobileTab(state.mobileTab || 'story', false);
if (!state.visualMode) {
  document.getElementById('mode-overlay').classList.add('open');
}
