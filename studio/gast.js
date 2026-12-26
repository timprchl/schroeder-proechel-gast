"use strict";
const $ = id => document.getElementById(id);
const show = (id, on = true) => { $(id).hidden = !on; };
const LK = window.LivekitClient;

// ---- Link lesen: alles steht hinter dem #, das nie an einen Server geht ----
// Danach verschwindet es aus der Adresszeile (bleibt nur für dieses Browser-Fenster gemerkt, damit Neuladen geht).
if (location.hash.length > 1) { try { sessionStorage.setItem("sp-gast", location.hash.slice(1)); } catch (e) {} history.replaceState(null, "", location.pathname); }
let gemerkt = ""; try { gemerkt = sessionStorage.getItem("sp-gast") || ""; } catch (e) {}
const q = new URLSearchParams(gemerkt);
const URL_ = q.get("u"), TOKEN = q.get("t"), NAME = (q.get("n") || "").trim();
const ERLAUBT = /^wss:\/\/[a-z0-9.-]+\.livekit\.cloud$/i.test(URL_ || "") || /^ws:\/\/(127\.0\.0\.1|localhost):7880$/.test(URL_ || "");
window.addEventListener("hashchange", () => location.reload());     // ein anderer Link im selben Tab
const WARTE = q.get("w") === "1";                                  // erst in den Warteraum (Links ohne w gehen wie früher direkt hinein)
let um = Number(q.get("z")) * 1000 || null;                       // geplante Uhrzeit
const RAUM = TOKEN ? TOKEN.split(".")[2].slice(0, 16) : "x";      // Kennung für den lokalen Mitschnitt dieses Links

// ---- Lokaler Mitschnitt: Stücke in der Datenbank des Browsers, damit nichts verloren geht ----
const STUECK = 96000;        // ein Stück = eine Sekunde (48 kHz, 16 Bit, mono); alle Stücke sind gleich lang
const Speicher = {
  db: null,
  open() {
    return new Promise((ok, no) => {
      const r = indexedDB.open("sp-gast", 2);
      r.onupgradeneeded = () => {
        if (r.result.objectStoreNames.contains("stuecke")) r.result.deleteObjectStore("stuecke");
        r.result.createObjectStore("ton", { keyPath: ["raum", "nr"] });
      };
      r.onsuccess = () => { this.db = r.result; ok(); };
      r.onerror = () => no(r.error);
    });
  },
  bereich() { return IDBKeyRange.bound([RAUM, 0], [RAUM, Number.MAX_SAFE_INTEGER]); },
  add(nr, buf) {
    return new Promise((ok, no) => {
      const t = this.db.transaction("ton", "readwrite");
      t.objectStore("ton").put({ raum: RAUM, nr, pcm: buf });
      t.oncomplete = ok; t.onerror = () => no(t.error);
    });
  },
  get(nr) {
    return new Promise((ok, no) => {
      const r = this.db.transaction("ton").objectStore("ton").get([RAUM, nr]);
      r.onsuccess = () => ok(r.result ? r.result.pcm : null); r.onerror = () => no(r.error);
    });
  },
  all() {
    return new Promise((ok, no) => {
      const out = [];
      const c = this.db.transaction("ton").objectStore("ton").openCursor(this.bereich());
      c.onsuccess = () => { const k = c.result; if (k) { out.push(new Blob([k.value.pcm])); k.continue(); } else ok(out); };
      c.onerror = () => no(c.error);
    });
  },
  clear() {
    return new Promise((ok, no) => {
      const t = this.db.transaction("ton", "readwrite");
      t.objectStore("ton").delete(this.bereich());
      t.oncomplete = ok; t.onerror = () => no(t.error);
    });
  },
};

function wavKopf(bytes, rate) {
  const b = new ArrayBuffer(44), v = new DataView(b), s = (o, t) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  s(0, "RIFF"); v.setUint32(4, 36 + bytes, true); s(8, "WAVE"); s(12, "fmt "); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); s(36, "data"); v.setUint32(40, bytes, true);
  return b;
}


let ctx, werk, quelle, strom, raum, spur, rate = 48000, frames = 0, schreibt = Promise.resolve(), nimmtAuf = false, stumm = false, wach = null;

// ---- Der Mitschnitt geht von selbst zu den beiden: stückweise durch denselben Raum, im Hintergrund ----
// Die App sagt alle zwei Sekunden, wie viel bei ihr liegt (stand.ton). Fehlt etwas, geht es von dort noch einmal los.
let SITZUNG = 0;                  // Kennung dieses Mitschnitts (neu bei jedem Beitreten)
let stuecke = 0;                  // so viele Stücke liegen in der Datenbank
let gesendet = 0, bestaetigt = 0; // Bytes: abgeschickt / bei den beiden angekommen
let marke = null;                 // bis hierher (Bytes) gehört der Ton zur letzten Aufnahme; null = es lief noch keine
let markeOffen = false;           // die Aufnahme ist gerade zu Ende: Das nächste volle Stück schließt sie ab
let kannTon = false;              // die App der beiden nimmt den Mitschnitt an (ältere Fassungen tun das nicht)
let stillstand = 0;               // so oft hintereinander kam dieselbe Bestätigung, obwohl mehr unterwegs ist
const PAKET = 14000;
const pause = ms => new Promise(r => setTimeout(r, ms));
const angekommen = () => marke !== null && bestaetigt >= marke;

async function sende() {
  let nr = -1, puffer = null;
  const meine = SITZUNG;
  while (raum && !beendet && meine === SITZUNG) {
    const da = raum.state === "connected" && raum.remoteParticipants.size > 0;
    if (!da || !kannTon || gesendet >= stuecke * STUECK) { await pause(250); continue; }
    const n = Math.floor(gesendet / STUECK), ab = gesendet % STUECK;
    try {
      if (n !== nr) { puffer = await Speicher.get(n); nr = n; }
      if (!puffer) { await pause(250); nr = -1; continue; }
      const teil = new Uint8Array(puffer, ab, Math.min(PAKET, STUECK - ab));
      const paket = new Uint8Array(8 + teil.length), kopf = new DataView(paket.buffer);
      kopf.setUint32(0, SITZUNG, true); kopf.setUint32(4, gesendet, true); paket.set(teil, 8);
      const von = gesendet;
      await raum.localParticipant.publishData(paket, { reliable: true, topic: "ton" });
      if (gesendet === von) gesendet += teil.length;          // inzwischen zurückgesetzt? Dann von dort weiter.
      // Während des Gesprächs höchstens doppelt so schnell wie der Ton entsteht, damit die Stimme Vorrang hat.
      // Ist die Aufnahme zu Ende, darf der Rest so schnell durch, wie die Leitung hergibt.
      if (!(marke !== null && bestaetigt < marke)) await pause(teil.length / (2 * STUECK) * 1000);
    } catch (e) { await pause(500); }
  }
}

function bestaetige(ton) {
  const n = ton && ton.s === SITZUNG ? ton.n : 0;
  if (n === bestaetigt && gesendet > n + 20 * PAKET) { if (++stillstand >= 3) { gesendet = n; stillstand = 0; } } else stillstand = 0;
  if (n < bestaetigt && gesendet > n) gesendet = n;          // die App hat neu angefangen
  bestaetigt = n;
}
function setzeMarke() {
  marke = stuecke * STUECK; markeOffen = false;
  if (raum) raum.localParticipant.publishData(new TextEncoder().encode("marke " + SITZUNG + " " + marke + " " + rate), { reliable: true, topic: "gast" }).catch(() => {});
}

// Wellenformen wie in der App: gespiegelt, neuester Wert rechts, nach links verblassend.
const wellen = [[], []];          // 0 = die beiden (was du hörst), 1 = du
const hoerer = [];                // Analyser je Tonspur der beiden
function zeichne() {
  const stil = getComputedStyle(document.documentElement);
  const farben = [stil.getPropertyValue("--accent").trim(), stumm ? stil.getPropertyValue("--track").trim() : stil.getPropertyValue("--ink").trim()];
  for (let k = 0; k < 2; k++) {
    const c = $("welle" + k); if (!c || !c.offsetWidth) continue;
    const dpr = window.devicePixelRatio || 1, w = c.offsetWidth, h = c.offsetHeight;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    const g = c.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    const v = wellen[k], n = 200, schritt = w / (n - 1), mitte = h / 2 + 8, hoch = h / 2 - 12;
    if (v.length < 2) continue;
    const punkte = []; for (let i = 0; i < v.length; i++) punkte.push([w - (v.length - 1 - i) * schritt, Math.max(1, v[i] * hoch)]);
    g.beginPath(); g.moveTo(punkte[0][0], mitte - punkte[0][1]);
    for (let i = 1; i < punkte.length; i++) { const a = punkte[i - 1], b = punkte[i], mx = (a[0] + b[0]) / 2; g.quadraticCurveTo(a[0], mitte - a[1], mx, mitte - (a[1] + b[1]) / 2); }
    g.lineTo(w, mitte - punkte[punkte.length - 1][1]); g.lineTo(w, mitte + punkte[punkte.length - 1][1]);
    for (let i = punkte.length - 1; i > 0; i--) { const a = punkte[i], b = punkte[i - 1], mx = (a[0] + b[0]) / 2; g.quadraticCurveTo(a[0], mitte + a[1], mx, mitte + (a[1] + b[1]) / 2); }
    g.closePath();
    const verlauf = g.createLinearGradient(0, 0, w, 0); verlauf.addColorStop(0, "transparent"); verlauf.addColorStop(.5, farben[k]);
    g.fillStyle = verlauf; g.fill();
  }
}
function messe() {
  let laut = 0;
  for (const an of hoerer) { const d = new Float32Array(an.fftSize); an.getFloatTimeDomainData(d); for (const x of d) laut = Math.max(laut, Math.abs(x)); }
  const db = laut > 0 ? 20 * Math.log10(laut) : -90;
  wellen[0].push(Math.pow(Math.max(0, Math.min(1, (db + 55) / 55)), 1.6));
  wellen[1].push(Math.pow(Math.max(0, Math.min(1, (letzter + 55) / 55)), 1.6)); letzter = -90;
  for (const v of wellen) if (v.length > 200) v.splice(0, v.length - 200);
  zeichne();
}
let letzter = -90, takt = null;

function pegel(p) {
  const db = p > 0 ? 20 * Math.log10(p) : -90, w = Math.max(0, Math.min(100, (db + 55) / 55 * 100));
  $("pegel0").style.width = w + "%"; $("pegel1").style.width = (stumm ? 0 : w) + "%"; $("pegel2").style.width = w + "%";
  letzter = Math.max(letzter, stumm ? -90 : db);
}

async function mikrofon(id) {
  if (strom) strom.getTracks().forEach(t => t.stop());
  strom = await navigator.mediaDevices.getUserMedia({ audio: {
    deviceId: id ? { exact: id } : undefined, channelCount: 1, sampleRate: 48000,
    echoCancellation: !$("ok3").checked, noiseSuppression: false, autoGainControl: false } });
  if (!ctx) {
    ctx = new AudioContext({ sampleRate: 48000, latencyHint: "interactive" });
    await ctx.audioWorklet.addModule("mitschnitt.js");
    werk = new AudioWorkletNode(ctx, "mitschnitt", { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 1 });
    werk.port.onmessage = e => {
      if (e.data.peak !== undefined) pegel(e.data.peak);
      if (e.data.pcm && nimmtAuf) {
        frames += e.data.pcm.byteLength / 2;
        const nr = stuecke, pcm = e.data.pcm;
        schreibt = schreibt.then(() => Speicher.add(nr, pcm)).catch(() => {});
        schreibt.then(() => { stuecke = Math.max(stuecke, nr + 1); if (markeOffen) setzeMarke(); });
        zeigeMitschnitt();
      }
    };
  }
  rate = ctx.sampleRate;
  if (quelle) quelle.disconnect();
  quelle = ctx.createMediaStreamSource(strom);
  quelle.connect(werk);
  if (ctx.state !== "running") await ctx.resume();
  const list = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === "audioinput");
  const now = strom.getAudioTracks()[0].getSettings().deviceId;
  $("geraet").innerHTML = "";
  for (const d of list) { const o = document.createElement("option"); o.value = d.deviceId; o.textContent = d.label || "Mikrofon"; o.selected = d.deviceId === now; $("geraet").append(o); }
}

function zeit(s) { const m = Math.floor(s / 60), r = Math.floor(s % 60); return m + ":" + String(r).padStart(2, "0"); }
function zeigeMitschnitt() {
  const offen = Math.max(0, frames * 2 - bestaetigt) / STUECK;          // Sekunden, die noch nicht bei den beiden liegen
  $("mitschnitt").textContent = "Mitschnitt " + zeit(frames / rate) + (offen > 20 ? " · " + zeit(offen) + " unterwegs" : "");
}
function pruefe() { $("los").disabled = !strom; }

// ---- Einwilligung: Der Klick auf „Einverstanden und beitreten“ ist die Einwilligung. Zeitpunkt und Wortlaut gehen an die App,
// die sie bei der Folge ablegt. Sie wird wiederholt, sobald die beiden (wieder) im Raum sind, bis die App sie bestätigt hat. ----
let einwilligung = null, einwilligungDa = false;
// j=1 im Link: Der Gast ist unter 18. Punkt 9 lautet dann anders und wird mit genau diesem Wortlaut gespeichert.
function elternKlausel() {
  const e = $("einwilligung"), p = e.querySelector("p:last-of-type"), b = document.createElement("b");
  b.textContent = "9. Alter und Zustimmung der Eltern.";
  p.replaceChildren(b, " Du bist unter 18 Jahre alt. Deine Eltern (oder andere Sorgeberechtigte) kennen diese Einwilligung mit allen Punkten und haben ihr zugestimmt, "
    + "auch der Veröffentlichung, der KI-Stimme „Margot“ und dem Puppentheater. Ist das nicht so, tritt bitte noch nicht bei und sprich vorher mit ihnen und den beiden.");
  e.dataset.fassung += "-eltern";
}
function meldeEinwilligung(r = raum) {
  if (!r || !einwilligung || einwilligungDa || r.state !== "connected") return;
  r.localParticipant.publishData(new TextEncoder().encode("einwilligung " + JSON.stringify(einwilligung)), { reliable: true, topic: "gast" }).catch(() => {});
}

async function beitreten() {
  $("los").disabled = true; $("fehler").textContent = "";
  const e = $("einwilligung");
  einwilligung = { fassung: e.dataset.fassung, zeit: new Date().toISOString(), name: NAME, text: e.innerText.trim(), geraet: navigator.userAgent };
  einwilligungDa = false;
  if (!WARTE) { await eintreten(); return; }
  try { await mikrofon($("geraet").value); warteraum(); }       // mit der Kopfhörer-Angabe von jetzt
  catch (e) { $("fehler").textContent = "Das hat nicht geklappt: " + (e && e.message ? e.message : e); $("los").disabled = false; }
}

// ---- Warteraum: Countdown bis zur Uhrzeit, dann holen die beiden den Gast herein (stand.rein). ----
// Bis dahin ist die Seite nur mit einer leichten Verbindung da: kein Ton hin, kein Ton her, kein Mitschnitt.
let vorraum = null, wartet = false, doppelt = false, warteTakt = null;
const NAH = 60 * 60000;           // erst ab einer Stunde vorher verbinden
const rest = () => um ? um - Date.now() : 0;
const uhrzeit = d => d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
function restText(ms) {
  const s = Math.ceil(ms / 1000), m = Math.round(ms / 60000), h = Math.floor(m / 60), t = Math.round(ms / 86400000);
  if (h >= 36) return t + " Tage";
  if (s >= 3600) return h + " Std" + (m % 60 ? " " + m % 60 + " Min" : "");
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}
function zeigeTermin() {
  if (!um) return;
  const d = new Date(um), r = rest();
  $("terminzeit").textContent = uhrzeit(d) + " Uhr";
  $("termintag").textContent = d.toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long" });
  $("terminrest").textContent = r > 0 ? "in " + restText(r).replace(/Tage$/, "Tagen") : "Es geht los";
  $("terminhinweis").textContent = r > NAH ? "Du kannst jetzt schon in Ruhe dein Mikrofon testen, die Seite schließen und zehn Minuten vorher über denselben Link wiederkommen."
    : "Mach dich unten in Ruhe bereit. Danach kommst du in den Warteraum, dort holen dich die beiden ab.";
  show("termin");
}
function kalender() {
  const z = d => d.toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  // Der Link steht absichtlich nicht im Eintrag: Kalender werden oft geteilt.
  const t = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Schroeder + Proechel//Gast//DE", "BEGIN:VEVENT", "UID:" + um + "-" + RAUM + "@schroederproechel.de",
    "DTSTAMP:" + z(new Date()), "DTSTART:" + z(new Date(um)), "DTEND:" + z(new Date(um + 5400000)), "SUMMARY:Podcast-Aufnahme mit Schröder + Pröchel",
    "DESCRIPTION:Am Laptop mit Kopfhörern. Den Link aus der Nachricht zehn Minuten vorher öffnen.", "BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:Gleich ist Aufnahme", "TRIGGER:-PT15M", "END:VALARM",
    "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([t], { type: "text/calendar" })); a.download = "Podcast-Aufnahme.ics"; a.click();
}
function zeigeWarten() {
  if (!wartet) return;
  const r = rest(), da = !!vorraum && vorraum.state === "connected" && vorraum.remoteParticipants.size > 0;
  const text = r > 0 ? restText(r) : "Gleich";
  $("rest").textContent = text; $("rest").className = text.length > 6 ? "lang" : "";
  // Die beiden Kreise des Logos rücken in der letzten Stunde zusammen, bis sie sich zur Uhrzeit überlappen wie im Logo.
  $("kreise").style.setProperty("--abstand", Math.round(34 + 34 * Math.max(0, Math.min(1, r / NAH))) + "px");
  $("wpunkt").className = "dot" + (da ? " on" : "");
  $("wstand").textContent = doppelt ? "Der Warteraum ist in einem anderen Fenster offen" : da ? "Die beiden sind da" : r > 0 ? "Du bist bereit" : "Gleich geht's los";
  $("whinweis").textContent = doppelt ? "Mach dort weiter oder lade diese Seite neu."
    : da ? "Sie holen dich gleich herein."
    : r > NAH ? (new Date(um).toDateString() === new Date().toDateString() ? "Um " : "Am " + new Date(um).toLocaleDateString("de-DE", { weekday: "long" }) + " um ") + uhrzeit(new Date(um)) + " Uhr geht es los. Du kannst die Seite schließen und zehn Minuten vorher über denselben Link wiederkommen."
    : r > 0 ? "Um " + uhrzeit(new Date(um)) + " Uhr geht es los. Lass die Seite einfach offen."
    : "Die beiden sind noch nicht da. Lass die Seite einfach offen.";
  document.title = (da ? "Gleich dran" : r > 0 ? text : "Warteraum") + " · Zu Gast im Podcast";
}
function gong() {
  try {
    [[659.25, 0], [880, .22]].forEach(([f, ab]) => {
      const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + ab;
      o.frequency.value = f; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.16, t + .02); g.gain.exponentialRampToValueAtTime(.0001, t + 1.1);
      o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 1.2);
    });
  } catch (e) {}
}
async function warteraum() {
  wartet = true; doppelt = false;
  show("vorher", false); show("warteraum"); window.scrollTo(0, 0); zeigeWarten();
  warteTakt = setInterval(zeigeWarten, 1000);
  try { wach = await navigator.wakeLock.request("screen"); } catch (e) {}
  while (wartet && !doppelt) {
    if (rest() > NAH) { await pause(5000); continue; }
    const v = new LK.Room({ adaptiveStream: false, dynacast: false });
    let holen = false;
    try {
      const zu = new Promise(ok => v.on(LK.RoomEvent.Disconnected, grund => { if (grund === LK.DisconnectReason.DUPLICATE_IDENTITY) doppelt = true; ok(); }));
      const rein = new Promise(ok => v.on(LK.RoomEvent.DataReceived, (bytes, wer, art, thema) => {
        if (thema !== "stand") return;
        let s; try { s = JSON.parse(new TextDecoder().decode(bytes)); } catch (e) { return; }
        if (s.um && s.um * 1000 !== um) um = s.um * 1000;         // die beiden haben die Uhrzeit verschoben
        if (s.ok && einwilligung && s.ok === einwilligung.zeit) einwilligungDa = true; else { einwilligungDa = false; meldeEinwilligung(v); }
        if (s.rein) { holen = true; ok(); }
        zeigeWarten();
      }));
      v.on(LK.RoomEvent.ParticipantConnected, zeigeWarten); v.on(LK.RoomEvent.ParticipantDisconnected, zeigeWarten);
      await v.connect(URL_, TOKEN, { autoSubscribe: false });
      vorraum = v; zeigeWarten();
      await Promise.race([zu, rein]);
    } catch (e) {}
    vorraum = null;
    try { await v.disconnect(); } catch (e) {}
    if (holen) { gong(); await eintreten(); return; }
    zeigeWarten();
    if (!doppelt) await pause(4000);
  }
}

async function eintreten() {
  einwilligungDa = false;
  try {
    const lebt = strom && strom.getAudioTracks()[0] && strom.getAudioTracks()[0].readyState === "live";
    if (!wartet || !lebt) await mikrofon($("geraet").value);
    raum = new LK.Room({ adaptiveStream: false, dynacast: false });
    raum.on(LK.RoomEvent.TrackSubscribed, track => {
      if (track.kind === "video") { track.attach($("bild")); bilder(); return; }
      if (track.kind !== "audio") return;
      const a = track.attach(); a.hidden = true; document.body.append(a);
      try { const an = ctx.createAnalyser(); an.fftSize = 2048; ctx.createMediaStreamSource(new MediaStream([track.mediaStreamTrack])).connect(an); an.spur = track.sid; hoerer.push(an); } catch (e) {}
    });
    raum.on(LK.RoomEvent.TrackMuted, bilder);
    raum.on(LK.RoomEvent.TrackUnmuted, bilder);
    raum.on(LK.RoomEvent.TrackUnsubscribed, track => {
      if (track.kind === "video") { track.detach($("bild")); bilder(); return; }
      track.detach().forEach(e => e.remove()); const i = hoerer.findIndex(h => h.spur === track.sid); if (i >= 0) hoerer.splice(i, 1); });
    raum.on(LK.RoomEvent.ParticipantConnected, () => { lage(); setTimeout(meldeEinwilligung, 500); });
    raum.on(LK.RoomEvent.ParticipantDisconnected, lage);
    raum.on(LK.RoomEvent.Reconnecting, () => { $("stand").textContent = "Verbindung wackelt, verbinde neu …"; $("punkt").className = "dot"; });
    raum.on(LK.RoomEvent.Reconnected, lage);
    raum.on(LK.RoomEvent.Disconnected, () => { if (!$("drin").hidden) { $("stand").textContent = "Verbindung getrennt. Lade die Seite neu, um wieder beizutreten."; $("punkt").className = "dot"; } });
    raum.on(LK.RoomEvent.DataReceived, (bytes, wer, art, thema) => {
      if (thema !== "stand") return;
      const lief = stand && stand.rec;
      try { stand = JSON.parse(new TextDecoder().decode(bytes)); } catch (e) { return; }
      if (stand.ton) { kannTon = true; bestaetige(stand.ton); }
      if (stand.ok && einwilligung && stand.ok === einwilligung.zeit) einwilligungDa = true; else { einwilligungDa = false; meldeEinwilligung(); }
      if (stand.bild && !kannBild) { kannBild = true; show("kamera"); show("kamerahinweis"); }
      if (stand.rec && !lief) { marke = null; markeOffen = false; }     // eine neue Aufnahme läuft
      if (!stand.rec && lief) markeOffen = true;                         // zu Ende: Das nächste volle Stück schließt ab
      if (stand.ende) { beenden(); return; }      // die beiden haben den Raum geschlossen
      lage();
    });
    await raum.connect(URL_, TOKEN);
    const pub = await raum.localParticipant.publishTrack(strom.getAudioTracks()[0],
      { audioPreset: LK.AudioPresets.musicHighQuality, dtx: false, red: true, source: LK.Track.Source.Microphone });
    spur = pub.track;
    await raum.startAudio();
    meldeEinwilligung();
    frames = 0; stuecke = 0; gesendet = 0; bestaetigt = 0; marke = null; markeOffen = false; kannTon = false;
    await Speicher.clear(); SITZUNG = crypto.getRandomValues(new Uint32Array(1))[0] || 1; nimmtAuf = true; sende();
    try { wach = await navigator.wakeLock.request("screen"); } catch (e) {}
    wartet = false; clearInterval(warteTakt); document.title = "Zu Gast im Podcast";
    show("vorher", false); show("warteraum", false); show("drin"); lage();
    if (NAME) $("ich").textContent = NAME;
    takt = setInterval(messe, 50);
    window.onbeforeunload = e => { if (fertig()) return; e.preventDefault(); e.returnValue = ""; };
  } catch (e) {
    if (raum) { try { await raum.disconnect(); } catch (x) {} raum = null; }
    $("fehler").textContent = "Das hat nicht geklappt: " + (e && e.message ? e.message : e);
    $("los").disabled = false;
    if (wartet) {                  // der Browser will einen Klick, oder das Netz war kurz weg
      clearInterval(warteTakt); show("wnotfall"); $("wrein").disabled = false;
      $("wstand").textContent = "Die beiden warten auf dich"; $("whinweis").textContent = "Klick auf „Jetzt beitreten“, dann seid ihr verbunden.";
    }
  }
}

let stand = null;
// Bild: nur zum Sehen. Das Bild der beiden groß, das eigene klein in der Ecke. Nichts davon wird aufgenommen.
let kannBild = false, kamera = false;
function bilder() {
  if (!raum) return;
  let ihres = false;
  raum.remoteParticipants.forEach(p => p.videoTrackPublications.forEach(v => { if (v.isSubscribed && !v.isMuted && v.track) ihres = true; }));
  $("bild").hidden = !ihres; $("keinbild").hidden = ihres; $("selbst").hidden = !kamera;
  show("bilder", ihres || kamera);
}
async function schalteKamera() {
  if (!raum) return;
  $("kamera").disabled = true;
  const an = !kamera;
  try {
    // klein gehalten (640 × 360, 24 Bilder, höchstens 0,5 Mbit/s): Der Ton hat immer Vorrang
    await raum.localParticipant.setCameraEnabled(an, { resolution: { width: 640, height: 360, frameRate: 24 } },
      { videoEncoding: { maxBitrate: 500000, maxFramerate: 24 }, simulcast: false });
    kamera = an;
    const pub = raum.localParticipant.getTrackPublication(LK.Track.Source.Camera);
    if (pub && pub.track) { an ? pub.track.attach($("selbst")) : pub.track.detach($("selbst")); }
    $("kamerahinweis").textContent = "Kamera: Dein Bild sehen nur die beiden, live. Aufgenommen wird nur dein Ton.";
  } catch (e) {
    kamera = false;
    $("kamerahinweis").textContent = "Die Kamera lässt sich nicht einschalten. Erlaube sie im Browser (Schloss neben der Adresse) und versuch es noch einmal.";
  }
  $("kamera").textContent = kamera ? "Kamera ausschalten" : "Kamera einschalten";
  $("kamera").disabled = false;
  bilder();
}

function lage() {
  if (!raum || $("drin").hidden) return;
  const da = raum.remoteParticipants.size > 0, rec = da && stand && stand.rec;
  const vorbei = da && !rec && (marke !== null || markeOffen);         // es lief schon eine Aufnahme, sie ist zu Ende
  $("punkt").className = "dot " + (rec ? "rec" : da ? "on" : "");
  $("stand").textContent = rec ? "Aufnahme läuft" : vorbei ? "Die Aufnahme ist fertig" : da ? "Verbunden, ihr hört euch" : "Warte auf die beiden …";
  show("uhr", !!rec); if (rec) $("uhr").textContent = zeit(stand.t);
  $("titel").textContent = stand && stand.titel ? stand.titel : "";
  $("hinweis").textContent = rec ? "Alles, was du sagst, ist jetzt in der Folge."
    : vorbei ? (!kannTon ? "Ihr könnt noch reden. Lass die Seite bitte offen, bis die beiden den Raum schließen."
        : angekommen() ? "Dein Ton ist bei den beiden angekommen. Du musst nichts weiter tun." : "Dein Ton wird noch übertragen. Lass die Seite bitte kurz offen.")
    : da ? "Die Aufnahme läuft noch nicht. Ihr könnt euch schon unterhalten." : "Sobald die beiden da sind, hört ihr euch.";
  zeigeMitschnitt();
}
// Nichts mehr zu retten: Entweder lief keine Aufnahme, oder ihr Ton liegt vollständig bei den beiden.
function fertig() { return !(stand && stand.rec) && !markeOffen && (marke === null || bestaetigt >= marke); }

async function verlassen() {
  if (!confirm(fertig() ? "Gespräch wirklich verlassen?" : "Dein Ton ist noch nicht ganz bei den beiden. Trotzdem verlassen?")) return;
  await beenden();
}

let beendet = false;
async function beenden() {
  if (beendet) return; beendet = true;
  nimmtAuf = false;
  try { await raum.disconnect(); } catch (e) {}
  if (strom) strom.getTracks().forEach(t => t.stop());
  if (wach) try { wach.release(); } catch (e) {}
  if (takt) clearInterval(takt);
  await schreibt;
  show("drin", false);
  if (fertig()) {                // alles ist drüben (oder es lief keine Aufnahme): Der Gast muss nichts sichern
    await Speicher.clear().catch(() => {});
    window.onbeforeunload = null;
    if (marke === null) $("danketext").textContent = "Es lief keine Aufnahme. Du kannst diese Seite schließen.";
    show("danke");
    return;
  }
  danach();
}

async function danach() {
  const teile = await Speicher.all();
  const bytes = teile.reduce((s, b) => s + b.size, 0);
  show("nachher");
  if (!bytes) { $("groesse").textContent = "Es wurde nichts aufgenommen."; $("sichern").disabled = true; return; }
  $("groesse").textContent = "Länge " + zeit(bytes / 2 / rate) + ", etwa " + Math.max(1, Math.round(bytes / 1e6)) + " MB.";
  $("sichern").onclick = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([wavKopf(bytes, rate), ...teile], { type: "audio/wav" }));
    const jetzt = new Date();
    a.download = (NAME || "Gast") + " – Tonspur " + String(jetzt.getHours()).padStart(2, "0") + "-" + String(jetzt.getMinutes()).padStart(2, "0") + ".wav";
    a.click();
    $("gesichert").textContent = "Die Datei liegt jetzt in deinem Download-Ordner. Wenn sie bei den beiden angekommen ist, kannst du sie hier löschen.";
    show("loeschen"); window.onbeforeunload = null;
  };
  $("loeschen").onclick = async () => { if (confirm("Die Aufnahme von diesem Gerät löschen?")) { await Speicher.clear(); $("gesichert").textContent = "Gelöscht."; $("sichern").disabled = true; show("loeschen", false); } };
}

(async function start() {
  if (!URL_ || !TOKEN || !LK || !ERLAUBT || TOKEN.split(".").length !== 3) { show("kaputt"); return; }   // nur zu LiveKit, nirgendwohin sonst
  let ende = 0; try { ende = JSON.parse(atob(TOKEN.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).exp || 0; } catch (e) {}
  if (ende && ende * 1000 < Date.now()) { show("abgelaufen"); return; }
  if (WARTE) show("loshinweis");
  if (q.get("j") === "1") elternKlausel();
  if (um) { zeigeTermin(); setInterval(() => { if (!$("vorher").hidden) zeigeTermin(); }, 1000); $("kalender").onclick = kalender; }
  if (NAME) $("hallo").textContent = "Schön, dass du dabei bist, " + NAME;
  await Speicher.open();
  show("vorher");
  $("ok3").onchange = () => { if (strom) mikrofon($("geraet").value).catch(() => {}); };
  $("mikro").onclick = async () => {
    try { await mikrofon(); show("wahl"); $("mikro").hidden = true; $("mikrotext").textContent = "Mikrofon ist bereit."; pruefe(); }
    catch (e) { $("mikrotext").textContent = "Der Browser gibt das Mikrofon nicht frei. Erlaube es in der Adresszeile und lade die Seite neu."; $("mikrotext").className = "soft warn"; }
  };
  $("geraet").onchange = () => mikrofon($("geraet").value).catch(() => {});
  $("los").onclick = beitreten;
  $("wrein").onclick = () => { $("wrein").disabled = true; eintreten(); };
  $("ende").onclick = verlassen;
  $("kamera").onclick = schalteKamera;
  $("stumm").onclick = async () => { stumm = !stumm; if (werk) werk.port.postMessage({ stumm }); if (spur) { stumm ? await spur.mute() : await spur.unmute(); } $("stumm").textContent = stumm ? "Stumm · wieder einschalten" : "Stumm schalten"; $("stumm").classList.toggle("an", stumm); };
  $("hand").onclick = () => { if (raum) raum.localParticipant.publishData(new TextEncoder().encode("hand"), { reliable: true, topic: "gast" }); $("hand").textContent = "Gemeldet"; setTimeout(() => $("hand").textContent = "Ich will was sagen", 4000); };
})();
