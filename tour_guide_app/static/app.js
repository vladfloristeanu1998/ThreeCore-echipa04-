/* ThreeCore Smart Tour Guide — frontend (no build step, no external libraries).
 *
 * Talks to the FastAPI backend:
 *   GET  /api/config            map size + exhibits
 *   POST /api/chat              conversation (Gemini / offline brain)
 *   GET  /api/robot/events      Server-Sent Events: live pose, arrivals, obstacles
 *   POST /api/robot/navigate | manual | stop | reset_pose
 * Voice: Web Speech API (SpeechRecognition needs HTTPS on phones; speechSynthesis works everywhere).
 */
(() => {
  "use strict";

  // ------------------------------------------------------------------ i18n
  const T = {
    ro: {
      skip: "Sari la conversație", subtitle: "Ghid turistic inteligent", connecting: "Conectare…",
      online: "Conectat", offline: "Fără legătură", settings: "Setări", language: "Limba", profile: "Mod vizitator",
      p_standard: "Standard", p_vi: "Nevăzători", p_kids: "Copii", voice_out: "Citire cu voce",
      idle: "În repaus", moving: "În mișcare", arrived: "Am ajuns", obstacle: "Obstacol", error: "Eroare", stopped: "Oprit",
      rolled: "Răsturnat", rolled_detail: "Pune robotul înapoi pe roți",
      stop: "STOP", map: "Harta muzeului", map_hint: "Atinge un exponat pentru detalii", exhibits: "Exponate",
      manual: "Control manual", pad_note: "Pas: 20 cm / 45°", reset_pose: "Robotul e la start: resetează poziția",
      sim_obstacle: "Simulează obstacol", rot_l: "Rotire stânga", rot_r: "Rotire dreapta", fwd: "Înainte", back: "Înapoi",
      left: "Lateral stânga", right: "Lateral dreapta", chat: "Conversație", speak: "Vorbește", ask: "Întreabă ghidul",
      ask_ph: "Întreabă ghidul…", send: "Trimite", close: "Închide", facts: "Fapte verificate", source: "Sursa",
      ro_only: "Textul verificat este disponibil în limba română.", go_there: "Mergi acolo", listen: "Ascultă",
      ask_more: "Întreabă ghidul", heading_to: "Spre: ", manual_move: "Mișcare manuală: ", gesture: "Gest de salut",
      near: "Lângă: ", position: "Poziție", approx: " (poziție aproximativă)", start: "START",
      welcome: "Bună! Sunt ThreeCore, ghidul tău robot prin patrimoniul Bucovinei. Întreabă-mă despre exponate sau spune-mi unde vrei să mergem.",
      welcome_vi: "Mod pentru nevăzători activat. Voi citi cu voce toate răspunsurile. Apasă butonul microfon din dreapta jos și vorbește.",
      welcome_kids: "Salut, explorator! Eu sunt ThreeCore, robotul ghid. Hai să descoperim împreună comori din Bucovina!",
      mode_now: "Mod: ", lang_now: "Limba: română",
      net_error: "Nu am putut contacta serverul. Verifică rețeaua Wi-Fi.", busy: "Robotul este ocupat acum. Încearcă în câteva secunde.",
      going_to: "Pornim spre: ", already: "Suntem deja aici.", replay: "Ascultă", offline_mode: "mod offline",
      mic_https: "Pentru comenzi vocale deschide versiunea securizată: ", mic_https_none: "Comenzile vocale cer o conexiune HTTPS.",
      mic_unsupported: "Browserul tău nu suportă recunoașterea vocală. Folosește Google Chrome sau scrie întrebarea.",
      mic_denied: "Accesul la microfon a fost refuzat. Permite microfonul din setările browserului.",
      mic_nospeech: "Nu te-am auzit. Mai încearcă.", listening: "Te ascult…",
      pose_reset: "Poziția a fost resetată la start.", stop_sent: "Comanda STOP a fost trimisă.",
      tell_me: "Povestește-mi despre ", go_to_chip: "Du-mă la ", what_chip: "Ce exponate ai?",
      turn_chip: "Rotește-te la stânga", obstacle_armed: "Următoarea deplasare înainte va întâlni un obstacol.",
      actions: { FWD: "înainte", BACK: "înapoi", LEFT: "lateral stânga", RIGHT: "lateral dreapta", ROT_L: "rotire stânga", ROT_R: "rotire dreapta" },
      profiles: { standard: "Standard", visually_impaired: "Nevăzători", kids: "Copii" },
    },
    en: {
      skip: "Skip to conversation", subtitle: "Smart tour guide", connecting: "Connecting…",
      online: "Connected", offline: "Disconnected", settings: "Settings", language: "Language", profile: "Visitor mode",
      p_standard: "Standard", p_vi: "Low vision", p_kids: "Kids", voice_out: "Read aloud",
      idle: "Idle", moving: "Moving", arrived: "Arrived", obstacle: "Obstacle", error: "Error", stopped: "Stopped",
      rolled: "Tipped over", rolled_detail: "Put the robot back on its wheels",
      stop: "STOP", map: "Museum map", map_hint: "Tap an exhibit for details", exhibits: "Exhibits",
      manual: "Manual control", pad_note: "Step: 20 cm / 45°", reset_pose: "Robot is at start: reset position",
      sim_obstacle: "Simulate obstacle", rot_l: "Rotate left", rot_r: "Rotate right", fwd: "Forward", back: "Backward",
      left: "Strafe left", right: "Strafe right", chat: "Conversation", speak: "Speak", ask: "Ask the guide",
      ask_ph: "Ask the guide…", send: "Send", close: "Close", facts: "Verified facts", source: "Source",
      ro_only: "The verified text is available in Romanian.", go_there: "Go there", listen: "Listen",
      ask_more: "Ask the guide", heading_to: "To: ", manual_move: "Manual move: ", gesture: "Greeting gesture",
      near: "Next to: ", position: "Position", approx: " (approximate position)", start: "START",
      welcome: "Hello! I am ThreeCore, your robot guide to the heritage of Bukovina. Ask me about the exhibits or tell me where you would like to go.",
      welcome_vi: "Blind and low-vision mode is on. I will read every answer aloud. Press the microphone button at the bottom right and speak.",
      welcome_kids: "Hi, explorer! I am ThreeCore, the robot guide. Let's discover the treasures of Bukovina together!",
      mode_now: "Mode: ", lang_now: "Language: English",
      net_error: "Could not reach the server. Check the Wi-Fi network.", busy: "The robot is busy right now. Try again in a few seconds.",
      going_to: "Heading to: ", already: "We are already here.", replay: "Listen", offline_mode: "offline mode",
      mic_https: "For voice commands open the secure version: ", mic_https_none: "Voice commands need an HTTPS connection.",
      mic_unsupported: "Your browser does not support speech recognition. Use Google Chrome or type your question.",
      mic_denied: "Microphone access was denied. Allow the microphone in the browser settings.",
      mic_nospeech: "I did not hear you. Please try again.", listening: "Listening…",
      pose_reset: "Position reset to the start point.", stop_sent: "STOP command sent.",
      tell_me: "Tell me about ", go_to_chip: "Take me to ", what_chip: "What exhibits do you have?",
      turn_chip: "Turn left", obstacle_armed: "The next forward move will hit an obstacle.",
      actions: { FWD: "forward", BACK: "backward", LEFT: "strafe left", RIGHT: "strafe right", ROT_L: "rotate left", ROT_R: "rotate right" },
      profiles: { standard: "Standard", visually_impaired: "Low vision", kids: "Kids" },
    },
  };

  // ----------------------------------------------------------------- state
  const store = {
    get(k, d) { try { const v = localStorage.getItem("tc_" + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem("tc_" + k, JSON.stringify(v)); } catch { /* private mode */ } },
  };

  const state = {
    lang: store.get("lang", (navigator.language || "ro").toLowerCase().startsWith("ro") ? "ro" : "en"),
    profile: store.get("profile", "standard"),
    autoSpeak: store.get("autoSpeak", true),
    sessionId: store.get("sessionId", null),
    config: null,
    exhibits: [],
    exhibitCache: new Map(),
    robot: null,
    pose: { x_cm: 0, y_cm: 0, heading_deg: 0 },
    trail: [],
    myPlan: null,          // {kind, target, until} for plans started from THIS phone
    transientBadge: null,  // {cls, label, until}
    urls: null,
    sending: false,
    openExhibitId: null,
  };
  if (!["ro", "en"].includes(state.lang)) state.lang = "ro";
  if (!["standard", "visually_impaired", "kids"].includes(state.profile)) state.profile = "standard";

  const t = (key) => (T[state.lang] && T[state.lang][key]) ?? T.ro[key] ?? key;
  const $ = (sel) => document.querySelector(sel);
  const el = (tag, props = {}, ...children) => {
    const node = document.createElement(tag);
    Object.entries(props).forEach(([k, v]) => {
      if (k === "class") node.className = v;
      else if (k === "dataset") Object.assign(node.dataset, v);
      else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
      else if (v !== undefined && v !== null) node.setAttribute(k, v);
    });
    children.flat().forEach((c) => c != null && node.append(c));
    return node;
  };
  const SVG_NS = "http://www.w3.org/2000/svg";
  const svg = (tag, attrs = {}) => {
    const node = document.createElementNS(SVG_NS, tag);
    Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v));
    return node;
  };

  // ------------------------------------------------------------------- api
  async function api(path, { method = "GET", body } = {}) {
    const res = await fetch(path, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    let data = null;
    try { data = await res.json(); } catch { /* empty body */ }
    return { ok: res.ok, status: res.status, data };
  }

  // ------------------------------------------------------------------ i18n apply
  function applyI18n() {
    document.documentElement.lang = state.lang;
    document.querySelectorAll("[data-i18n]").forEach((n) => { n.textContent = t(n.dataset.i18n); });
    document.querySelectorAll("[data-i18n-ph]").forEach((n) => { n.placeholder = t(n.dataset.i18nPh); });
    document.querySelectorAll("[data-i18n-aria]").forEach((n) => { n.setAttribute("aria-label", t(n.dataset.i18nAria)); });
    document.querySelectorAll("[data-i18n-title]").forEach((n) => { n.title = t(n.dataset.i18nTitle); });
    if (state.config) $("#museum-name").textContent = state.config.museum;
    renderChips();
    renderExhibitList();
    renderStatus();
    updateConn();
  }

  function setRadio(groupSel, attr, value) {
    document.querySelectorAll(`${groupSel} [data-${attr}]`).forEach((b) => {
      b.setAttribute("aria-checked", String(b.dataset[attr] === value));
    });
  }

  function setLang(lang, announce = true) {
    state.lang = lang; store.set("lang", lang);
    setRadio("#lang-switch", "lang", lang);
    applyI18n();
    if (announce) addSystem(t("lang_now"));
  }

  function setProfile(profile, announce = true) {
    state.profile = profile; store.set("profile", profile);
    setRadio("#profile-switch", "profile", profile);
    document.body.className = `profile-${profile}`;
    if (profile === "visually_impaired") setAutoSpeak(true);
    if (announce) {
      const text = profile === "visually_impaired" ? t("welcome_vi") : profile === "kids" ? t("welcome_kids") : t("mode_now") + T[state.lang].profiles[profile];
      if (profile === "standard") addSystem(text); else addBot(text, {});
      if (profile !== "standard") speak(text);
    }
    if (state.openExhibitId) fillSheet(state.openExhibitId);
  }

  function setAutoSpeak(on) {
    state.autoSpeak = on; store.set("autoSpeak", on);
    $("#speak-toggle").setAttribute("aria-pressed", String(on));
    if (!on && "speechSynthesis" in window) speechSynthesis.cancel();
  }

  // ----------------------------------------------------------------- toasts
  function toast(text, { warn = false, link = null, ms = 4500 } = {}) {
    const node = el("div", { class: "toast" + (warn ? " warn" : ""), role: "status" }, text);
    if (link) node.append(" ", el("a", { href: link }, link));
    $("#toasts").append(node);
    setTimeout(() => node.remove(), link ? ms * 2 : ms);
  }

  // ------------------------------------------------------------------ chat UI
  const messages = () => $("#messages");
  function scrollChat() { const m = messages(); m.scrollTop = m.scrollHeight; }

  function addUser(text) {
    messages().append(el("li", { class: "msg user" }, text));
    scrollChat();
  }

  function addBot(text, { source, lang } = {}) {
    const meta = el("div", { class: "meta" },
      el("button", { type: "button", onclick: () => speak(text, { force: true, lang }) }, "🔊 " + t("replay")),
      source === "offline" ? el("span", {}, "· " + t("offline_mode")) : null);
    messages().append(el("li", { class: "msg bot" }, el("span", {}, text), meta));
    scrollChat();
  }

  function addSystem(text, { warn = false, link = null } = {}) {
    const li = el("li", { class: "msg system" + (warn ? " warn" : "") }, text);
    if (link) li.append(" ", el("a", { href: link }, link));
    messages().append(li);
    scrollChat();
  }

  function showTyping() {
    const li = el("li", { class: "msg bot typing", "aria-label": "…" }, el("span"), el("span"), el("span"));
    messages().append(li); scrollChat();
    return () => li.remove();
  }

  function renderChips() {
    const box = $("#chips");
    box.replaceChildren();
    const chips = [t("what_chip")];
    state.exhibits.forEach((e, i) => {
      chips.push((i % 2 === 0 ? t("go_to_chip") : t("tell_me")) + shortName(e.name));
    });
    chips.push(t("turn_chip"));
    chips.forEach((c) => box.append(el("button", { type: "button", onclick: () => sendMessage(c) }, c)));
  }

  async function sendMessage(text) {
    text = (text || "").trim();
    if (!text || state.sending) return;
    state.sending = true;
    $("#send-btn").disabled = true;
    stopSpeaking();
    addUser(text);
    const done = showTyping();
    try {
      const { ok, status, data } = await api("/api/chat", {
        method: "POST",
        body: { message: text, session_id: state.sessionId, profile: state.profile, language: state.lang },
      });
      done();
      if (!ok || !data) { addSystem(status === 422 ? "⚠" : t("net_error"), { warn: true }); return; }
      if (data.session_id) { state.sessionId = data.session_id; store.set("sessionId", data.session_id); }
      addBot(data.reply_text, { source: data.source });
      speak(data.reply_text);
      if (data.action_status === "accepted" && data.plan) markMyPlan(data.plan);
      // The SSE stream is the source of truth; an HTTP reply can be older than the last event.
      if (data.robot_state && !connected) applyState(data.robot_state);
    } catch (err) {
      done();
      addSystem(t("net_error"), { warn: true });
    } finally {
      state.sending = false;
      $("#send-btn").disabled = false;
    }
  }

  function markMyPlan(plan) {
    state.myPlan = { kind: plan.kind, target: plan.target_exhibit_id, until: Date.now() + (plan.estimated_ms || 0) + 20000 };
  }
  const isMine = () => state.myPlan && state.myPlan.until > Date.now();

  // ------------------------------------------------------------------ speech out
  let voices = [];
  function loadVoices() { if ("speechSynthesis" in window) voices = speechSynthesis.getVoices(); }
  if ("speechSynthesis" in window) {
    loadVoices();
    speechSynthesis.addEventListener?.("voiceschanged", loadVoices);
  }

  function pickVoice(lang) {
    const want = lang === "ro" ? "ro" : "en";
    const matches = voices.filter((v) => (v.lang || "").toLowerCase().replace("_", "-").startsWith(want));
    return matches.find((v) => /google|natural|neural|enhanced/i.test(v.name)) || matches[0] || null;
  }

  function splitForSpeech(text) {
    const sentences = text.replace(/\s+/g, " ").match(/[^.!?…]+[.!?…]*\s*/g) || [text];
    const chunks = [];
    sentences.forEach((s) => {
      while (s.length > 220) {
        const cut = Math.max(s.lastIndexOf(",", 220), s.lastIndexOf(" ", 220), 120);
        chunks.push(s.slice(0, cut + 1)); s = s.slice(cut + 1);
      }
      if (s.trim()) chunks.push(s);
    });
    return chunks;
  }

  function speak(text, { force = false, lang = null } = {}) {
    if (!("speechSynthesis" in window) || !text) return;
    if (!state.autoSpeak && !force) return;
    const l = lang || state.lang;
    speechSynthesis.cancel();
    const voice = pickVoice(l);
    splitForSpeech(text).forEach((chunk) => {
      const u = new SpeechSynthesisUtterance(chunk);
      u.lang = l === "ro" ? "ro-RO" : "en-US";
      if (voice) u.voice = voice;
      u.rate = state.profile === "visually_impaired" ? 0.95 : 1.0;
      u.pitch = state.profile === "kids" ? 1.2 : 1.0;
      speechSynthesis.speak(u);
    });
  }
  function stopSpeaking() { if ("speechSynthesis" in window) speechSynthesis.cancel(); }

  // Mobile browsers only allow speech after a user gesture: unlock on first touch.
  let audioUnlocked = false;
  document.addEventListener("pointerdown", () => {
    if (audioUnlocked || !("speechSynthesis" in window)) return;
    audioUnlocked = true;
    const u = new SpeechSynthesisUtterance(" "); u.volume = 0; speechSynthesis.speak(u);
  }, { once: false, capture: true });

  // ------------------------------------------------------------------- speech in
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let recognizer = null;
  let listening = false;
  const micAvailable = () => Boolean(SR) && window.isSecureContext;

  function updateMic() {
    const b = $("#mic-btn");
    b.classList.toggle("listening", listening);
    b.classList.toggle("unavailable", !micAvailable());
    b.setAttribute("aria-pressed", String(listening));
  }

  async function httpsUrl() {
    if (!state.urls) {
      const { data } = await api("/api/urls").catch(() => ({ data: null }));
      state.urls = data;
    }
    return state.urls && state.urls.https && state.urls.https[0];
  }

  async function explainMic() {
    if (!window.isSecureContext) {
      const url = await httpsUrl();
      if (url) toast(t("mic_https"), { link: url }); else toast(t("mic_https_none"), { warn: true });
    } else {
      toast(t("mic_unsupported"), { warn: true });
    }
  }

  function toggleMic() {
    if (!micAvailable()) { explainMic(); return; }
    if (listening) { recognizer && recognizer.stop(); return; }
    stopSpeaking();
    recognizer = new SR();
    recognizer.lang = state.lang === "ro" ? "ro-RO" : "en-US";
    recognizer.interimResults = true;
    recognizer.continuous = false;
    recognizer.maxAlternatives = 1;
    const input = $("#chat-input");
    let finalText = "";
    recognizer.onstart = () => { listening = true; updateMic(); input.placeholder = t("listening"); };
    recognizer.onresult = (ev) => {
      let interim = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const r = ev.results[i];
        if (r.isFinal) finalText += r[0].transcript; else interim += r[0].transcript;
      }
      input.value = (finalText + interim).trim();
    };
    recognizer.onerror = (ev) => {
      if (ev.error === "not-allowed" || ev.error === "service-not-allowed") toast(t("mic_denied"), { warn: true });
      else if (ev.error === "no-speech") toast(t("mic_nospeech"));
      else if (ev.error !== "aborted") toast(`🎤 ${ev.error}`, { warn: true });
    };
    recognizer.onend = () => {
      listening = false; updateMic();
      input.placeholder = t("ask_ph");
      const text = (finalText || input.value).trim();
      if (text) { input.value = ""; sendMessage(text); }
    };
    try { recognizer.start(); } catch (err) { toast(String(err), { warn: true }); }
  }

  // ---------------------------------------------------------------------- map
  const PAD = 16;
  const ROBOT_R = 7;
  const mapRefs = {};

  function shortName(name) {
    const s = (name || "").replace(/\s*\(.*?\)\s*/g, " ").trim();
    return s.length > 34 ? s.slice(0, 32) + "…" : s;
  }

  function renderMap() {
    const { width_cm: W, height_cm: H } = state.config.map;
    const map = $("#map");
    map.replaceChildren();
    map.setAttribute("viewBox", `${-PAD} ${-PAD} ${W + 2 * PAD} ${H + 2 * PAD}`);
    map.setAttribute("preserveAspectRatio", "xMidYMid meet");
    const Y = (y) => H - y;
    mapRefs.Y = Y;

    map.append(svg("rect", { class: "floor", x: 0, y: 0, width: W, height: H, rx: 2 }));
    const grid = svg("g", { "aria-hidden": "true" });
    for (let x = 25; x < W; x += 25) grid.append(svg("line", { class: "grid", x1: x, y1: 0, x2: x, y2: H }));
    for (let y = 25; y < H; y += 25) grid.append(svg("line", { class: "grid", x1: 0, y1: Y(y), x2: W, y2: Y(y) }));
    const lbl = (x, y, text, anchor = "middle") => {
      const n = svg("text", { class: "axis-label", x, y, "text-anchor": anchor }); n.textContent = text; return n;
    };
    grid.append(lbl(W / 2, H + 8, `${W} cm`), lbl(-4, H / 2, `${H} cm`, "end"));
    map.append(grid);

    const sp = state.config.start_pose;
    map.append(svg("circle", { class: "start", cx: sp.x_cm, cy: Y(sp.y_cm), r: ROBOT_R + 3 }));
    const st = svg("text", { class: "start-label", x: sp.x_cm + ROBOT_R + 5, y: Y(sp.y_cm) - 2 }); st.textContent = t("start");
    map.append(st);

    mapRefs.trail = svg("polyline", { class: "trail", points: "" });
    mapRefs.route = svg("polyline", { class: "route", points: "" });
    map.append(mapRefs.trail, mapRefs.route);

    mapRefs.exhibits = new Map();
    state.exhibits.forEach((e, i) => {
      const g = svg("g", { class: "exhibit", tabindex: "0", role: "button", "aria-label": `${i + 1}. ${e.name}` });
      const cx = e.x_cm, cy = Y(e.y_cm);
      g.append(svg("circle", { class: "halo", cx, cy, r: 11 }), svg("circle", { class: "core", cx, cy, r: 5 }));
      const num = svg("text", { class: "num", x: cx, y: cy }); num.textContent = String(i + 1); g.append(num);
      // Names are listed under the map (numbered); on a 1x1.5 m floor text labels would overlap.
      const title = svg("title"); title.textContent = `${i + 1}. ${e.name}`; g.append(title);
      g.addEventListener("click", () => openExhibit(e.id));
      g.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); openExhibit(e.id); } });
      map.append(g);
      mapRefs.exhibits.set(e.id, g);
    });

    const robot = svg("g", { class: "robot", "aria-hidden": "true" });
    robot.append(
      svg("circle", { class: "body", cx: 0, cy: 0, r: ROBOT_R }),
      svg("path", { class: "nose", d: `M0 ${-ROBOT_R - 4} L4 ${-ROBOT_R + 2} L-4 ${-ROBOT_R + 2} Z` }),
    );
    map.append(robot);
    mapRefs.robot = robot;
    drawRobot(state.pose);
  }

  function drawRobot(pose, { addTrail = true } = {}) {
    if (!mapRefs.robot) return;
    state.pose = pose;
    mapRefs.robot.setAttribute("transform", `translate(${pose.x_cm} ${mapRefs.Y(pose.y_cm)}) rotate(${-pose.heading_deg})`);
    if (addTrail) {
      const last = state.trail[state.trail.length - 1];
      if (!last || Math.hypot(last[0] - pose.x_cm, last[1] - pose.y_cm) > 0.8) {
        state.trail.push([pose.x_cm, pose.y_cm]);
        if (state.trail.length > 400) state.trail.shift();
        mapRefs.trail.setAttribute("points", state.trail.map(([x, y]) => `${x},${mapRefs.Y(y)}`).join(" "));
      }
    }
  }

  function drawRoute(targetId) {
    if (!mapRefs.route) return;
    mapRefs.exhibits.forEach((g, id) => g.classList.toggle("target", id === targetId));
    const e = state.exhibits.find((x) => x.id === targetId);
    if (!e) { mapRefs.route.setAttribute("points", ""); return; }
    const p = state.pose, Y = mapRefs.Y;
    // Same order as the backend planner: along Y first, then strafe along X.
    mapRefs.route.setAttribute("points", `${p.x_cm},${Y(p.y_cm)} ${p.x_cm},${Y(e.y_cm)} ${e.x_cm},${Y(e.y_cm)}`);
  }

  function renderExhibitList() {
    const box = $("#exhibit-list");
    box.replaceChildren();
    state.exhibits.forEach((e, i) => {
      box.append(el("button", { type: "button", onclick: () => openExhibit(e.id) },
        el("span", { class: "n", "aria-hidden": "true" }, String(i + 1)), el("span", { class: "t" }, e.name)));
    });
  }

  // -------------------------------------------------------------- robot status
  function exhibitName(id) { const e = state.exhibits.find((x) => x.id === id); return e ? shortName(e.name) : id; }

  function nearestExhibit(pose) {
    let best = null, dist = Infinity;
    state.exhibits.forEach((e) => {
      const d = Math.hypot(e.x_cm - pose.x_cm, e.y_cm - pose.y_cm);
      if (d < dist) { dist = d; best = e; }
    });
    return dist <= 10 ? best : null;
  }

  function applyState(s) {
    if (!s) return;
    state.robot = s;
    if (s.pose) drawRobot(s.pose);
    mapRefs.robot && mapRefs.robot.classList.toggle("uncertain", s.pose_confident === false);
    if (!s.is_moving) drawRoute(null);
    renderStatus();
  }

  function setTransient(cls, label, ms = 6000) {
    state.transientBadge = { cls, label, until: Date.now() + ms };
    setTimeout(renderStatus, ms + 50);
    renderStatus();
  }

  function renderStatus() {
    const s = state.robot;
    const badge = $("#robot-badge"), text = $("#robot-status-text");
    if (!s) { badge.textContent = t("connecting"); text.textContent = ""; return; }
    if (s.rolled_over) {                       // tilt switch: overrides everything else
      badge.className = "badge error";
      badge.textContent = t("rolled");
      text.textContent = t("rolled_detail");
      mapRefs.robot && mapRefs.robot.classList.add("alert");
      return;
    }
    let cls = "", label = t("idle"), detail = "";
    if (s.is_moving) {
      cls = "moving"; label = t("moving");
      if (s.current_kind === "navigate") detail = t("heading_to") + exhibitName(s.target_exhibit_id);
      else if (s.current_kind === "manual") detail = t("manual_move") + (T[state.lang].actions[s.current_action] || "");
      else if ((s.current_kind || "").startsWith("gesture")) detail = t("gesture");
    } else {
      const tb = state.transientBadge;
      if (tb && tb.until > Date.now()) { cls = tb.cls; label = tb.label; }
      const near = nearestExhibit(s.pose || state.pose);
      detail = near ? t("near") + shortName(near.name)
        : `${t("position")}: x ${Math.round(s.pose.x_cm)} · y ${Math.round(s.pose.y_cm)} cm`;
    }
    if (s.pose_confident === false) detail += t("approx");
    badge.className = "badge " + cls;
    badge.textContent = label;
    text.textContent = detail;
    mapRefs.robot && mapRefs.robot.classList.toggle("alert", cls === "obstacle" || cls === "error");
  }

  // ------------------------------------------------------------------- events
  let source = null;
  let connected = false;
  function updateConn() {
    const c = $("#conn");
    c.classList.toggle("online", connected);
    c.classList.toggle("offline", !connected && source !== null);
    c.querySelector(".conn-label").textContent = connected ? t("online") : (source ? t("offline") : t("connecting"));
  }

  function connectEvents() {
    source = new EventSource("/api/robot/events");
    source.onopen = () => { connected = true; updateConn(); };
    source.onerror = () => { connected = false; updateConn(); };
    source.onmessage = (msg) => {
      let ev; try { ev = JSON.parse(msg.data); } catch { return; }
      handleEvent(ev);
    };
  }

  function handleEvent(ev) {
    const local = (m) => (m && (m[state.lang] || m.ro)) || "";
    switch (ev.type) {
      case "progress":
        if (ev.estimated_pose) drawRobot(ev.estimated_pose);
        if (ev.state) { state.robot = ev.state; renderStatus(); }
        return;
      case "plan_started":
        applyState(ev.state);
        if (ev.plan && ev.plan.target_exhibit_id) drawRoute(ev.plan.target_exhibit_id);
        return;
      case "arrived": {
        const mine = isMine(); state.myPlan = null;
        applyState(ev.state); setTransient("arrived", t("arrived"));
        const text = local(ev.message);
        if (mine) { addSystem("✓ " + text); speak(text); } else toast(text);
        return;
      }
      case "obstacle": {
        const mine = isMine(); state.myPlan = null;
        applyState(ev.state); setTransient("obstacle", t("obstacle"), 10000);
        const text = local(ev.message);
        toast(text, { warn: true });
        if (mine) { addSystem("⚠ " + text, { warn: true }); speak(text, { force: state.profile === "visually_impaired" }); }
        return;
      }
      case "error": {
        const mine = isMine(); state.myPlan = null;
        applyState(ev.state); setTransient("error", t("error"), 10000);
        const text = local(ev.message);
        toast(text, { warn: true });
        if (mine) addSystem("⚠ " + text, { warn: true });
        return;
      }
      case "plan_finished":
        if (ev.outcome === "stopped") setTransient("", t("stopped"), 4000);
        state.myPlan = null;
        applyState(ev.state);
        return;
      case "rollover": {                       // every phone: the robot tipped over
        applyState(ev.state);
        const text = local(ev.message);
        toast(text, { warn: true, ms: 12000 });
        addSystem("⚠ " + text, { warn: true });
        if (state.profile === "visually_impaired") speak(text, { force: true });
        return;
      }
      case "upright": {
        applyState(ev.state);
        const text = local(ev.message);
        toast(text);
        addSystem("✓ " + text);
        if (state.profile === "visually_impaired") speak(text, { force: true });
        return;
      }
      case "pose_reset":
        state.trail = []; mapRefs.trail && mapRefs.trail.setAttribute("points", "");
        applyState(ev.state);
        return;
      default: // hello, segment_started, stop_requested
        applyState(ev.state);
    }
  }

  // ------------------------------------------------------------------ robot actions
  async function robotCall(path, body, { okMsg } = {}) {
    try {
      const { ok, status, data } = await api(path, { method: "POST", body: body || {} });
      if (status === 409) {                    // busy, or tipped over (server says which)
        const m = (data && data.message && data.message[state.lang]) || t("busy");
        toast(m, { warn: true }); speak(m); return null;
      }
      if (!ok) { toast(`⚠ ${(data && data.detail) || status}`, { warn: true }); return null; }
      if (data && data.plan) markMyPlan(data.plan);
      if (data && data.robot_state && !connected) applyState(data.robot_state);
      if (okMsg) toast(okMsg);
      return data;
    } catch {
      toast(t("net_error"), { warn: true });
      return null;
    }
  }

  async function stopRobot() {
    stopSpeaking();
    await robotCall("/api/robot/stop", {}, { okMsg: t("stop_sent") });
  }

  async function navigateTo(id) {
    const data = await robotCall("/api/robot/navigate", { exhibit_id: id });
    if (!data) return;
    if (data.already_there) { toast(t("already")); speak(t("already")); }
    else { const m = t("going_to") + exhibitName(id); toast(m); speak(m); }
  }

  // -------------------------------------------------------------------- sheet
  async function getExhibit(id) {
    if (!state.exhibitCache.has(id)) {
      const { ok, data } = await api(`/api/exhibits/${encodeURIComponent(id)}`);
      if (!ok) throw new Error("exhibit");
      state.exhibitCache.set(id, data);
    }
    return state.exhibitCache.get(id);
  }

  function describe(ex) {
    if (state.profile === "visually_impaired" && ex.descriere_nevazatori) return ex.descriere_nevazatori;
    if (state.profile === "kids" && ex.descriere_copii) return ex.descriere_copii;
    return ex.descriere_vizitator;
  }

  async function fillSheet(id) {
    const ex = await getExhibit(id);
    $("#sheet-cat").textContent = ex.categorie || "";
    $("#sheet-title").textContent = ex.nume;
    $("#sheet-desc").textContent = describe(ex);
    $("#sheet-facts").replaceChildren(...(ex.fapte_verificate || []).map((f) => el("li", {}, f)));
    $("#sheet-src").textContent = ex.sursa_oficiala || "—";
    $("#sheet-lang-note").hidden = state.lang === "ro";
    return ex;
  }

  async function openExhibit(id) {
    try {
      const ex = await fillSheet(id);
      state.openExhibitId = id;
      const dlg = $("#exhibit-sheet");
      if (!dlg.open) {
        if (typeof dlg.showModal === "function") dlg.showModal(); else dlg.setAttribute("open", "");
      }
      if (state.profile === "visually_impaired") speak(ex.nume + ". " + describe(ex), { force: true, lang: "ro" });
    } catch {
      toast(t("net_error"), { warn: true });
    }
  }

  function closeSheet() {
    const d = $("#exhibit-sheet");
    if (d.open) { if (typeof d.close === "function") d.close(); else d.removeAttribute("open"); }
    state.openExhibitId = null;
  }

  // ------------------------------------------------------------------- wiring
  function wire() {
    $("#lang-switch").addEventListener("click", (e) => { const b = e.target.closest("[data-lang]"); if (b) setLang(b.dataset.lang); });
    $("#profile-switch").addEventListener("click", (e) => { const b = e.target.closest("[data-profile]"); if (b) setProfile(b.dataset.profile); });
    $("#speak-toggle").addEventListener("click", () => setAutoSpeak(!state.autoSpeak));
    $("#stop-btn").addEventListener("click", stopRobot);
    $("#mic-btn").addEventListener("click", toggleMic);
    $("#composer").addEventListener("submit", (e) => {
      e.preventDefault();
      const input = $("#chat-input");
      const text = input.value; input.value = "";
      sendMessage(text);
    });
    document.querySelector(".pad").addEventListener("click", (e) => {
      const b = e.target.closest("[data-move]"); if (!b) return;
      if (b.dataset.move === "STOP") { stopRobot(); return; }
      robotCall("/api/robot/manual", { action: b.dataset.move, amount: Number(b.dataset.amount) });
    });
    $("#reset-pose").addEventListener("click", () => robotCall("/api/robot/reset_pose", {}, { okMsg: t("pose_reset") }));
    $("#sim-obstacle").addEventListener("click", async () => {
      const { ok } = await api("/api/sim/obstacle", { method: "POST" }).catch(() => ({ ok: false }));
      if (ok) toast(t("obstacle_armed"));
    });
    $("#sheet-go").addEventListener("click", () => { const id = state.openExhibitId; closeSheet(); if (id) navigateTo(id); });
    $("#sheet-listen").addEventListener("click", async () => {
      const id = state.openExhibitId; if (!id) return;
      const ex = await getExhibit(id);
      speak(ex.nume + ". " + describe(ex), { force: true, lang: "ro" });
    });
    $("#sheet-ask").addEventListener("click", () => {
      const id = state.openExhibitId; closeSheet();
      if (id) sendMessage(t("tell_me") + exhibitName(id));
    });
    $("#exhibit-sheet").addEventListener("close", () => { state.openExhibitId = null; });
    $("#exhibit-sheet").addEventListener("click", (e) => { if (e.target.id === "exhibit-sheet") closeSheet(); }); // backdrop
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") stopSpeaking(); });
  }

  async function init() {
    wire();
    setRadio("#lang-switch", "lang", state.lang);
    setRadio("#profile-switch", "profile", state.profile);
    document.body.className = `profile-${state.profile}`;
    setAutoSpeak(state.profile === "visually_impaired" ? true : state.autoSpeak);
    updateMic();

    try {
      const { ok, data } = await api("/api/config");
      if (!ok) throw new Error("config");
      state.config = data;
      state.exhibits = data.exhibits || [];
      state.pose = data.start_pose;
      $("#sim-obstacle").hidden = !data.simulate_robot;
      renderMap();
    } catch {
      addSystem(t("net_error"), { warn: true });
    }
    applyI18n();

    const welcome = state.profile === "visually_impaired" ? t("welcome_vi") : state.profile === "kids" ? t("welcome_kids") : t("welcome");
    addBot(welcome, {});
    if (!window.isSecureContext && SR !== undefined) {
      const url = await httpsUrl();
      if (url) addSystem("🎤 " + t("mic_https"), { link: url });
    }
    connectEvents();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
