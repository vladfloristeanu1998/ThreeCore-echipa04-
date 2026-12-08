/* ThreeCore Smart Tour Guide — frontend (no build step, no external libraries).
 *
 * Talks to the FastAPI backend:
 *   GET  /api/config            map size + exhibits
 *   POST /api/chat              conversation (Gemini / offline brain)
 *   GET  /api/robot/events      Server-Sent Events: live pose, arrivals, obstacles
 *   POST /api/robot/navigate | manual | stop | reset_pose
 *   GET  /api/urls              local LAN HTTP & HTTPS endpoints for mobile QR connect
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
      details_btn: "Fișă exponat",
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
      captions_title: "Subtitrări live",
      captions_idle: "Subtitrările apar automat când robotul vorbește sau când folosești microfonul.",
      captions_speaking: "ThreeCore vorbește",
      captions_listening: "Te ascult (voce)",
      captions_stop: "Oprește vocea",
      guided_tour: "Tur ghidat complet",
      start_tour: "▶ Pornește turul complet",
      return_start: "⌂ Înapoi la START",
      returning_start: "Ne întoarcem la punctul de START…",
      returned_start: "Am ajuns înapoi la START.",
      tour_active_label: "Tur ghidat activ",
      tour_paused_label: "Tur în pauză",
      tour_returning_label: "Întoarcere la START",
      tour_step_of: "Exponat {cur} din {tot}",
      next_exhibit: "Următorul exponat →",
      finish_tour: "✓ Finalizează și întoarce-te la START",
      resume_tour: "Continuă turul →",
      end_tour: "Încheie",
      tour_started: "Începem turul ghidat complet! Mergem spre primul exponat: ",
      tour_via_start: "Ne întoarcem întâi la START, apoi pornim spre primul exponat: ",
      tour_completed: "🎉 Turul ghidat complet s-a încheiat și robotul a revenit la START! Poți pune orice întrebare suplimentară sau poți încerca Quiz-ul muzeului.",
      tour_ended: "Turul ghidat a fost încheiat.",
      explored_count: "Explorate: {cur}/{tot}",
      quiz_btn: "🎯 Quiz",
      quiz_start_cta: "🎯 Pornește Quiz-ul (3 întrebări)",
      quiz_title: "Quiz de patrimoniu",
      quiz_q_of: "Întrebarea {cur} din {tot}",
      quiz_score: "Scor: {score}/{tot}",
      quiz_correct: "✓ Corect! ",
      quiz_wrong: "✗ Nu chiar. ",
      quiz_next: "Următoarea întrebare →",
      quiz_finish: "Vezi rezultatul 🏆",
      quiz_replay: "🔄 Joacă din nou",
      quiz_rank_3: "Maestru al Patrimoniului Bucovinei",
      quiz_rank_2: "Explorator al Muzeului",
      quiz_rank_1: "Ucenic Curios",
      quiz_done_msg: "Ai obținut {score} din {tot} puncte la quiz-ul muzeului! Titlu obținut: {rank}.",
      qr_btn: "📱 Telefon / QR",
      qr_title: "Conectare rapidă de pe telefon",
      qr_sub: "Scanează codul QR cu camera telefonului conectat la același Wi-Fi.",
      qr_https_tab: "🔒 HTTPS (cu microfon)",
      qr_http_tab: "🌐 HTTP (fără microfon)",
      qr_copy: "Copiază",
      qr_copied: "Link-ul a fost copiat!",
      qr_https_tip: "Recomandat pentru comenzi vocale: la prima deschidere apasă «Avansat / Advanced → Continuă» pentru certificatul local.",
      qr_http_warn: "Serverul rulează momentan fără HTTPS: pe telefon va funcționa chat-ul scris, harta și vocea robotului, dar microfonul cere HTTPS.",
      qr_no_url: "Nu s-a detectat o adresă de rețea locală.",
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
      details_btn: "Exhibit card",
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
      captions_title: "Live captions",
      captions_idle: "Captions appear automatically when the robot speaks or when you use the microphone.",
      captions_speaking: "ThreeCore speaking",
      captions_listening: "Listening (voice)",
      captions_stop: "Stop voice",
      guided_tour: "Full guided tour",
      start_tour: "▶ Start full tour",
      return_start: "⌂ Back to START",
      returning_start: "Returning to START point…",
      returned_start: "Back at START.",
      tour_active_label: "Guided tour active",
      tour_paused_label: "Tour paused",
      tour_returning_label: "Returning to START",
      tour_step_of: "Exhibit {cur} of {tot}",
      next_exhibit: "Next exhibit →",
      finish_tour: "✓ Finish & return to START",
      resume_tour: "Resume tour →",
      end_tour: "End",
      tour_started: "Starting the full guided tour! Heading to the first exhibit: ",
      tour_via_start: "Returning to START first, then heading to the first exhibit: ",
      tour_completed: "🎉 Full guided tour completed and the robot is back at START! Feel free to ask any questions or try the Museum Quiz.",
      tour_ended: "Guided tour ended.",
      explored_count: "Explored: {cur}/{tot}",
      quiz_btn: "🎯 Quiz",
      quiz_start_cta: "🎯 Start Museum Quiz (3 questions)",
      quiz_title: "Heritage Quiz",
      quiz_q_of: "Question {cur} of {tot}",
      quiz_score: "Score: {score}/{tot}",
      quiz_correct: "✓ Correct! ",
      quiz_wrong: "✗ Not quite. ",
      quiz_next: "Next question →",
      quiz_finish: "See result 🏆",
      quiz_replay: "🔄 Play again",
      quiz_rank_3: "Bukovina Heritage Master",
      quiz_rank_2: "Museum Explorer",
      quiz_rank_1: "Curious Apprentice",
      quiz_done_msg: "You scored {score} out of {tot} on the museum quiz! Rank earned: {rank}.",
      qr_btn: "📱 Phone / QR",
      qr_title: "Quick connect from your phone",
      qr_sub: "Scan the QR code with your phone camera on the same Wi-Fi network.",
      qr_https_tab: "🔒 HTTPS (with mic)",
      qr_http_tab: "🌐 HTTP (no mic)",
      qr_copy: "Copy",
      qr_copied: "Link copied!",
      qr_https_tip: "Recommended for voice commands: on first open tap «Advanced → Proceed» to accept the local certificate.",
      qr_http_warn: "Server is currently running without HTTPS: chat, map and robot voice work on mobile, but microphone input requires HTTPS.",
      qr_no_url: "No local network address detected.",
      actions: { FWD: "forward", BACK: "backward", LEFT: "strafe left", RIGHT: "strafe right", ROT_L: "rotate left", ROT_R: "rotate right" },
      profiles: { standard: "Standard", visually_impaired: "Low vision", kids: "Kids" },
    },
  };

  // --------------------------------------------------------- Minimal Local QR Code Generator (Byte Mode, ECC-L, Auto v1-v10)
  const QR = (() => {
    const EXP = new Uint8Array(512);
    const LOG = new Uint8Array(256);
    let x = 1;
    for (let i = 0; i < 255; i++) {
      EXP[i] = x;
      LOG[x] = i;
      x = (x << 1) ^ (x & 128 ? 0x11d : 0);
    }
    for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];

    const gfMul = (a, b) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

    function rsGenerator(deg) {
      let poly = [1];
      for (let i = 0; i < deg; i++) {
        const next = new Array(poly.length + 1).fill(0);
        const factor = EXP[i];
        for (let j = 0; j < poly.length; j++) {
          next[j] ^= poly[j];
          next[j + 1] ^= gfMul(poly[j], factor);
        }
        poly = next;
      }
      return poly;
    }

    function rsRemainder(data, ecLen) {
      const gen = rsGenerator(ecLen);
      const res = new Uint8Array(ecLen);
      for (let i = 0; i < data.length; i++) {
        const factor = data[i] ^ res[0];
        res.copyWithin(0, 1);
        res[ecLen - 1] = 0;
        if (factor !== 0) {
          for (let j = 0; j < ecLen; j++) res[j] ^= gfMul(gen[j + 1], factor);
        }
      }
      return res;
    }

    // [version, totalCodewords, ecCodewordsPerBlock, numBlocks, alignCoords]
    const VERSIONS = [
      null,
      [1, 26, 7, 1, []],
      [2, 44, 10, 1, [6, 18]],
      [3, 70, 15, 1, [6, 22]],
      [4, 100, 20, 1, [6, 26]],
      [5, 134, 26, 1, [6, 30]],
      [6, 172, 18, 2, [6, 34]],
      [7, 196, 20, 2, [6, 22, 38]],
      [8, 242, 24, 2, [6, 24, 42]],
      [9, 292, 30, 2, [6, 26, 46]],
      [10, 346, 18, 4, [6, 28, 50]],
    ];

    function encode(text) {
      const bytes = new TextEncoder().encode(text);
      let spec = null;
      for (let v = 1; v < VERSIONS.length; v++) {
        const s = VERSIONS[v];
        const dataCap = s[1] - s[2] * s[3];
        const headerBits = v >= 10 ? 20 : 12;
        if (bytes.length * 8 + headerBits <= dataCap * 8) {
          spec = s;
          break;
        }
      }
      if (!spec) throw new Error("URL too long for QR");
      const [ver, totalCw, ecPerBlock, blocks, align] = spec;
      const dataCw = totalCw - ecPerBlock * blocks;

      const bits = [];
      const pushBits = (val, len) => {
        for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
      };
      pushBits(0b0100, 4); // Byte mode
      pushBits(bytes.length, ver >= 10 ? 16 : 8);
      bytes.forEach((b) => pushBits(b, 8));
      pushBits(0, Math.min(4, dataCw * 8 - bits.length));
      while (bits.length % 8 !== 0) bits.push(0);

      const codewords = [];
      for (let i = 0; i < bits.length; i += 8) {
        let b = 0;
        for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
        codewords.push(b);
      }
      const pads = [0xec, 0x11];
      let pi = 0;
      while (codewords.length < dataCw) codewords.push(pads[pi++ % 2]);

      const shortBlocks = blocks - (dataCw % blocks);
      const shortLen = Math.floor(dataCw / blocks);
      const dataBlocks = [];
      const ecBlocks = [];
      let offset = 0;
      for (let b = 0; b < blocks; b++) {
        const len = shortLen + (b >= shortBlocks ? 1 : 0);
        const slice = codewords.slice(offset, offset + len);
        offset += len;
        dataBlocks.push(slice);
        ecBlocks.push(rsRemainder(slice, ecPerBlock));
      }

      const finalCw = [];
      const maxDataLen = shortLen + (shortBlocks < blocks ? 1 : 0);
      for (let i = 0; i < maxDataLen; i++) {
        for (let b = 0; b < blocks; b++) if (i < dataBlocks[b].length) finalCw.push(dataBlocks[b][i]);
      }
      for (let i = 0; i < ecPerBlock; i++) {
        for (let b = 0; b < blocks; b++) finalCw.push(ecBlocks[b][i]);
      }

      const size = ver * 4 + 17;
      const grid = Array.from({ length: size }, () => new Int8Array(size)); // 0 empty, 1 light, 2 dark
      const fnMask = Array.from({ length: size }, () => new Uint8Array(size));

      const setFn = (r, c, dark) => {
        if (r >= 0 && r < size && c >= 0 && c < size) {
          grid[r][c] = dark ? 2 : 1;
          fnMask[r][c] = 1;
        }
      };

      const drawFinder = (r0, c0) => {
        for (let dr = -1; dr <= 7; dr++) {
          for (let dc = -1; dc <= 7; dc++) {
            const in7 = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
            const dark = in7 && (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
            setFn(r0 + dr, c0 + dc, dark);
          }
        }
      };
      drawFinder(0, 0);
      drawFinder(0, size - 7);
      drawFinder(size - 7, 0);

      for (let i = 8; i < size - 8; i++) {
        setFn(6, i, i % 2 === 0);
        setFn(i, 6, i % 2 === 0);
      }

      for (const r of align) {
        for (const c of align) {
          if (fnMask[r][c]) continue;
          for (let dr = -2; dr <= 2; dr++) {
            for (let dc = -2; dc <= 2; dc++) {
              setFn(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
            }
          }
        }
      }

      // Reserve format info (mask 0 + ECC L => 15-bit format code 0x77c4)
      const fmtBits = 0x77c4;
      for (let i = 0; i < 15; i++) {
        const dark = ((fmtBits >>> i) & 1) === 1;
        if (i < 6) setFn(i, 8, dark);
        else if (i < 8) setFn(i + 1, 8, dark);
        else setFn(size - 15 + i, 8, dark);

        if (i < 8) setFn(8, size - 1 - i, dark);
        else if (i < 9) setFn(8, 15 - i, dark);
        else setFn(8, 14 - i, dark);
      }
      setFn(size - 8, 8, true);

      // Place data bits with mask pattern 0: (r + c) % 2 === 0
      let bitIdx = 0;
      const totalBits = finalCw.length * 8;
      let dir = -1;
      for (let right = size - 1; right >= 1; right -= 2) {
        if (right === 6) right = 5;
        for (let step = 0; step < size; step++) {
          const r = dir === -1 ? size - 1 - step : step;
          for (let dx = 0; dx < 2; dx++) {
            const c = right - dx;
            if (fnMask[r][c]) continue;
            let bit = 0;
            if (bitIdx < totalBits) {
              bit = (finalCw[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
              bitIdx++;
            }
            if ((r + c) % 2 === 0) bit ^= 1;
            grid[r][c] = bit ? 2 : 1;
          }
        }
        dir = -dir;
      }

      return { size, grid };
    }

    function toSvg(text) {
      const { size, grid } = encode(text);
      const pad = 4;
      const dim = size + pad * 2;
      const rects = [];
      for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
          if (grid[r][c] === 2) rects.push(`M${c + pad},${r + pad}h1v1h-1z`);
        }
      }
      const ns = "http://www.w3.org/2000/svg";
      const s = document.createElementNS(ns, "svg");
      s.setAttribute("viewBox", `0 0 ${dim} ${dim}`);
      s.setAttribute("shape-rendering", "crispEdges");
      s.setAttribute("role", "img");
      s.setAttribute("aria-label", text);
      const bg = document.createElementNS(ns, "rect");
      bg.setAttribute("width", String(dim));
      bg.setAttribute("height", String(dim));
      bg.setAttribute("fill", "#ffffff");
      const path = document.createElementNS(ns, "path");
      path.setAttribute("d", rects.join(""));
      path.setAttribute("fill", "#0f172a");
      s.append(bg, path);
      return s;
    }

    return { toSvg };
  })();

  // --------------------------------------------------------- verified heritage quiz
  const QUIZ_QUESTIONS = {
    ro: [
      {
        exhibit_id: "spada_stefan",
        q: "Cum este decorat mânerul spadei de ceremonie a lui Ștefan cel Mare?",
        options: [
          "Îmbrăcat în fir de argint aurit",
          "Sculptat în lemn de stejar",
          "Încrustat cu pietre de chihlimbar",
        ],
        answer: 0,
        explain: "Replica de la sfârșitul secolului al XV-lea are lama din oțel forjat și mânerul îmbrăcat în fir de argint aurit.",
      },
      {
        exhibit_id: "ceramica_marginea",
        q: "Cum se obține culoarea neagră metalizată a ceramicii de Marginea?",
        options: [
          "Prin vopsire cu smalț negru după coacere",
          "Prin ardere reducătoare (înăbușită, fără oxigen)",
          "Prin scufundare în ulei mineral fierbinte",
        ],
        answer: 1,
        explain: "Nu se folosește vopsea: culoarea provine din arderea înăbușită, fără oxigen, în cuptoare tradiționale.",
      },
      {
        exhibit_id: "oua_incondeiate",
        q: "Ce instrument tradițional se folosește la trasarea motivelor cu ceară pe ouăle încondeiate?",
        options: [
          "Chișița",
          "Dalta de lemn",
          "Pensula de păr de cal",
        ],
        answer: 0,
        explain: "În tehnica «închistririi», ceara de albine topită se aplică cu chișița între băile succesive de culoare.",
      },
    ],
    en: [
      {
        exhibit_id: "spada_stefan",
        q: "How is the hilt of Stephen the Great's ceremonial sword decorated?",
        options: [
          "Wrapped in gilded silver wire",
          "Carved from oak wood",
          "Inlaid with amber stones",
        ],
        answer: 0,
        explain: "The late 15th-century replica features a forged steel blade and a hilt wrapped in gilded silver wire.",
      },
      {
        exhibit_id: "ceramica_marginea",
        q: "How is the metallic black color of Marginea pottery achieved?",
        options: [
          "Painted with black glaze after firing",
          "Oxygen-free reduction firing in traditional kilns",
          "Dipped in hot mineral oil",
        ],
        answer: 1,
        explain: "No paint is used: the metallic black finish comes from smothered, oxygen-free reduction firing.",
      },
      {
        exhibit_id: "oua_incondeiate",
        q: "Which traditional tool is used to apply melted beeswax onto Bukovina decorated eggs?",
        options: [
          "The chișița (wax stylus)",
          "A wooden chisel",
          "A horsehair brush",
        ],
        answer: 0,
        explain: "In the «închistrire» resist technique, melted beeswax is drawn with a chișița between dye baths.",
      },
    ],
  };

  // --------------------------------------------------------- exhibit visual media
  const svgCardUri = (svgMarkup) => "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(svgMarkup.trim());

  const EXHIBIT_MEDIA = {
    spada_stefan: {
      src: "/static/images/spada_stefan.jpg",
      caption: {
        ro: "Replică muzeală · Oțel forjat și argint aurit (sfârșitul sec. XV)",
        en: "Museum replica · Forged steel and gilded silver (late 15th century)",
      },
      fallback: svgCardUri(`
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 320">
          <defs>
            <linearGradient id="bg1" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stop-color="#0f172a"/><stop offset="55%" stop-color="#1e293b"/><stop offset="100%" stop-color="#312e81"/>
            </linearGradient>
            <linearGradient id="blade" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stop-color="#94a3b8"/><stop offset="50%" stop-color="#f8fafc"/><stop offset="100%" stop-color="#64748b"/>
            </linearGradient>
            <linearGradient id="gold" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stop-color="#fde047"/><stop offset="50%" stop-color="#eab308"/><stop offset="100%" stop-color="#a16207"/>
            </linearGradient>
          </defs>
          <rect width="640" height="320" fill="url(#bg1)"/>
          <circle cx="320" cy="160" r="125" fill="none" stroke="#eab308" stroke-opacity="0.22" stroke-width="2" stroke-dasharray="6 6"/>
          <g transform="translate(320 160) rotate(-35)">
            <polygon points="0,-165 11,-135 8,55 -8,55 -11,-135" fill="url(#blade)"/>
            <line x1="0" y1="-145" x2="0" y2="50" stroke="#475569" stroke-width="2"/>
            <rect x="-56" y="52" width="112" height="11" rx="5" fill="url(#gold)"/>
            <rect x="-7" y="63" width="14" height="46" rx="3" fill="#78350f" stroke="#eab308" stroke-width="2"/>
            <circle cx="0" cy="119" r="15" fill="url(#gold)"/>
          </g>
          <text x="320" y="294" text-anchor="middle" fill="#cbd5e1" font-family="system-ui,sans-serif" font-size="14" letter-spacing="2">SPADA DE CEREMONIE · ȘTEFAN CEL MARE</text>
        </svg>
      `),
    },
    ceramica_marginea: {
      src: "/static/images/ceramica_marginea.jpg",
      caption: {
        ro: "Centrul de olărit Marginea · Ardere reducătoare fără oxigen (sec. XVI)",
        en: "Marginea pottery center · Oxygen-free reduction firing (16th century)",
      },
      fallback: svgCardUri(`
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 320">
          <defs>
            <linearGradient id="bg2" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stop-color="#090d16"/><stop offset="60%" stop-color="#1e293b"/><stop offset="100%" stop-color="#0f172a"/>
            </linearGradient>
            <radialGradient id="clay" cx="38%" cy="35%" r="65%">
              <stop offset="0%" stop-color="#64748b"/><stop offset="45%" stop-color="#1e293b"/><stop offset="100%" stop-color="#020617"/>
            </radialGradient>
          </defs>
          <rect width="640" height="320" fill="url(#bg2)"/>
          <ellipse cx="320" cy="252" rx="95" ry="14" fill="#38bdf8" fill-opacity="0.14"/>
          <path d="M282 72 L358 72 L348 96 C392 122 404 185 362 238 L278 238 C236 185 248 122 292 96 Z" fill="url(#clay)" stroke="#94a3b8" stroke-width="2.5"/>
          <path d="M276 92 C232 95 226 155 264 172" fill="none" stroke="#94a3b8" stroke-width="6" stroke-linecap="round"/>
          <path d="M364 92 C408 95 414 155 376 172" fill="none" stroke="#94a3b8" stroke-width="6" stroke-linecap="round"/>
          <path d="M273 145 Q296 130 320 145 T367 145" fill="none" stroke="#cbd5e1" stroke-opacity="0.55" stroke-width="2.5"/>
          <path d="M268 175 Q294 160 320 175 T372 175" fill="none" stroke="#cbd5e1" stroke-opacity="0.4" stroke-width="2"/>
          <text x="320" y="294" text-anchor="middle" fill="#cbd5e1" font-family="system-ui,sans-serif" font-size="14" letter-spacing="2">CERAMICĂ NEAGRĂ DE MARGINEA</text>
        </svg>
      `),
    },
    oua_incondeiate: {
      src: "/static/images/oua_incondeiate.jpg",
      caption: {
        ro: "Tehnica „închistririi” cu chișița și ceară de albine · Bucovina",
        en: "Traditional beeswax resist technique (“închistrire”) · Bukovina",
      },
      fallback: svgCardUri(`
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 320">
          <defs>
            <linearGradient id="bg3" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stop-color="#1e1b4b"/><stop offset="50%" stop-color="#31102f"/><stop offset="100%" stop-color="#0f172a"/>
            </linearGradient>
            <radialGradient id="egg" cx="40%" cy="32%" r="65%">
              <stop offset="0%" stop-color="#ef4444"/><stop offset="65%" stop-color="#991b1b"/><stop offset="100%" stop-color="#450a0a"/>
            </radialGradient>
          </defs>
          <rect width="640" height="320" fill="url(#bg3)"/>
          <ellipse cx="320" cy="256" rx="80" ry="12" fill="#f59e0b" fill-opacity="0.16"/>
          <path d="M320 56 C375 56 404 126 404 182 C404 226 368 250 320 250 C272 250 236 226 236 182 C236 126 265 56 320 56 Z" fill="url(#egg)" stroke="#fbbf24" stroke-width="2.5"/>
          <line x1="242" y1="154" x2="398" y2="154" stroke="#fef08a" stroke-width="3"/>
          <line x1="242" y1="174" x2="398" y2="174" stroke="#fef08a" stroke-width="3"/>
          <line x1="320" y1="58" x2="320" y2="248" stroke="#fef08a" stroke-width="3"/>
          <polygon points="320,124 352,164 320,204 288,164" fill="none" stroke="#fde047" stroke-width="3"/>
          <circle cx="320" cy="164" r="9" fill="#fef08a"/>
          <text x="320" y="294" text-anchor="middle" fill="#fde68a" font-family="system-ui,sans-serif" font-size="14" letter-spacing="2">OUĂ ÎNCONDEIATE DIN BUCOVINA</text>
        </svg>
      `),
    },
  };

  function getExhibitMedia(ex) {
    if (!ex) return null;
    const preset = EXHIBIT_MEDIA[ex.id] || {};
    const customSrc = ex.imagine || ex.image_url || preset.src;
    const fallback = preset.fallback || svgCardUri(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 320">
        <rect width="640" height="320" fill="#1e293b"/>
        <text x="320" y="165" text-anchor="middle" fill="#e2e8f0" font-family="system-ui,sans-serif" font-size="20">${(ex.nume || "Exponat").replace(/[<>&]/g, "")}</text>
      </svg>
    `);
    const caption = (preset.caption && (preset.caption[state.lang] || preset.caption.ro)) || ex.categorie || "";
    return { src: customSrc || fallback, fallback, caption };
  }

  function createExhibitMediaElement(ex, { className = "exhibit-chat-media", showCaption = false } = {}) {
    const media = getExhibitMedia(ex);
    if (!media) return null;
    const img = el("img", {
      src: media.src,
      alt: ex.nume || "",
      loading: "lazy",
    });
    img.addEventListener("error", () => {
      if (img.src !== media.fallback) img.src = media.fallback;
    });
    const fig = el("figure", { class: className }, img);
    if (showCaption && media.caption) {
      fig.append(el("figcaption", {}, media.caption));
    }
    return fig;
  }

  function detectMentionedExhibit(text) {
    if (!text || !state.exhibits.length) return null;
    const norm = text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    for (const ex of state.exhibits) {
      const exNorm = (ex.name || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      if (exNorm && norm.includes(exNorm.slice(0, 14))) return ex;
    }
    if (norm.includes("spad") || norm.includes("stefan") || norm.includes("sword")) {
      return state.exhibits.find((e) => e.id === "spada_stefan") || null;
    }
    if (norm.includes("ceramic") || norm.includes("marginea") || norm.includes("pottery")) {
      return state.exhibits.find((e) => e.id === "ceramica_marginea") || null;
    }
    if (norm.includes("oua") || norm.includes("incondei") || norm.includes("egg")) {
      return state.exhibits.find((e) => e.id === "oua_incondeiate") || null;
    }
    return null;
  }

  // ----------------------------------------------------------------- state
  const store = {
    get(k, d) { try { const v = localStorage.getItem("tc_" + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem("tc_" + k, JSON.stringify(v)); } catch { /* private mode */ } },
  };

  const state = {
    lang: store.get("lang", (navigator.language || "ro").toLowerCase().startsWith("ro") ? "ro" : "en"),
    profile: store.get("profile", "standard"),
    autoSpeak: store.get("autoSpeak", true),
    captionsOpen: store.get("captionsOpen", true),
    visitedSet: new Set(store.get("visitedIds", [])),
    sessionId: store.get("sessionId", null),
    config: null,
    exhibits: [],
    exhibitCache: new Map(),
    robot: null,
    pose: { x_cm: 0, y_cm: 0, heading_deg: 0 },
    trail: [],
    myPlan: null,            // {id, kind, target, until} for plans started from THIS phone
    finishedPlanIds: new Set(),
    lastAlert: { text: "", at: 0 },
    transientBadge: null,    // {cls, label, until}
    tour: { active: false, index: 0, phase: "idle" }, // phase: idle | moving | presenting | returning | paused
    returningHome: false,
    urls: null,
    qrScheme: "https",
    sending: false,
    openExhibitId: null,
    caption: { mode: "idle", text: "", wordStart: -1, wordEnd: -1 },
  };
  if (!["ro", "en"].includes(state.lang)) state.lang = "ro";
  if (!["standard", "visually_impaired", "kids"].includes(state.profile)) state.profile = "standard";

  const curPose = () => (state.robot && state.robot.pose) ? state.robot.pose : state.pose;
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

  function markVisited(exhibitId) {
    if (!exhibitId || state.visitedSet.has(exhibitId)) return;
    state.visitedSet.add(exhibitId);
    store.set("visitedIds", Array.from(state.visitedSet));
    updateMapExhibits();
    renderExhibitList();
    renderTourBar();
  }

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

  // --------------------------------------------------------- QR Connect Modal
  function ensureQrModal() {
    if (!$("#qr-trigger-btn")) {
      const conn = $("#conn");
      const btn = el("button", {
        type: "button",
        id: "qr-trigger-btn",
        class: "qr-trigger-btn",
        onclick: openQrModal,
      }, t("qr_btn"));
      if (conn && conn.parentNode) {
        conn.parentNode.insertBefore(btn, conn);
      }
    }

    if (!$("#qr-dialog")) {
      const dlg = el("dialog", {
        id: "qr-dialog",
        class: "qr-dialog",
        "aria-labelledby": "qr-modal-title",
      },
        el("div", { class: "qr-modal-body" },
          el("div", { class: "qr-modal-head" },
            el("div", {},
              el("h2", { id: "qr-modal-title" }, t("qr_title")),
              el("p", { id: "qr-modal-sub", class: "qr-modal-sub" }, t("qr_sub"))
            ),
            el("button", {
              type: "button",
              id: "qr-close-btn",
              class: "ghost",
              onclick: closeQrModal,
            }, t("close"))
          ),
          el("div", { class: "qr-scheme-tabs" },
            el("button", {
              type: "button",
              id: "qr-tab-https",
              class: "qr-scheme-btn",
              "aria-pressed": "true",
              onclick: () => { state.qrScheme = "https"; renderQrModal(); },
            }, t("qr_https_tab")),
            el("button", {
              type: "button",
              id: "qr-tab-http",
              class: "qr-scheme-btn",
              "aria-pressed": "false",
              onclick: () => { state.qrScheme = "http"; renderQrModal(); },
            }, t("qr_http_tab"))
          ),
          el("div", { id: "qr-canvas-box", class: "qr-canvas-box" }),
          el("div", { class: "qr-url-row" },
            el("input", {
              type: "text",
              id: "qr-url-input",
              class: "qr-url-input",
              readonly: "",
              onclick: (e) => e.target.select(),
            }),
            el("button", {
              type: "button",
              id: "qr-copy-btn",
              class: "primary",
              onclick: async () => {
                const val = $("#qr-url-input")?.value;
                if (!val) return;
                try {
                  await navigator.clipboard.writeText(val);
                  toast(t("qr_copied"));
                } catch {
                  $("#qr-url-input")?.select();
                  document.execCommand?.("copy");
                  toast(t("qr_copied"));
                }
              },
            }, t("qr_copy"))
          ),
          el("p", { id: "qr-note", class: "qr-note" })
        )
      );
      dlg.addEventListener("click", (e) => { if (e.target.id === "qr-dialog") closeQrModal(); });
      document.body.append(dlg);
    }
  }

  function resolveUrlLists() {
    const httpsList = (state.urls && Array.isArray(state.urls.https) && state.urls.https.length)
      ? state.urls.https
      : (window.location.protocol === "https:" ? [window.location.origin] : []);
    const httpList = (state.urls && Array.isArray(state.urls.http) && state.urls.http.length)
      ? state.urls.http
      : (window.location.protocol === "http:" ? [window.location.origin] : []);
    return { httpsList, httpList };
  }

  function renderQrModal() {
    const trigger = $("#qr-trigger-btn");
    if (trigger) trigger.textContent = t("qr_btn");

    const dlg = $("#qr-dialog");
    if (!dlg) return;

    $("#qr-modal-title").textContent = t("qr_title");
    $("#qr-modal-sub").textContent = t("qr_sub");
    $("#qr-close-btn").textContent = t("close");
    $("#qr-copy-btn").textContent = t("qr_copy");

    const { httpsList, httpList } = resolveUrlLists();
    const hasHttps = httpsList.length > 0;
    const hasHttp = httpList.length > 0;

    if (state.qrScheme === "https" && !hasHttps && hasHttp) state.qrScheme = "http";
    if (state.qrScheme === "http" && !hasHttp && hasHttps) state.qrScheme = "https";

    const tabHttps = $("#qr-tab-https");
    const tabHttp = $("#qr-tab-http");
    tabHttps.textContent = t("qr_https_tab");
    tabHttp.textContent = t("qr_http_tab");
    tabHttps.disabled = !hasHttps;
    tabHttp.disabled = !hasHttp;
    tabHttps.setAttribute("aria-pressed", String(state.qrScheme === "https"));
    tabHttp.setAttribute("aria-pressed", String(state.qrScheme === "http"));

    const activeUrl = state.qrScheme === "https" ? (httpsList[0] || "") : (httpList[0] || "");
    const input = $("#qr-url-input");
    const box = $("#qr-canvas-box");
    const note = $("#qr-note");

    input.value = activeUrl;
    box.replaceChildren();
    if (activeUrl) {
      try {
        box.append(QR.toSvg(activeUrl));
      } catch {
        box.textContent = activeUrl;
      }
    } else {
      box.textContent = t("qr_no_url");
    }

    if (state.qrScheme === "https" && hasHttps) {
      note.className = "qr-note";
      note.textContent = t("qr_https_tip");
    } else {
      note.className = "qr-note warn";
      note.textContent = t("qr_http_warn");
    }
  }

  async function openQrModal() {
    ensureQrModal();
    if (!state.urls) {
      const { data } = await api("/api/urls").catch(() => ({ data: null }));
      state.urls = data;
    }
    const { httpsList } = resolveUrlLists();
    state.qrScheme = httpsList.length ? "https" : "http";
    renderQrModal();
    const dlg = $("#qr-dialog");
    if (!dlg.open) {
      if (typeof dlg.showModal === "function") dlg.showModal(); else dlg.setAttribute("open", "");
    }
  }

  function closeQrModal() {
    const dlg = $("#qr-dialog");
    if (dlg && dlg.open) {
      if (typeof dlg.close === "function") dlg.close(); else dlg.removeAttribute("open");
    }
  }

  // --------------------------------------------------------- live captions UI
  let captionIdleTimer = null;

  function ensureCaptionPanel() {
    if ($("#live-captions")) return;
    const msgList = messages();
    if (!msgList || !msgList.parentNode) return;

    const panel = el("section", {
      id: "live-captions",
      class: "live-captions" + (state.captionsOpen ? "" : " is-collapsed"),
      "aria-live": "polite",
      "aria-atomic": "false",
    },
      el("div", { class: "cap-head" },
        el("span", { class: "cap-status" },
          el("span", { class: "cap-dot", "aria-hidden": "true" }),
          el("span", { id: "cap-speaker" }, t("captions_title"))
        ),
        el("div", { class: "cap-controls" },
          el("button", {
            type: "button",
            id: "cap-stop-btn",
            class: "cap-btn stop-voice",
            hidden: "",
            onclick: stopSpeaking,
          }, "⏹ " + t("captions_stop")),
          el("button", {
            type: "button",
            id: "cap-toggle-btn",
            class: "cap-btn",
            "aria-pressed": String(state.captionsOpen),
            onclick: () => {
              state.captionsOpen = !state.captionsOpen;
              store.set("captionsOpen", state.captionsOpen);
              updateCaptionUI();
            },
          }, "CC")
        )
      ),
      el("p", { id: "cap-text", class: "cap-text is-idle" }, t("captions_idle"))
    );
    msgList.parentNode.insertBefore(panel, msgList);
  }

  function setCaptionState(mode, text = "", { wordStart = -1, wordEnd = -1, autoClearMs = 0 } = {}) {
    if (captionIdleTimer) {
      clearTimeout(captionIdleTimer);
      captionIdleTimer = null;
    }
    state.caption = { mode, text, wordStart, wordEnd };
    updateCaptionUI();
    if (autoClearMs > 0) {
      captionIdleTimer = setTimeout(() => {
        state.caption = { mode: "idle", text: "", wordStart: -1, wordEnd: -1 };
        updateCaptionUI();
      }, autoClearMs);
    }
  }

  function updateCaptionUI() {
    const panel = $("#live-captions");
    if (!panel) return;
    const { mode, text, wordStart, wordEnd } = state.caption;
    panel.classList.toggle("is-collapsed", !state.captionsOpen);
    panel.classList.toggle("is-speaking", mode === "speaking");
    panel.classList.toggle("is-listening", mode === "listening");

    const toggleBtn = $("#cap-toggle-btn");
    if (toggleBtn) toggleBtn.setAttribute("aria-pressed", String(state.captionsOpen));

    const stopBtn = $("#cap-stop-btn");
    if (stopBtn) {
      stopBtn.hidden = mode !== "speaking";
      stopBtn.textContent = "⏹ " + t("captions_stop");
    }

    const speakerEl = $("#cap-speaker");
    if (speakerEl) {
      speakerEl.textContent = mode === "speaking"
        ? t("captions_speaking")
        : mode === "listening"
          ? t("captions_listening")
          : t("captions_title");
    }

    const textEl = $("#cap-text");
    if (!textEl) return;
    textEl.classList.toggle("is-idle", mode === "idle" && !text);
    textEl.replaceChildren();

    if (mode === "idle" && !text) {
      textEl.textContent = t("captions_idle");
      return;
    }
    if (mode === "listening") {
      textEl.textContent = text || t("listening");
      return;
    }
    if (wordStart >= 0 && wordEnd > wordStart && wordEnd <= text.length) {
      const before = text.slice(0, wordStart);
      const active = text.slice(wordStart, wordEnd);
      const after = text.slice(wordEnd);
      if (before) textEl.append(el("span", { class: "cap-spoken" }, before));
      textEl.append(el("mark", { class: "cap-word" }, active));
      if (after) textEl.append(document.createTextNode(after));
    } else {
      textEl.textContent = text;
    }
    textEl.scrollTop = textEl.scrollHeight;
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
    renderTourBar();
    renderExhibitList();
    renderStatus();
    updateConn();
    updateCaptionUI();
    renderQrModal();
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
    if (!on) stopSpeaking();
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

  function addBot(text, { source, lang, exhibit = null, extraBtn = null } = {}) {
    const meta = el("div", { class: "meta" },
      el("button", { type: "button", onclick: () => speak(text, { force: true, lang }) }, "🔊 " + t("replay")),
      exhibit ? el("button", { type: "button", onclick: () => openExhibit(exhibit.id) }, "📄 " + t("details_btn")) : null,
      extraBtn || null,
      source === "offline" ? el("span", {}, "· " + t("offline_mode")) : null);

    if (exhibit) {
      const mediaEl = createExhibitMediaElement(exhibit, { className: "exhibit-chat-media", showCaption: false });
      const card = el("div", { class: "exhibit-chat-card" },
        mediaEl,
        el("div", { class: "exhibit-chat-head" },
          el("span", { class: "exhibit-chat-title" }, exhibit.nume || exhibit.name || ""),
          exhibit.categorie ? el("span", { class: "exhibit-chat-badge" }, exhibit.categorie) : null
        ),
        el("span", {}, text),
        meta
      );
      messages().append(el("li", { class: "msg bot" }, card));
    } else {
      messages().append(el("li", { class: "msg bot" }, el("span", {}, text), meta));
    }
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

  // -------------------------------------------------------- interactive quiz
  function startQuiz() {
    const questions = QUIZ_QUESTIONS[state.lang] || QUIZ_QUESTIONS.ro;
    if (!questions.length) return;
    stopSpeaking();

    let idx = 0;
    let score = 0;
    const container = el("div", { class: "quiz-card" });
    const li = el("li", { class: "msg bot" }, container);
    messages().append(li);
    scrollChat();

    const renderQuestion = () => {
      const item = questions[idx];
      const keys = ["A", "B", "C", "D"];
      let answered = false;

      const feedbackBox = el("div", { class: "quiz-feedback", hidden: "" });
      const nextBtn = el("button", {
        type: "button",
        class: "primary",
        hidden: "",
        onclick: () => {
          idx++;
          if (idx < questions.length) renderQuestion();
          else renderResult();
        },
      }, idx < questions.length - 1 ? t("quiz_next") : t("quiz_finish"));

      const optButtons = item.options.map((optText, optIdx) => {
        const btn = el("button", {
          type: "button",
          class: "quiz-opt",
          onclick: () => {
            if (answered) return;
            answered = true;
            const isCorrect = optIdx === item.answer;
            if (isCorrect) score++;

            optButtons.forEach((b, bi) => {
              b.disabled = true;
              if (bi === item.answer) b.classList.add("is-correct");
              else if (bi === optIdx && !isCorrect) b.classList.add("is-wrong");
            });

            const prefix = isCorrect ? t("quiz_correct") : t("quiz_wrong");
            feedbackBox.classList.add(isCorrect ? "ok" : "bad");
            feedbackBox.textContent = prefix + item.explain;
            feedbackBox.hidden = false;
            nextBtn.hidden = false;
            scrollChat();
            speak(prefix + item.explain, { force: state.profile === "visually_impaired" });
          },
        },
          el("span", { class: "quiz-opt-key" }, keys[optIdx] || String(optIdx + 1)),
          el("span", {}, optText)
        );
        return btn;
      });

      container.replaceChildren(
        el("div", { class: "quiz-header" },
          el("span", {}, `🎯 ${t("quiz_title")} · ${t("quiz_q_of").replace("{cur}", String(idx + 1)).replace("{tot}", String(questions.length))}`),
          el("span", {}, t("quiz_score").replace("{score}", String(score)).replace("{tot}", String(questions.length)))
        ),
        el("p", { class: "quiz-question" }, item.q),
        el("div", { class: "quiz-options" }, ...optButtons),
        feedbackBox,
        el("div", { class: "quiz-footer" }, nextBtn)
      );
      scrollChat();
      speak(item.q);
    };

    const renderResult = () => {
      const rank = score === questions.length
        ? t("quiz_rank_3")
        : score >= 2
          ? t("quiz_rank_2")
          : t("quiz_rank_1");
      const summary = t("quiz_done_msg")
        .replace("{score}", String(score))
        .replace("{tot}", String(questions.length))
        .replace("{rank}", rank);

      container.replaceChildren(
        el("div", { class: "quiz-summary" },
          el("span", { class: "quiz-score-badge" }, `🏆 ${t("quiz_score").replace("{score}", String(score)).replace("{tot}", String(questions.length))} · ${rank}`),
          el("p", { class: "quiz-question" }, summary),
          el("div", { class: "meta" },
            el("button", { type: "button", onclick: () => speak(summary, { force: true }) }, "🔊 " + t("replay")),
            el("button", { type: "button", onclick: startQuiz }, t("quiz_replay"))
          )
        )
      );
      scrollChat();
      speak(summary);
    };

    renderQuestion();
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

      let cardExhibit = null;
      if (data.action_status !== "accepted") {
        const mentioned = detectMentionedExhibit(text);
        if (mentioned) {
          cardExhibit = await getExhibit(mentioned.id).catch(() => mentioned);
        }
      }

      addBot(data.reply_text, { source: data.source, exhibit: cardExhibit });
      speak(data.reply_text);
      if (data.action_status === "accepted" && data.plan) {
        markMyPlan(data.plan);
        startPlanAnimation(data.plan);
      }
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
    if (!plan) return;
    if (plan.id && state.finishedPlanIds.has(plan.id)) return;
    state.myPlan = {
      id: plan.id || null,
      kind: plan.kind,
      target: plan.target_exhibit_id,
      until: Date.now() + (plan.estimated_ms || 0) + 20000,
    };
  }
  const isMine = () => Boolean(state.myPlan && state.myPlan.until > Date.now());

  function recordFinishedPlan(ev) {
    const pid = ev && (ev.plan_id || (ev.plan && ev.plan.id) || (state.myPlan && state.myPlan.id));
    if (pid) {
      state.finishedPlanIds.add(pid);
      if (state.finishedPlanIds.size > 50) {
        const oldest = state.finishedPlanIds.values().next().value;
        state.finishedPlanIds.delete(oldest);
      }
    }
  }

  function isDuplicateAlert(text) {
    const now = Date.now();
    if (text && state.lastAlert.text === text && (now - state.lastAlert.at) < 3500) {
      return true;
    }
    state.lastAlert = { text, at: now };
    return false;
  }

  // ------------------------------------------------------------------ speech out
  let voices = [];
  let speechRunId = 0;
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

  function findWordEnd(str, start) {
    let i = start;
    while (i < str.length && !/[\s.,!?;:()«»„”"']/.test(str[i])) i++;
    return i > start ? i : Math.min(str.length, start + 1);
  }

  function speak(text, { force = false, lang = null } = {}) {
    if (!("speechSynthesis" in window) || !text) return;
    if (!state.autoSpeak && !force) return;
    const l = lang || state.lang;
    const runId = ++speechRunId;
    speechSynthesis.cancel();

    const fullText = text.replace(/\s+/g, " ").trim();
    const voice = pickVoice(l);
    const chunks = splitForSpeech(fullText);
    let offset = 0;

    setCaptionState("speaking", fullText, { wordStart: -1, wordEnd: -1 });

    chunks.forEach((chunk, idx) => {
      const chunkStart = fullText.indexOf(chunk.trim(), offset);
      const baseOffset = chunkStart >= 0 ? chunkStart : offset;
      offset = baseOffset + chunk.length;

      const u = new SpeechSynthesisUtterance(chunk);
      u.lang = l === "ro" ? "ro-RO" : "en-US";
      if (voice) u.voice = voice;
      u.rate = state.profile === "visually_impaired" ? 0.95 : 1.0;
      u.pitch = state.profile === "kids" ? 1.2 : 1.0;

      u.onstart = () => {
        if (runId !== speechRunId) return;
        setCaptionState("speaking", fullText, {
          wordStart: baseOffset,
          wordEnd: Math.min(fullText.length, baseOffset + chunk.trim().length),
        });
      };

      u.onboundary = (ev) => {
        if (runId !== speechRunId) return;
        if (ev.name === "word" || typeof ev.charIndex === "number") {
          const wStart = baseOffset + (ev.charIndex || 0);
          const wEnd = (typeof ev.charLength === "number" && ev.charLength > 0)
            ? Math.min(fullText.length, wStart + ev.charLength)
            : findWordEnd(fullText, wStart);
          setCaptionState("speaking", fullText, { wordStart: wStart, wordEnd: wEnd });
        }
      };

      u.onend = () => {
        if (runId !== speechRunId) return;
        if (idx === chunks.length - 1) {
          setCaptionState("idle", fullText, { wordStart: -1, wordEnd: -1, autoClearMs: 3500 });
        }
      };

      u.onerror = () => {
        if (runId !== speechRunId) return;
        if (idx === chunks.length - 1) {
          setCaptionState("idle", "", { autoClearMs: 0 });
        }
      };

      speechSynthesis.speak(u);
    });
  }

  function stopSpeaking() {
    speechRunId++;
    if ("speechSynthesis" in window) speechSynthesis.cancel();
    if (state.caption.mode === "speaking") {
      setCaptionState("idle", "", { autoClearMs: 0 });
    }
  }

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
    recognizer.onstart = () => {
      listening = true;
      updateMic();
      input.placeholder = t("listening");
      setCaptionState("listening", "");
    };
    recognizer.onresult = (ev) => {
      let interim = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const r = ev.results[i];
        if (r.isFinal) finalText += r[0].transcript; else interim += r[0].transcript;
      }
      const liveText = (finalText + interim).trim();
      input.value = liveText;
      setCaptionState("listening", liveText);
    };
    recognizer.onerror = (ev) => {
      if (ev.error === "not-allowed" || ev.error === "service-not-allowed") toast(t("mic_denied"), { warn: true });
      else if (ev.error === "no-speech") toast(t("mic_nospeech"));
      else if (ev.error !== "aborted") toast(`🎤 ${ev.error}`, { warn: true });
      setCaptionState("idle", "");
    };
    recognizer.onend = () => {
      listening = false; updateMic();
      input.placeholder = t("ask_ph");
      const text = (finalText || input.value).trim();
      if (text) {
        setCaptionState("idle", text, { autoClearMs: 1500 });
        input.value = "";
        sendMessage(text);
      } else {
        setCaptionState("idle", "");
      }
    };
    try { recognizer.start(); } catch (err) { toast(String(err), { warn: true }); }
  }

  // ---------------------------------------------------------------------- map & smooth 60fps motion
  const PAD = 16;
  const ROBOT_R = 7;
  const mapRefs = {};

  const motion = {
    raf: null,
    waypoints: [],   // [{ from, to, startMs, durationMs }]
    settling: false, // quick ease-out glide on final arrival
  };

  function shortName(name) {
    const s = (name || "").replace(/\s*\(.*?\)\s*/g, " ").trim();
    return s.length > 34 ? s.slice(0, 32) + "…" : s;
  }

  function lerpAngle(a, b, k) {
    let diff = ((b - a + 540) % 360) - 180;
    return a + diff * k;
  }

  function stopMotionLoop() {
    if (motion.raf) {
      cancelAnimationFrame(motion.raf);
      motion.raf = null;
    }
    motion.waypoints = [];
    motion.settling = false;
  }

  function ensureMotionLoop() {
    if (motion.raf) return;
    const tick = (now) => {
      if (!motion.waypoints.length) {
        motion.raf = null;
        motion.settling = false;
        return;
      }
      const wp = motion.waypoints[0];
      const elapsed = Math.max(0, now - wp.startMs);
      const rawK = wp.durationMs > 0 ? Math.min(1, elapsed / wp.durationMs) : 1;
      const k = motion.settling ? (1 - Math.pow(1 - rawK, 2)) : rawK;

      const pose = {
        x_cm: wp.from.x_cm + (wp.to.x_cm - wp.from.x_cm) * k,
        y_cm: wp.from.y_cm + (wp.to.y_cm - wp.from.y_cm) * k,
        heading_deg: lerpAngle(wp.from.heading_deg, wp.to.heading_deg, k),
      };
      drawRobot(pose, { addTrail: true });

      if (rawK >= 1) {
        motion.waypoints.shift();
        if (motion.waypoints.length) {
          motion.waypoints[0].startMs = now;
        }
      }
      motion.raf = motion.waypoints.length ? requestAnimationFrame(tick) : null;
      if (!motion.raf) motion.settling = false;
    };
    motion.raf = requestAnimationFrame(tick);
  }

  function buildManhattanWaypoints(fromPose, toPose, totalMs) {
    const dy = Math.abs(toPose.y_cm - fromPose.y_cm);
    const dx = Math.abs(toPose.x_cm - fromPose.x_cm);
    const dist = dy + dx;
    const now = performance.now();
    if (dist < 0.5) {
      return [{ from: { ...fromPose }, to: { ...toPose }, startMs: now, durationMs: Math.max(120, totalMs) }];
    }
    const midPose = { x_cm: fromPose.x_cm, y_cm: toPose.y_cm, heading_deg: toPose.heading_deg };
    const wps = [];
    if (dy >= 0.5) {
      wps.push({
        from: { ...fromPose },
        to: midPose,
        startMs: now,
        durationMs: Math.max(140, totalMs * (dy / dist)),
      });
    }
    if (dx >= 0.5) {
      wps.push({
        from: dy >= 0.5 ? midPose : { ...fromPose },
        to: { ...toPose },
        startMs: now,
        durationMs: Math.max(140, totalMs * (dx / dist)),
      });
    }
    return wps;
  }

  function computeManualTarget(fromPose, action, amount) {
    const rad = (fromPose.heading_deg * Math.PI) / 180;
    const sin = Math.sin(rad), cos = Math.cos(rad);
    const p = { ...fromPose };
    if (action === "FWD") { p.x_cm += amount * sin; p.y_cm += amount * cos; }
    else if (action === "BACK") { p.x_cm -= amount * sin; p.y_cm -= amount * cos; }
    else if (action === "RIGHT") { p.x_cm += amount * cos; p.y_cm -= amount * sin; }
    else if (action === "LEFT") { p.x_cm -= amount * cos; p.y_cm += amount * sin; }
    else if (action === "ROT_L") { p.heading_deg += amount; }
    else if (action === "ROT_R") { p.heading_deg -= amount; }
    if (state.config && state.config.map) {
      p.x_cm = Math.max(0, Math.min(state.config.map.width_cm, p.x_cm));
      p.y_cm = Math.max(0, Math.min(state.config.map.height_cm, p.y_cm));
    }
    return p;
  }

  function startPlanAnimation(plan) {
    if (!plan) return;
    if (plan.id && state.finishedPlanIds.has(plan.id)) return;
    const basePose = curPose();
    const totalMs = Math.max(250, plan.estimated_ms || 900);
    if (plan.kind === "navigate" && plan.target_exhibit_id) {
      const ex = state.exhibits.find((x) => x.id === plan.target_exhibit_id);
      if (ex) {
        motion.settling = false;
        motion.waypoints = buildManhattanWaypoints(
          basePose,
          { x_cm: ex.x_cm, y_cm: ex.y_cm, heading_deg: basePose.heading_deg },
          totalMs
        );
        ensureMotionLoop();
      }
    } else if (plan.kind === "manual" && plan.action) {
      const toPose = computeManualTarget(basePose, plan.action, Number(plan.amount || 0));
      motion.settling = false;
      motion.waypoints = [{ from: { ...basePose }, to: toPose, startMs: performance.now(), durationMs: totalMs }];
      ensureMotionLoop();
    }
  }

  function syncProgressPose(estPose) {
    if (!estPose) return;
    if (motion.waypoints.length && !motion.settling) {
      const wp = motion.waypoints[0];
      const segLen = Math.hypot(wp.to.x_cm - wp.from.x_cm, wp.to.y_cm - wp.from.y_cm);
      const remToWp = Math.hypot(wp.to.x_cm - estPose.x_cm, wp.to.y_cm - estPose.y_cm);
      if (segLen > 1 && remToWp <= segLen + 5) {
        const now = performance.now();
        const elapsed = Math.max(50, now - wp.startMs);
        const doneDist = Math.max(1, segLen - remToWp);
        const speed = doneDist / elapsed;
        wp.from = { ...estPose };
        wp.startMs = now;
        wp.durationMs = Math.max(100, Math.min(4000, remToWp / speed));
        return;
      }
    }
    drawRobot(estPose, { addTrail: true });
  }

  function settleToFinalPose(finalPose) {
    if (!finalPose) return;
    const dist = Math.hypot(finalPose.x_cm - state.pose.x_cm, finalPose.y_cm - state.pose.y_cm);
    const angleDiff = Math.abs(((finalPose.heading_deg - state.pose.heading_deg + 540) % 360) - 180);
    if (dist < 0.8 && angleDiff < 1.5) {
      stopMotionLoop();
      drawRobot(finalPose, { addTrail: true });
      return;
    }
    motion.settling = true;
    motion.waypoints = [{
      from: { ...state.pose },
      to: { ...finalPose },
      startMs: performance.now(),
      durationMs: Math.min(320, Math.max(140, dist * 5)),
    }];
    ensureMotionLoop();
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
    updateMapExhibits();
    drawRobot(state.pose, { addTrail: false });
  }

  function updateMapExhibits() {
    if (!mapRefs.exhibits) return;
    state.exhibits.forEach((e, i) => {
      const g = mapRefs.exhibits.get(e.id);
      if (!g) return;
      const visited = state.visitedSet.has(e.id);
      g.classList.toggle("visited", visited);
      const num = g.querySelector(".num");
      if (num) num.textContent = visited ? "✓" : String(i + 1);
    });
  }

  function drawRobot(pose, { addTrail = true } = {}) {
    if (!mapRefs.robot) return;
    state.pose = pose;
    mapRefs.robot.setAttribute("transform", `translate(${pose.x_cm} ${mapRefs.Y(pose.y_cm)}) rotate(${-pose.heading_deg})`);
    if (addTrail) {
      const last = state.trail[state.trail.length - 1];
      if (!last || Math.hypot(last[0] - pose.x_cm, last[1] - pose.y_cm) > 0.6) {
        state.trail.push([pose.x_cm, pose.y_cm]);
        if (state.trail.length > 500) state.trail.shift();
        mapRefs.trail.setAttribute("points", state.trail.map(([x, y]) => `${x},${mapRefs.Y(y)}`).join(" "));
      }
    }
  }

  function drawRoute(targetId) {
    if (!mapRefs.route) return;
    mapRefs.exhibits.forEach((g, id) => g.classList.toggle("target", id === targetId));
    const e = state.exhibits.find((x) => x.id === targetId);
    if (!e) { mapRefs.route.setAttribute("points", ""); return; }
    const p = curPose(), Y = mapRefs.Y;
    mapRefs.route.setAttribute("points", `${p.x_cm},${Y(p.y_cm)} ${p.x_cm},${Y(e.y_cm)} ${e.x_cm},${Y(e.y_cm)}`);
  }

  function drawReturnRoute() {
    if (!mapRefs.route || !state.config) return;
    const sp = state.config.start_pose;
    const p = curPose(), Y = mapRefs.Y;
    mapRefs.route.setAttribute("points", `${p.x_cm},${Y(p.y_cm)} ${sp.x_cm},${Y(p.y_cm)} ${sp.x_cm},${Y(sp.y_cm)}`);
  }

  function renderExhibitList() {
    const box = $("#exhibit-list");
    box.replaceChildren();
    state.exhibits.forEach((e, i) => {
      const visited = state.visitedSet.has(e.id);
      box.append(el("button", {
        type: "button",
        class: visited ? "is-visited" : null,
        onclick: () => openExhibit(e.id),
      },
        el("span", { class: "n", "aria-hidden": "true" }, visited ? "✓" : String(i + 1)),
        el("span", { class: "t" }, e.name)
      ));
    });
  }

  // ------------------------------------------------------------ return to START
  let returnCancelled = false;
  let pendingManualDone = null;

  function isAtStart(tol = 8) {
    if (!state.config) return true;
    const sp = state.config.start_pose;
    const p = curPose();
    return Math.hypot(p.x_cm - sp.x_cm, p.y_cm - sp.y_cm) <= tol;
  }

  function waitForSegmentFinish(timeoutMs = 15000) {
    return new Promise((resolve) => {
      let timer = null;
      const done = (outcome) => {
        if (timer) clearTimeout(timer);
        pendingManualDone = null;
        resolve(outcome);
      };
      pendingManualDone = done;
      timer = setTimeout(() => done("timeout"), timeoutMs);
    });
  }

  async function returnToStart({ announce = true } = {}) {
    if (!state.config || state.returningHome) return isAtStart();
    if (isAtStart(4)) return true;

    state.returningHome = true;
    returnCancelled = false;
    renderTourBar();
    drawReturnRoute();
    if (announce) toast(t("returning_start"));

    const sp = state.config.start_pose;
    const goalX = Math.max(0, Math.min(state.config.map.width_cm, sp.x_cm));
    const goalY = Math.max(0, Math.min(state.config.map.height_cm, sp.y_cm));

    try {
      let p = curPose();
      const headingDiff = (((sp.heading_deg - p.heading_deg) + 540) % 360) - 180;
      if (Math.abs(headingDiff) >= 5 && !returnCancelled) {
        const rotAct = headingDiff > 0 ? "ROT_L" : "ROT_R";
        const wait = waitForSegmentFinish();
        const res = await robotCall("/api/robot/manual", { action: rotAct, amount: Math.round(Math.abs(headingDiff)) });
        if (!res) { pendingManualDone && pendingManualDone("error"); return false; }
        const out = await wait;
        if (out !== "completed" || returnCancelled) return false;
      }

      let guard = 0;
      while (!returnCancelled && guard++ < 12) {
        p = curPose();
        const dx = goalX - p.x_cm;
        if (Math.abs(dx) < 2.5) break;
        const step = Math.min(50, Math.max(3, Math.round(Math.abs(dx))));
        const act = dx < 0 ? "LEFT" : "RIGHT";
        const wait = waitForSegmentFinish();
        const res = await robotCall("/api/robot/manual", { action: act, amount: step });
        if (!res) { pendingManualDone && pendingManualDone("error"); return false; }
        const out = await wait;
        if (out !== "completed" || returnCancelled) return false;
      }

      guard = 0;
      while (!returnCancelled && guard++ < 12) {
        p = curPose();
        const dy = goalY - p.y_cm;
        if (Math.abs(dy) < 2.5) break;
        const step = Math.min(50, Math.max(3, Math.round(Math.abs(dy))));
        const act = dy < 0 ? "BACK" : "FWD";
        const wait = waitForSegmentFinish();
        const res = await robotCall("/api/robot/manual", { action: act, amount: step });
        if (!res) { pendingManualDone && pendingManualDone("error"); return false; }
        const out = await wait;
        if (out !== "completed" || returnCancelled) return false;
      }

      drawRoute(null);
      if (announce && !returnCancelled) {
        toast(t("returned_start"));
      }
      return !returnCancelled;
    } finally {
      state.returningHome = false;
      renderTourBar();
      renderStatus();
    }
  }

  // ------------------------------------------------------------ guided tour
  function renderTourBar() {
    const bar = $("#tour-bar");
    if (!bar) return;
    bar.replaceChildren();
    const total = state.exhibits.length;
    if (!total) return;

    if (!state.tour.active) {
      const exploredCount = state.exhibits.filter((e) => state.visitedSet.has(e.id)).length;
      const row = el("div", { class: "tour-idle-row" },
        el("button", {
          type: "button",
          class: "tour-start-btn",
          disabled: state.returningHome ? "" : null,
          onclick: startGuidedTour,
        }, `${t("start_tour")} (1 → ${total})`),
        el("button", {
          type: "button",
          class: "tour-quiz-btn",
          onclick: startQuiz,
        }, t("quiz_btn")),
        el("span", { class: "tour-progress-pill" },
          t("explored_count").replace("{cur}", String(exploredCount)).replace("{tot}", String(total))
        )
      );
      if (!isAtStart(12) || state.returningHome) {
        row.append(
          el("button", {
            type: "button",
            class: "ghost tour-home-btn",
            disabled: state.returningHome ? "" : null,
            onclick: () => returnToStart({ announce: true }),
          }, state.returningHome ? t("returning_start") : t("return_start"))
        );
      }
      bar.append(row);
      return;
    }

    const idx = Math.min(state.tour.index, total - 1);
    const isLast = idx >= total - 1;
    const isPaused = state.tour.phase === "paused";
    const isPresenting = state.tour.phase === "presenting";
    const isReturning = state.tour.phase === "returning";

    const stepText = isReturning
      ? t("returning_start")
      : t("tour_step_of").replace("{cur}", String(idx + 1)).replace("{tot}", String(total)) + ` · ${shortName(state.exhibits[idx].name)}`;

    const stepper = el("div", { class: "tour-stepper", role: "progressbar", "aria-valuemin": "1", "aria-valuemax": String(total), "aria-valuenow": String(idx + 1) });
    state.exhibits.forEach((ex, i) => {
      const done = isReturning || i < idx || (i === idx && isPresenting);
      const current = !isReturning && i === idx && !isPresenting;
      const cls = "tour-step" + (done ? " done" : "") + (current ? (isPaused ? " paused" : " current") : "");
      stepper.append(el("span", { class: cls, title: ex.name }, done && (isReturning || i < idx) ? "✓" : String(i + 1)));
      if (i < total - 1) {
        stepper.append(el("span", { class: "tour-line" + ((isReturning || i < idx) ? " done" : "") }));
      }
    });

    let primaryLabel = t("next_exhibit");
    if (isPaused) primaryLabel = t("resume_tour");
    else if (isReturning) primaryLabel = t("returning_start");
    else if (isLast && isPresenting) primaryLabel = t("finish_tour");

    const actions = el("div", { class: "tour-actions" },
      el("button", {
        type: "button",
        class: "primary",
        disabled: isReturning ? "" : null,
        onclick: advanceGuidedTour,
      }, primaryLabel),
      el("button", { type: "button", class: "ghost", onclick: endGuidedTour }, t("end_tour"))
    );

    const headLabel = isReturning ? t("tour_returning_label") : (isPaused ? t("tour_paused_label") : t("tour_active_label"));

    bar.append(
      el("div", { class: "tour-card" },
        el("div", { class: "tour-head" },
          el("span", { class: "tour-label" }, headLabel),
          el("span", { class: "tour-count" }, stepText)
        ),
        stepper,
        actions
      )
    );
  }

  async function goToTourStep(index) {
    if (index >= state.exhibits.length) {
      await completeGuidedTour();
      return;
    }
    state.tour.active = true;
    state.tour.index = index;
    state.tour.phase = "moving";
    renderTourBar();

    const target = state.exhibits[index];
    const data = await robotCall("/api/robot/navigate", { exhibit_id: target.id });
    if (!data) {
      state.tour.phase = "paused";
      renderTourBar();
      return;
    }
    if (data.already_there) {
      await handleTourArrival(target.id);
    } else if (index > 0) {
      const msg = t("going_to") + shortName(target.name);
      toast(msg);
      speak(msg);
    }
  }

  async function startGuidedTour() {
    if (!state.exhibits.length || state.returningHome) return;
    const first = state.exhibits[0];
    const farFromStart = !isAtStart(25);

    state.tour.active = true;
    state.tour.index = 0;

    if (farFromStart) {
      state.tour.phase = "returning";
      renderTourBar();
      const intro = t("tour_via_start") + shortName(first.name) + ".";
      addSystem("🧭 " + intro);
      speak(intro);
      const backOk = await returnToStart({ announce: false });
      if (!backOk || !state.tour.active) {
        if (state.tour.active) {
          state.tour.phase = "paused";
          renderTourBar();
        }
        return;
      }
    } else {
      const intro = t("tour_started") + shortName(first.name) + ".";
      addSystem("🧭 " + intro);
      speak(intro);
    }
    await goToTourStep(0);
  }

  async function advanceGuidedTour() {
    if (!state.tour.active || state.tour.phase === "returning") return;
    if (state.tour.phase === "paused") {
      const p = curPose();
      if (state.tour.index === 0 && !isAtStart(25) && Math.hypot(p.x_cm - state.exhibits[0].x_cm, p.y_cm - state.exhibits[0].y_cm) > 30) {
        await startGuidedTour();
        return;
      }
      await goToTourStep(state.tour.index);
      return;
    }
    if (state.tour.index >= state.exhibits.length - 1 && state.tour.phase === "presenting") {
      await completeGuidedTour();
      return;
    }
    await goToTourStep(state.tour.index + 1);
  }

  async function handleTourArrival(exhibitId) {
    if (!state.tour.active) return;
    markVisited(exhibitId);
    state.tour.phase = "presenting";
    renderTourBar();
    try {
      const ex = await getExhibit(exhibitId);
      const desc = describe(ex);
      addBot(desc, { lang: "ro", exhibit: ex });
      speak(`${ex.nume}: ${desc}`, { lang: "ro" });
    } catch {
      /* fallback if exhibit details cannot be loaded */
    }
  }

  async function completeGuidedTour() {
    state.tour.phase = "returning";
    renderTourBar();
    const returned = await returnToStart({ announce: false });
    state.tour = { active: false, index: 0, phase: "idle" };
    renderTourBar();
    drawRoute(null);
    if (returned) {
      const doneMsg = t("tour_completed");
      addBot(doneMsg, {
        extraBtn: el("button", { type: "button", onclick: startQuiz }, t("quiz_start_cta")),
      });
      speak(doneMsg);
    }
  }

  async function endGuidedTour() {
    returnCancelled = true;
    const wasMoving = (state.tour.phase === "moving" || state.tour.phase === "returning") && state.robot && state.robot.is_moving;
    state.tour = { active: false, index: 0, phase: "idle" };
    renderTourBar();
    drawRoute(null);
    stopSpeaking();
    if (wasMoving) await robotCall("/api/robot/stop", {});
    addSystem(t("tour_ended"));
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

  function applyState(s, { snap = false } = {}) {
    if (!s) return;
    state.robot = s;
    if (s.pose) {
      if (snap) {
        stopMotionLoop();
        drawRobot(s.pose, { addTrail: false });
      } else if (s.is_moving) {
        syncProgressPose(s.pose);
      } else {
        settleToFinalPose(s.pose);
      }
    }
    mapRefs.robot && mapRefs.robot.classList.toggle("uncertain", s.pose_confident === false);
    if (!s.is_moving && !state.returningHome) drawRoute(null);
    renderStatus();
    if (!state.tour.active) renderTourBar();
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
    if (s.is_moving || state.returningHome) {
      cls = "moving"; label = t("moving");
      if (state.returningHome) detail = t("returning_start");
      else if (s.current_kind === "navigate") detail = t("heading_to") + exhibitName(s.target_exhibit_id);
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
    if (source) source.close();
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
        if (ev.estimated_pose) syncProgressPose(ev.estimated_pose);
        if (ev.state) { state.robot = ev.state; renderStatus(); }
        return;
      case "plan_started":
        applyState(ev.state);
        if (ev.plan) startPlanAnimation(ev.plan);
        if (ev.plan && ev.plan.target_exhibit_id) drawRoute(ev.plan.target_exhibit_id);
        return;
      case "arrived": {
        const mine = isMine();
        const arrivedId = (ev.state && ev.state.target_exhibit_id) || (state.myPlan && state.myPlan.target);
        if (arrivedId) markVisited(arrivedId);
        recordFinishedPlan(ev);
        state.myPlan = null;
        applyState(ev.state); setTransient("arrived", t("arrived"));
        const text = local(ev.message);
        if (mine) { addSystem("✓ " + text); if (!state.tour.active) speak(text); } else toast(text);
        if (state.tour.active) {
          const target = state.exhibits[state.tour.index];
          if (target) handleTourArrival(target.id);
        }
        return;
      }
      case "obstacle": {
        const mine = isMine();
        recordFinishedPlan(ev);
        state.myPlan = null;
        returnCancelled = true;
        stopMotionLoop();
        applyState(ev.state); setTransient("obstacle", t("obstacle"), 10000);
        const text = local(ev.message);
        if (!isDuplicateAlert(text)) {
          toast(text, { warn: true });
          if (mine) {
            addSystem("⚠ " + text, { warn: true });
            speak(text, { force: state.profile === "visually_impaired" });
          }
        }
        if (pendingManualDone) pendingManualDone("obstacle");
        if (state.tour.active && (state.tour.phase === "moving" || state.tour.phase === "returning")) {
          state.tour.phase = "paused";
          renderTourBar();
        }
        return;
      }
      case "error": {
        const mine = isMine();
        recordFinishedPlan(ev);
        state.myPlan = null;
        returnCancelled = true;
        stopMotionLoop();
        applyState(ev.state); setTransient("error", t("error"), 10000);
        const text = local(ev.message);
        if (!isDuplicateAlert(text)) {
          toast(text, { warn: true });
          if (mine) addSystem("⚠ " + text, { warn: true });
        }
        if (pendingManualDone) pendingManualDone("error");
        if (state.tour.active && (state.tour.phase === "moving" || state.tour.phase === "returning")) {
          state.tour.phase = "paused";
          renderTourBar();
        }
        return;
      }
      case "plan_finished":
        recordFinishedPlan(ev);
        if (ev.outcome === "stopped") {
          returnCancelled = true;
          stopMotionLoop();
          setTransient("", t("stopped"), 4000);
          if (state.tour.active && (state.tour.phase === "moving" || state.tour.phase === "returning")) {
            state.tour.phase = "paused";
            renderTourBar();
          }
        }
        state.myPlan = null;
        applyState(ev.state);
        if (pendingManualDone) pendingManualDone(ev.outcome || "completed");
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
        returnCancelled = true;
        stopMotionLoop();
        state.trail = []; mapRefs.trail && mapRefs.trail.setAttribute("points", "");
        applyState(ev.state, { snap: true });
        return;
      default:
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
      if (data && data.plan) {
        markMyPlan(data.plan);
        startPlanAnimation(data.plan);
      }
      if (data && data.robot_state && !connected) applyState(data.robot_state);
      if (okMsg) toast(okMsg);
      return data;
    } catch {
      toast(t("net_error"), { warn: true });
      return null;
    }
  }

  async function stopRobot() {
    returnCancelled = true;
    stopSpeaking();
    stopMotionLoop();
    await robotCall("/api/robot/stop", {}, { okMsg: t("stop_sent") });
  }

  async function navigateTo(id) {
    const data = await robotCall("/api/robot/navigate", { exhibit_id: id });
    if (!data) return;
    if (data.already_there) { markVisited(id); toast(t("already")); speak(t("already")); }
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

    const descNode = $("#sheet-desc");
    const mediaEl = createExhibitMediaElement(ex, { className: "sheet-media", showCaption: true });
    let oldMedia = $("#sheet-media");
    if (mediaEl) {
      mediaEl.id = "sheet-media";
      if (oldMedia) oldMedia.replaceWith(mediaEl);
      else if (descNode && descNode.parentNode) descNode.parentNode.insertBefore(mediaEl, descNode);
    } else if (oldMedia) {
      oldMedia.remove();
    }

    descNode.textContent = describe(ex);
    $("#sheet-facts").replaceChildren(...(ex.fapte_verificate || []).map((f) => el("li", {}, f)));
    $("#sheet-src").textContent = ex.sursa_oficiala || "—";
    $("#sheet-lang-note").hidden = state.lang === "ro";
    return ex;
  }

  async function openExhibit(id) {
    try {
      const ex = await fillSheet(id);
      markVisited(id);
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
    $("#exhibit-sheet").addEventListener("click", (e) => { if (e.target.id === "exhibit-sheet") closeSheet(); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") stopSpeaking(); });
  }

  async function init() {
    ensureCaptionPanel();
    ensureQrModal();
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