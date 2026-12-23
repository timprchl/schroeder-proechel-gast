{
  const $ = id => document.getElementById(id), alle = s => [...document.querySelectorAll(s)], G = GAST;
  document.documentElement.style.setProperty("--gast", G.farbe);
  document.documentElement.style.setProperty("--auf-gast", G.aufFarbe);
  document.documentElement.style.setProperty("--gast-s", G.schriftFarbe);

  // Nach oben, ohne den Code im Link zu überschreiben
  $("hoch").addEventListener("click", e => { e.preventDefault(); scrollTo({ top: 0, behavior: "smooth" }); });

  // Name im dritten Kreis, lange Namen werden kleiner
  const teile = G.name.split(" "), gr = Math.min(44, 390 / Math.max(...teile.map(w => w.length)));
  teile.forEach((w, i) => {
    const t = document.createElementNS("http://www.w3.org/2000/svg", "text");
    t.setAttribute("y", (i - (teile.length - 1) / 2) * gr * 1.1 + gr * .3 - 15);
    t.setAttribute("x", 27); t.style.fontSize = gr + "px"; t.textContent = w; $("name").append(t);
  });
  $("grund").replaceChildren(...$("grund").textContent.split(" ").flatMap(w => { const s = document.createElement("span"); s.textContent = w; return [s, " "]; }));

  // Bühne: Fiete und Tim, dann die Schnittmenge, dann der Gast, dessen Kreis den Bildschirm füllt
  const idee = $("idee"), saetze = alle(".saetze p"), woerter = alle("#grund span");
  const ruhig = matchMedia("(prefers-reduced-motion: reduce)");
  const weich = t => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };
  const setz = (k, x, y, r) => alle("#kreise ." + k).forEach(c => { c.setAttribute("cx", x); c.setAttribute("cy", y); c.setAttribute("r", Math.max(0, r)); });
  let hoch = false, stand = 0, laeuft = false;
  const male = p => {
    const nah = 1 - weich((p - .3) / .18), da = weich((p - .54) / .14), voll = weich((p - .8) / .19) ** 2;
    const [wx, wy] = hoch ? [20, 130] : [140, 0];
    const ax = -99 - wx * nah, ay = -89 - (wy - (hoch ? 0 : 75)) * nah, bx = 67 + wx * nah, by = 80 + (hoch ? wy : -85) * nah;
    setz("A", ax, ay, 209); setz("B", bx, by, 197);
    document.querySelector(".tA").setAttribute("transform", `translate(${ax + 99} ${ay + 89})`);
    document.querySelector(".tB").setAttribute("transform", `translate(${bx - 67} ${by - 80})`);
    const erst = weich((p - .13) / .07);
    $("gA").style.opacity = nah < 1 ? 1 - .7 * nah * erst : 1 - .7 * erst;
    $("gB").style.opacity = 1 - .7 * (1 - erst) * nah * weich(p / .05);
    $("oe").style.opacity = weich((p - .46) / .04);
    const gx = 215 + (hoch ? 120 : 260) * (1 - da) - 195 * voll, gy = -175 - 170 * (1 - da) + 175 * voll;
    setz("G", gx, gy, 165 * da + 1500 * voll);
    $("name").setAttribute("transform", `translate(${gx} ${gy}) scale(${da})`);
    $("name").style.opacity = 1 - voll * 6; $("schnitt").style.opacity = 1 - voll * 8;
    const n = p > .84 ? -1 : p >= .58 ? 3 : p >= .34 ? 2 : p >= .16 ? 1 : 0;
    saetze.forEach((s, i) => s.classList.toggle("an", i === n));
  };
  const ziel = () => Math.min(1, Math.max(0, -idee.getBoundingClientRect().top / (idee.offsetHeight - innerHeight)));
  const lauf = () => {
    const z = ziel(), d = z - stand;
    stand = Math.abs(d) < .0005 ? z : stand + d * .16;
    male(stand);
    if (stand !== z) requestAnimationFrame(lauf); else laeuft = false;
  };
  const beiScroll = () => {
    if (ruhig.matches) return;
    if (!laeuft) { laeuft = true; requestAnimationFrame(lauf); }
    const r = $("grund").getBoundingClientRect(), a = (innerHeight * .82 - r.top) / (r.height + innerHeight * .22);
    woerter.forEach((w, i) => w.classList.toggle("matt", i / woerter.length > a));
  };
  const richte = () => {
    hoch = innerWidth < innerHeight * .85;
    $("kreise").setAttribute("viewBox", hoch ? "-345 -440 740 860" : "-460 -390 960 700");
    idee.classList.toggle("still", ruhig.matches);
    if (ruhig.matches) { male(.74); woerter.forEach(w => w.classList.remove("matt")); } else { stand = ziel(); male(stand); beiScroll(); }
  };
  addEventListener("scroll", beiScroll, { passive: true });
  addEventListener("resize", richte);
  ruhig.addEventListener("change", richte);
  richte();

  // Hörproben: immer nur eine gleichzeitig, Balken zum Springen
  Object.assign($("probe").dataset, G.probe);
  const zeit = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
  const bild = an => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${an ? "M6 4h4v16H6zM14 4h4v16h-4z" : "M7 4v16l13-8z"}"/></svg>`;
  let spielt = null;
  alle(".spieler").forEach(s => {
    const d = s.dataset, [m, sek] = d.zeit.split(":").map(Number), lang = m * 60 + sek;
    s.innerHTML = `<button>${bild(false)}</button><div><p><span></span><time>${d.zeit}</time></p><input type="range" min="0" max="${lang}" step="0.1" value="0"></div>`;
    const knopf = s.querySelector("button"), balken = s.querySelector("input"), uhr = s.querySelector("time");
    s.querySelector("span").textContent = d.name;
    knopf.setAttribute("aria-label", "Abspielen: " + d.name); balken.setAttribute("aria-label", "Stelle in: " + d.name);
    let ton = null;
    const zeig = t => { balken.value = t; balken.style.setProperty("--stand", t / lang * 100 + "%"); uhr.textContent = t ? `${zeit(t)} / ${d.zeit}` : d.zeit; };
    const hol = () => {
      if (ton) return ton;
      ton = new Audio(d.ton);
      ton.addEventListener("timeupdate", () => zeig(ton.currentTime));
      ton.addEventListener("play", () => { knopf.innerHTML = bild(true); knopf.setAttribute("aria-label", "Anhalten: " + d.name); });
      ton.addEventListener("pause", () => { knopf.innerHTML = bild(false); knopf.setAttribute("aria-label", "Abspielen: " + d.name); });
      ton.addEventListener("ended", () => { ton.currentTime = 0; zeig(0); });
      return ton;
    };
    knopf.addEventListener("click", () => {
      hol();
      if (!ton.paused) { ton.pause(); return; }
      if (spielt && spielt !== ton) spielt.pause();
      spielt = ton;
      ton.play().catch(() => { uhr.textContent = "nicht verfügbar"; });
    });
    balken.addEventListener("input", () => { const t = +balken.value; hol().currentTime = t; zeig(t); });
  });

  // Margot: Wort für Wort mitlesen, der Kreis der Person, die spricht, bewegt sich zur Stimme
  const kreise = { Fiete: ["mA", 209], Tim: ["mB", 197], Margot: ["mM", 120] }, gross = { Fiete: 1, Tim: 1, Margot: 1 };
  const buehne = $("auftritt"), rufen = $("rufen"), anfang = [$("wer").textContent, $("satz").textContent];
  const auftritt = new Audio($("auftritt").dataset.ton);
  auftritt.preload = "none";
  let zeile = -1;
  const takt = () => {
    const t = auftritt.currentTime, an = !auftritt.paused && !auftritt.ended;
    const n = an || t ? MARGOT.zeilen.reduce((letzte, z, i) => t >= z[2][0][1] - .12 ? i : letzte, 0) : -1;
    if (n !== zeile) {
      zeile = n;
      $("wer").textContent = n < 0 ? anfang[0] : MARGOT.zeilen[n][0];
      if (n < 0) $("satz").textContent = anfang[1];
      else $("satz").replaceChildren(...MARGOT.zeilen[n][2].flatMap(([w]) => { const s = document.createElement("span"); s.textContent = w; return [s, " "]; }));
    }
    if (n >= 0) $("satz").querySelectorAll("span").forEach((s, i) => s.classList.toggle("da", t >= MARGOT.zeilen[n][2][i][1] - .06));
    let ruhe = true;
    for (const [wer, [k, r]] of Object.entries(kreise)) {
      const spricht = an && n >= 0 && MARGOT.zeilen[n][0] === wer && t < MARGOT.zeilen[n][1] + .1;
      const ziel = spricht && !ruhig.matches ? (wer === "Margot" ? 1.12 : 1) + (wer === "Margot" ? .34 : .12) * (MARGOT.pegel[Math.floor(t * 25)] || 0) / 9 : 1;
      gross[wer] += (ziel - gross[wer]) * .22;
      if (Math.abs(gross[wer] - 1) > .002) ruhe = false; else if (!an) gross[wer] = 1;
      alle("#auftritt ." + k).forEach(c => c.setAttribute("r", r * gross[wer]));
    }
    if (an) rufen.textContent = "Anhalten · " + zeit(Math.max(0, auftritt.duration - t || 0));
    if (an || !ruhe) requestAnimationFrame(takt);
  };
  const starte = ton => { if (spielt && spielt !== ton) spielt.pause(); spielt = ton; return ton.play(); };
  auftritt.addEventListener("play", () => { buehne.classList.add("spricht"); requestAnimationFrame(takt); });
  auftritt.addEventListener("pause", () => { buehne.classList.remove("spricht"); rufen.textContent = auftritt.ended ? "Noch einmal hören" : "Weiter hören"; });
  rufen.addEventListener("click", () => { if (auftritt.paused) starte(auftritt).catch(() => { rufen.textContent = "Ton nicht verfügbar"; }); else auftritt.pause(); });
  alle(".zitate button").forEach(b => {
    const ton = new Audio(b.dataset.ton);
    ton.preload = "none";
    ton.addEventListener("play", () => b.classList.add("an"));
    ton.addEventListener("pause", () => b.classList.remove("an"));
    b.addEventListener("click", () => { if (ton.paused) { ton.currentTime = 0; starte(ton).catch(() => {}); } else ton.pause(); });
  });

  // Folgenliste aus folgen.js, für alle Gästeseiten dieselbe Datei
  $("liste").replaceChildren(...FOLGEN.map(f => {
    const a = document.createElement("article"), links = document.createElement("div"), nr = String(f.nummer).padStart(2, "0");
    const setze = (tag, text) => { const e = document.createElement(tag); e.textContent = text; return e; };
    const bild = new Image(); bild.src = `marken/folge-${nr}.svg`; bild.alt = "";
    for (const [name, url] of [["Spotify", f.spotify], ["YouTube", f.youtube]]) {
      if (!url) continue;
      const l = setze("a", name); l.href = url; l.setAttribute("aria-label", `Folge ${f.nummer} auf ${name}`); links.append(l);
    }
    a.append(bild, setze("p", "Folge " + nr), setze("h3", f.titel), links);
    return a;
  }));
  const schieb = r => $("liste").scrollBy({ left: r * 348, behavior: ruhig.matches ? "auto" : "smooth" });
  $("zurueck").addEventListener("click", () => schieb(-1));
  $("weiter").addEventListener("click", () => schieb(1));
  $("liste").addEventListener("keydown", e => { if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); schieb(e.key === "ArrowRight" ? 1 : -1); } });
}
