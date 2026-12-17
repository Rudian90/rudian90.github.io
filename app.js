/* Platehylla — personlig CD/LP-samling. All data lagres lokalt i IndexedDB. */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const MB = "https://musicbrainz.org/ws/2";
  const CAA = "https://coverartarchive.org";

  const state = {
    records: [], sort: "artist", fmt: "all", q: "",
    editing: null, coverBlob: null, coverUrl: null, coverChanged: false,
  };
  try {
    const v = JSON.parse(localStorage.getItem("platehylla.view") || "{}");
    if (v.sort) state.sort = v.sort;
    if (v.fmt) state.fmt = v.fmt;
  } catch (e) {}

  /* ---------------- IndexedDB ---------------- */
  let dbp = null;
  function openDb() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open("platehylla", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("records", { keyPath: "id" });
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return dbp;
  }
  async function tx(mode, fn) {
    const db = await openDb();
    return new Promise((res, rej) => {
      const t = db.transaction("records", mode);
      const store = t.objectStore("records");
      let out;
      Promise.resolve(fn(store)).then((v) => { out = v; });
      t.oncomplete = () => res(out);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error || new Error("Lagring avbrutt"));
    });
  }
  const getAll = () => tx("readonly", (s) => new Promise((res) => { const r = s.getAll(); r.onsuccess = () => res(r.result || []); }));
  const putRec = (rec) => tx("readwrite", (s) => { s.put(rec); });
  const delRec = (id) => tx("readwrite", (s) => { s.delete(id); });

  async function load() {
    try { state.records = await getAll(); }
    catch (e) { state.records = []; toast("Kunne ikke åpne samlingen på denne enheten."); }
    render();
  }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  /* ---------------- Cover object URLs ---------------- */
  const urlCache = new Map();
  function coverSrc(r) {
    if (r.cover instanceof Blob) {
      let u = urlCache.get(r.id);
      if (!u || u.blob !== r.cover) {
        if (u) URL.revokeObjectURL(u.url);
        u = { blob: r.cover, url: URL.createObjectURL(r.cover) };
        urlCache.set(r.id, u);
      }
      return u.url;
    }
    return r.coverUrl || "";
  }

  /* ---------------- Sorting ---------------- */
  const FMTS = ["LP", "CD"];
  function fmtsOf(r) {
    const f = Array.isArray(r.formats) ? r.formats.filter((x) => FMTS.includes(x)) : [];
    return f.length ? FMTS.filter((x) => f.includes(x)) : [r.format === "CD" ? "CD" : "LP"];
  }
  const fmtLabel = (r) => fmtsOf(r).join(" + ");
  const sortKey = (s) => (s || "").trim().replace(/^(the|de|die|les|la)\s+/i, "").toLocaleLowerCase("nb");
  const coll = new Intl.Collator("nb", { sensitivity: "base", numeric: true });
  const yr = (r) => Number(r.year) || 9999;
  function visible() {
    const q = state.q.trim().toLocaleLowerCase("nb");
    return state.records.filter((r) =>
      (state.fmt === "all" || fmtsOf(r).includes(state.fmt)) &&
      (!q || (r.artist || "").toLocaleLowerCase("nb").includes(q) || (r.album || "").toLocaleLowerCase("nb").includes(q)));
  }
  function groups(list) {
    if (state.sort === "new") return [{ label: null, items: list.slice().sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0)) }];
    if (state.sort === "year") {
      list = list.slice().sort((a, b) => yr(a) - yr(b) || coll.compare(sortKey(a.artist), sortKey(b.artist)));
      const m = new Map();
      for (const r of list) {
        const y = Number(r.year);
        const k = y ? Math.floor(y / 10) * 10 + "-tallet" : "Ukjent år";
        if (!m.has(k)) m.set(k, []);
        m.get(k).push(r);
      }
      return [...m].map(([label, items]) => ({ label, items }));
    }
    list = list.slice().sort((a, b) => coll.compare(sortKey(a.artist), sortKey(b.artist)) || yr(a) - yr(b) || coll.compare(a.album || "", b.album || ""));
    const m = new Map();
    for (const r of list) {
      let c = sortKey(r.artist).charAt(0).toLocaleUpperCase("nb");
      if (!/\p{L}/u.test(c)) c = "#";
      if (!m.has(c)) m.set(c, []);
      m.get(c).push(r);
    }
    return [...m].map(([label, items]) => ({ label, items, byArtist: true }));
  }
  const initials = (s) => (s || "?").split(/\s+/).slice(0, 2).map((w) => w[0] || "").join("");
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

  /* ---------------- Render ---------------- */
  function render() {
    const all = state.records;
    const lp = all.filter((r) => fmtsOf(r).includes("LP")).length;
    const cd = all.filter((r) => fmtsOf(r).includes("CD")).length;
    const artists = new Set(all.map((r) => sortKey(r.artist))).size;
    const st = $("stats"); st.textContent = "";
    [[all.length, "plater"], [lp, "LP"], [cd, "CD"], [artists, "artister"]].forEach(([n, t]) => {
      const s = el("span"); const b = el("b", null, String(n)); s.append(b, " " + t); st.append(s);
    });
    document.querySelectorAll("#sortSeg button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.sort === state.sort)));
    document.querySelectorAll("#fmtSeg button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.fmt === state.fmt)));

    const list = $("list"); list.textContent = "";
    if (!all.length) {
      const e = el("div", "empty");
      e.append(el("h2", null, "Hylla er tom"),
        el("p", null, "Trykk «Legg til plate» og skann strekkoden på baksiden. Artist, album, år og cover hentes automatisk."));
      const b = el("button", "btn primary", "+ Legg til første plate"); b.type = "button"; b.onclick = () => openForm(null);
      e.append(b); list.append(e); return;
    }
    const v = visible();
    if (!v.length) {
      const e = el("div", "empty"); e.append(el("h2", null, "Ingen treff"), el("p", null, "Prøv et annet søk eller format.")); list.append(e); return;
    }
    for (const g of groups(v)) {
      const bin = el("section", "bin");
      if (g.label) { const t = el("div", "tab", g.label); t.append(el("small", null, String(g.items.length))); bin.append(t); }
      if (g.byArtist) {
        const by = new Map();
        for (const r of g.items) { const k = sortKey(r.artist); if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
        for (const items of by.values()) { bin.append(el("div", "artist-row", items[0].artist || "Ukjent artist"), grid(items)); }
      } else bin.append(grid(g.items));
      list.append(bin);
    }
  }
  function grid(items) {
    const g = el("div", "grid");
    for (const r of items) {
      const b = el("button", "card"); b.type = "button";
      const c = el("div", "cover");
      const src = coverSrc(r);
      if (src) { const i = el("img"); i.loading = "lazy"; i.alt = ""; i.src = src; c.append(i); }
      else { const p = el("div", "ph"); p.append(el("span", null, initials(r.artist))); c.append(p); }
      c.append(el("span", "pill", fmtLabel(r)));
      const m = el("div", "meta");
      m.append(el("div", "al", r.album || "Uten tittel"), el("div", "ar", r.artist || ""), el("div", "yr", r.year ? String(r.year) : "—"));
      b.append(c, m);
      b.setAttribute("aria-label", `${r.artist} – ${r.album}, ${r.year || "ukjent år"}, ${fmtLabel(r)}`);
      b.onclick = () => openDetail(r);
      g.append(b);
    }
    return g;
  }

  /* ---------------- MusicBrainz ---------------- */
  let lastCall = 0;
  async function mb(path) {
    // MusicBrainz tillater ca. 1 forespørsel i sekundet. Ved «travelt» (503) venter vi og prøver igjen.
    for (let attempt = 0; attempt < 3; attempt++) {
      const wait = lastCall + 1100 - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      lastCall = Date.now();
      const res = await fetch(MB + path + (path.includes("?") ? "&" : "?") + "fmt=json", { headers: { Accept: "application/json" } });
      if (res.status === 503) { lastCall = Date.now() + 1500 * (attempt + 1); continue; }
      if (!res.ok) throw new Error("http " + res.status);
      return res.json();
    }
    throw new Error("busy");
  }
  const credit = (ac) => (ac || []).map((a) => (a.name || (a.artist && a.artist.name) || "") + (a.joinphrase || "")).join("").trim();
  const yearOf = (d) => { const y = parseInt(String(d || "").slice(0, 4), 10); return y > 1800 ? y : null; };
  function fmtOf(media) {
    const f = ((media || [])[0] || {}).format || "";
    if (/vinyl/i.test(f)) return "LP";
    if (/cd/i.test(f)) return "CD";
    return null;
  }
  const luceneEsc = (s) => s.replace(/([+\-!(){}\[\]^"~*?:\\\/]|&&|\|\|)/g, "\\$1");

  /* iTunes-søk brukes som reserve når MusicBrainz ikke har plata */
  // iTunes og Deezer svarer ikke på vanlige fetch-kall fra nettlesere (CORS), så vi bruker JSONP.
  let jsonpN = 0;
  function jsonp(url) {
    return new Promise((resolve, reject) => {
      const cb = "__ph_cb" + (++jsonpN);
      const sc = document.createElement("script");
      const done = (fn, v) => { clearTimeout(t); try { delete window[cb]; } catch (e) { window[cb] = undefined; } sc.remove(); fn(v); };
      const t = setTimeout(() => done(reject, new Error("tidsavbrudd")), 10000);
      window[cb] = (data) => done(resolve, data);
      sc.onerror = () => done(reject, new Error("blokkert"));
      sc.src = url + (url.includes("?") ? "&" : "?") + "callback=" + cb;
      document.head.appendChild(sc);
    });
  }
  const itunes = (path) => jsonp("https://itunes.apple.com/" + path + "&country=no");
  const deezer = (path) => jsonp("https://api.deezer.com/" + path + (path.includes("?") ? "&" : "?") + "output=jsonp");
  function fromDeezer(a) {
    return {
      artist: (a.artist && a.artist.name) || "", album: a.title || "", year: null, format: null,
      rgid: null, relid: null, dzid: a.id, type: a.record_type === "compile" ? "Samling" : "",
      thumb: a.cover_medium || null, art: a.cover_xl || a.cover_big || null,
    };
  }
  /* Discogs: best for fysiske utgaver (strekkode per pressing). Krever app-nøkkel. */
  const DISCOGS_KEY = "vIuBcEBSftOeCCEBTFgU";
  const DISCOGS_SECRET = "pSVBLaQWpnFebxfkCyOjUqMphybFWNfx";
  async function discogs(path) {
    const url = "https://api.discogs.com/" + path + (path.includes("?") ? "&" : "?") + `key=${DISCOGS_KEY}&secret=${DISCOGS_SECRET}`;
    const res = await fetch(url, { headers: { Accept: "application/vnd.discogs.v2.discogs+json" } });
    if (res.status === 401) throw new Error("feil nøkkel");
    if (res.status === 429) throw new Error("for mange oppslag");
    if (!res.ok) throw new Error("http " + res.status);
    return res.json();
  }
  const dgName = (n) => String(n || "").replace(/\s*\(\d+\)$/, "").replace(/\*$/, "").trim();
  function dgFmt(list) {
    const f = (list || []).join(" ");
    if (/vinyl|\bLP\b/i.test(f)) return "LP";
    if (/\bCD\b/i.test(f)) return "CD";
    return null;
  }
  function fromDiscogs(r, isMaster) {
    const t = String(r.title || "");
    const i = t.indexOf(" - ");
    return {
      artist: dgName(i > 0 ? t.slice(0, i) : ""), album: i > 0 ? t.slice(i + 3) : t,
      year: Number(r.year) || null, format: isMaster ? null : dgFmt(r.format),
      rgid: null, relid: null, dgid: isMaster ? (r.main_release || null) : r.id, dgm: isMaster ? r.id : (r.master_id || null),
      type: "", thumb: r.thumb || null, art: r.cover_image || null, via: "Discogs",
    };
  }
  async function discogsBarcode(code) {
    const d = await discogs(`database/search?barcode=${encodeURIComponent(code)}&type=release&per_page=10`);
    const seen = new Set(), out = [];
    for (const r of d.results || []) { const k = r.master_id || "r" + r.id; if (!seen.has(k)) { seen.add(k); const o = fromDiscogs(r, false); o.exact = true; out.push(o); } }
    return out;
  }
  async function discogsSearch(artist, album) {
    const q = [artist ? `artist=${encodeURIComponent(artist)}` : "", album ? `release_title=${encodeURIComponent(album)}` : ""].filter(Boolean).join("&");
    let d = await discogs(`database/search?${q}&type=master&per_page=10`);
    let out = (d.results || []).map((r) => fromDiscogs(r, true));
    if (out.length < 3) {
      d = await discogs(`database/search?${q}&type=release&per_page=15`);
      const seen = new Set(out.map((o) => o.dgm));
      for (const r of d.results || []) { const k = r.master_id || "r" + r.id; if (!seen.has(k)) { seen.add(k); out.push(fromDiscogs(r, false)); } }
    }
    return out;
  }
  async function discogsOrigYear(o) {
    if (!o.dgm) return null;
    try { const m = await discogs(`masters/${o.dgm}`); return Number(m.year) || null; } catch (e) { return null; }
  }
  function tracksFromDiscogsList(list) {
    const out = [];
    for (const t of list || []) {
      if (t.type_ && t.type_ !== "track") continue;
      const pos = String(t.position || "");
      let d = 1;
      const m = pos.match(/^(?:CD|Disc\s*)?(\d+)[-.]/i);
      if (m) d = Number(m[1]);
      else if (/^[A-Z]/i.test(pos)) d = Math.floor((pos.toUpperCase().charCodeAt(0) - 65) / 2) + 1;
      const dm = String(t.duration || "").match(/^(\d+):(\d{2})$/);
      out.push({ d, p: pos, t: t.title || "", s: dm ? Number(dm[1]) * 60 + Number(dm[2]) : null });
    }
    return out;
  }
  async function tracksFromDiscogs(src) {
    if (src.dgid) { const r = await discogs(`releases/${src.dgid}`); const l = tracksFromDiscogsList(r.tracklist); if (l.length) return l; }
    if (src.dgm) { const r = await discogs(`masters/${src.dgm}`); return tracksFromDiscogsList(r.tracklist); }
    return [];
  }
  let searchLog = [];
  function fromItunes(r) {
    const art = r.artworkUrl100 || "";
    return {
      artist: r.artistName || "", album: (r.collectionName || "").replace(/ - (Single|EP)$/i, ""),
      year: yearOf(r.releaseDate), format: null, rgid: null, relid: null, itid: r.collectionId || null,
      type: r.collectionType === "Compilation" ? "Samling" : "",
      thumb: art || null, art: art ? art.replace(/\d+x\d+bb/, "600x600bb") : null,
    };
  }
  const keyOf = (o) => (o.artist + "|" + o.album).toLocaleLowerCase("nb").replace(/[^\p{L}\p{N}|]/gu, "");
  function merge(...lists) {
    const seen = new Set(), out = [];
    for (const l of lists) for (const o of l || []) { const k = keyOf(o); if (!seen.has(k)) { seen.add(k); out.push(o); } }
    return out;
  }

  async function lookupBarcode(code) {
    const res = await lookupBarcodeRaw(code);
    res.forEach((o) => { o.barcode = code; });
    return res;
  }
  async function lookupBarcodeRaw(code) {
    let out = [], mbBusy = false;
    // 1) Discogs først: har strekkoden for hver enkelt utgave
    try {
      out = await discogsBarcode(code);
      for (const o of out.slice(0, 3)) { const y = await discogsOrigYear(o); if (y) o.year = y; }
    } catch (e) {}
    // 2) MusicBrainz
    if (!out.length) {
      try {
        const data = await mb(`/release/?query=barcode:${encodeURIComponent(code)}&limit=10`);
        const rels = (data.releases || []).filter((r) => r.barcode === code);
        const seen = new Map();
        for (const r of rels) {
          const rg = r["release-group"] || {};
          const key = rg.id || r.id;
          if (seen.has(key)) continue;
          seen.set(key, {
            artist: credit(r["artist-credit"]), album: rg.title || r.title,
            year: null, releaseYear: yearOf(r.date), format: fmtOf(r.media),
            rgid: rg.id || null, relid: r.id,
          });
        }
        out = [...seen.values()];
        // Hent original utgivelsesår for albumet (første utgivelse)
        for (const o of out.slice(0, 3)) {
          if (!o.rgid) { o.year = o.releaseYear; continue; }
          try { const rg = await mb(`/release-group/${o.rgid}`); o.year = yearOf(rg["first-release-date"]) || o.releaseYear; }
          catch (e) { o.year = o.releaseYear; }
        }
      } catch (e) { if (e.message === "busy") mbBusy = true; }
    }
    if (!out.length) {
      try {
        const d = await itunes(`lookup?upc=${encodeURIComponent(code)}&entity=album`);
        out = (d.results || []).filter((r) => r.wrapperType === "collection").map(fromItunes);
      } catch (e) {}
    }
    if (!out.length) {
      try {
        const d = await deezer(`album/upc:${encodeURIComponent(code)}`);
        if (d && d.id && !d.error) { const o = fromDeezer(d); o.year = yearOf(d.release_date); out = [o]; }
      } catch (e) {}
    }
    if (!out.length && mbBusy) throw new Error("busy");
    return out;
  }
  async function searchAlbum(artist, album) {
    const mapRg = (min) => (data) => (data["release-groups"] || [])
      .filter((g) => (g.score || 0) >= min)
      .map((g) => ({
        artist: credit(g["artist-credit"]), album: g.title, year: yearOf(g["first-release-date"]),
        format: null, rgid: g.id, relid: null,
        type: ((g["secondary-types"] || []).includes("Compilation") ? "Samling" : g["primary-type"] || ""),
      }));
    let strict = [], loose = [], apple = [], dz = [], dg = [], mbBusy = false;
    searchLog = [];
    // 1) Discogs først: fysiske utgaver, merket LP/CD
    try { dg = await discogsSearch(artist, album); searchLog.push(`Discogs: ${dg.length}`); }
    catch (e) { searchLog.push(`Discogs: ${e.message}`); }
    // 2) MusicBrainz når Discogs gir få treff
    if (dg.length < 3) {
      // Nøyaktig søk
      const parts = [];
      if (album) parts.push(`releasegroup:"${luceneEsc(album)}"`);
      if (artist) parts.push(`artist:"${luceneEsc(artist)}"`);
      try { strict = mapRg(60)(await mb(`/release-group/?query=${encodeURIComponent(parts.join(" AND "))}&limit=12`)); }
      catch (e) { mbBusy = e.message === "busy"; searchLog.push(mbBusy ? "MusicBrainz: travel" : "MusicBrainz: feil"); }
      // Løsere søk: ordene hver for seg, tåler skrivefeil
      if (strict.length < 3 && !mbBusy) {
        const words = (s) => s.split(/\s+/).filter(Boolean).map((w) => luceneEsc(w) + (w.length > 4 ? "~" : "")).join(" ");
        const lp = [];
        if (album) lp.push(`releasegroup:(${words(album)})`);
        if (artist) lp.push(`artist:(${words(artist)})`);
        try { loose = mapRg(50)(await mb(`/release-group/?query=${encodeURIComponent(lp.join(" AND "))}&limit=12`)); } catch (e) {}
      }
      if (!mbBusy) searchLog.push(`MusicBrainz: ${strict.length + loose.length}`);
    }
    // 3) Reserve: iTunes og Deezer
    if (strict.length + loose.length + dg.length < 3) {
      try {
        const d = await itunes(`search?term=${encodeURIComponent([artist, album].filter(Boolean).join(" "))}&entity=album&limit=10`);
        apple = (d.results || []).map(fromItunes);
        searchLog.push(`iTunes: ${apple.length}`);
      } catch (e) { searchLog.push(`iTunes: ${e.message}`); }
      try {
        const q = [artist ? `artist:"${artist}"` : "", album ? `album:"${album}"` : ""].filter(Boolean).join(" ");
        let d = await deezer(`search/album?q=${encodeURIComponent(q)}&limit=10`);
        if (!(d.data || []).length) d = await deezer(`search/album?q=${encodeURIComponent([artist, album].filter(Boolean).join(" "))}&limit=10`);
        dz = (d.data || []).map(fromDeezer);
        searchLog.push(`Deezer: ${dz.length}`);
      } catch (e) { searchLog.push(`Deezer: ${e.message}`); }
    }
    const all = merge(dg, strict, loose, apple, dz).slice(0, 15);
    if (!all.length && mbBusy && !dg.length) throw new Error("busy");
    return all;
  }
  function caaThumb(o) {
    if (o.thumb) return o.thumb;
    return o.relid ? `${CAA}/release/${o.relid}/front-250` : o.rgid ? `${CAA}/release-group/${o.rgid}/front-250` : "";
  }
  async function fetchCover(o) {
    const urls = [];
    if (o.art) urls.push(o.art);
    if (o.relid) urls.push(`${CAA}/release/${o.relid}/front-500`);
    if (o.rgid) urls.push(`${CAA}/release-group/${o.rgid}/front-500`);
    for (const u of urls) {
      try {
        const res = await fetch(u);
        if (res.ok) { const b = await res.blob(); if (b.size > 0 && /^image\//.test(b.type)) return { blob: b, url: null }; }
      } catch (e) {
        // Nedlasting blokkert: bruk lenken direkte som bildekilde
        return { blob: null, url: u };
      }
    }
    return null;
  }

  /* ---------------- Finder UI ---------------- */
  function setFind(msg, err) { const s = $("findStatus"); s.textContent = msg || ""; s.className = "status" + (err ? " err" : ""); }
  function netErr(e) {
    if (!navigator.onLine) return "Du er ikke på nett. Fyll inn feltene selv, eller prøv igjen senere.";
    if (e && e.message === "busy") return "Musikkdatabasen er travel akkurat nå. Prøv igjen om litt.";
    return "Fikk ikke kontakt med musikkdatabasen. Prøv igjen, eller fyll inn selv.";
  }
  function showResults(list) {
    const ul = $("results"); ul.textContent = "";
    for (const o of list) {
      const li = el("li"); const b = el("button"); b.type = "button";
      const th = el("div", "th"); const src = caaThumb(o);
      if (src) { const i = el("img"); i.alt = ""; i.loading = "lazy"; i.src = src; i.onerror = () => i.remove(); th.append(i); }
      const txt = el("div");
      txt.append(el("div", "t", o.album), el("div", "s", [o.artist, o.year, o.type && o.type !== "Album" ? o.type : "", o.format, o.via].filter(Boolean).join(" · ")));
      b.append(th, txt); b.onclick = () => choose(o);
      li.append(b); ul.append(li);
    }
  }
  async function choose(o) {
    state.source = { rgid: o.rgid || null, relid: o.relid || null, dzid: o.dzid || null, itid: o.itid || null, dgid: o.dgid || null, dgm: o.dgm || null,
      exact: !!o.exact, barcode: o.barcode || null };
    $("fArtist").value = o.artist || "";
    $("fAlbum").value = o.album || "";
    if (o.year) $("fYear").value = o.year;
    if (o.format && !state.editing) setFormFmts([o.format]);
    $("results").textContent = "";
    let edNote = "";
    if (o.exact && o.dgid && !state.editing) {
      try {
        const ed = await editionFromDiscogs(o.dgid);
        const got = [];
        if (ed.color && !$("fColor").value) { $("fColor").value = ed.color; got.push("vinylfarge"); }
        if (ed.limited && !$("fLimited").checked) { $("fLimited").checked = true; got.push("begrenset opplag"); }
        if (ed.numbered && !$("fNumber").value) { $("fNumber").placeholder = "Nummerert utgave: skriv nummeret ditt"; }
        if (got.length || ed.numbered) { $("edition").open = true; syncEditionUi(); }
        if (got.length) edNote = ` Hentet ${got.join(" og ")} fra Discogs.`;
      } catch (e) {}
    }
    if (o.via === "Discogs" && o.dgm && !o.origChecked) {
      o.origChecked = true; const y = await discogsOrigYear(o); if (y) $("fYear").value = y;
    }
    if (!o.year && o.dzid) {
      try { const d = await deezer(`album/${o.dzid}`); const y = yearOf(d.release_date); if (y) $("fYear").value = y; } catch (e) {}
    }
    if (!o.year && o.rgid) {
      try { const rg = await mb(`/release-group/${o.rgid}`); const y = yearOf(rg["first-release-date"]); if (y) $("fYear").value = y; } catch (e) {}
    }
    setFind("Henter cover …");
    const c = await fetchCover(o).catch(() => null);
    const dupes = findDupes($("fArtist").value, $("fAlbum").value, state.editing && state.editing.id);
    const dupNote = dupes.length ? " Obs: " + dupText(dupes) : "";
    if (c) { state.coverBlob = c.blob; state.coverUrl = c.url; state.coverChanged = true; showPhoto(c.blob ? URL.createObjectURL(c.blob) : c.url); updateAdjust(); setFind("Fylt ut. Sjekk og trykk Lagre." + edNote + dupNote, !!dupes.length); }
    else if (state.coverChanged && state.coverBlob) setFind("Fylt ut. Bruker bildet ditt som cover." + edNote + dupNote, !!dupes.length);
    else setFind("Fylt ut. Fant ikke cover, så ta gjerne et eget bilde." + edNote + dupNote, !!dupes.length);
  }
  async function doBarcode(code) {
    code = String(code || "").replace(/\D/g, "");
    if (code.length < 8) { setFind("Strekkoden må ha minst 8 siffer.", true); return; }
    setFind(`Slår opp ${code} …`); $("results").textContent = "";
    try {
      const list = await lookupBarcode(code);
      if (!list.length) {
        setFind("Fant ikke strekkoden i databasen. Skriv artist og album og trykk Søk.", true);
        $("manualCode").hidden = true; $("searchBox").hidden = false; $("sArtist").focus(); return;
      }
      if (list.length === 1) await choose(list[0]);
      else { setFind("Flere treff. Velg riktig album:"); showResults(list); }
    } catch (e) { setFind(netErr(e), true); }
  }
  async function doSearch() {
    const a = $("sArtist").value.trim(), al = $("sAlbum").value.trim();
    if (!a && !al) { setFind("Skriv artist, album eller begge.", true); return; }
    setFind("Søker …"); $("results").textContent = "";
    try {
      const list = await searchAlbum(a, al);
      if (!list.length) setFind(`Ingen treff. Prøv bare artistnavnet, eller fyll inn feltene under selv. (${searchLog.join(", ")})`, true);
      else { setFind(`${list.length} treff. Velg riktig album:`); showResults(list); }
    } catch (e) { setFind(netErr(e), true); }
  }

  /* ---------------- Barcode scanner ---------------- */
  let stream = null, scanTimer = null, detector = null;
  async function startScan() {
    $("searchBox").hidden = true; $("results").textContent = "";
    if (!("BarcodeDetector" in window)) {
      $("manualCode").hidden = false; $("codeInput").focus();
      setFind("Denne enheten kan ikke lese strekkoder med kameraet. Skriv inn tallene under strekkoden.");
      return;
    }
    try {
      detector = detector || new window.BarcodeDetector({ formats: ["ean_13", "ean_8", "upc_a", "upc_e"] });
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1280 } }, audio: false });
    } catch (e) {
      $("manualCode").hidden = false;
      setFind("Fikk ikke tilgang til kameraet. Gi appen tilgang i innstillingene, eller skriv inn tallene under strekkoden.", true);
      return;
    }
    const v = $("video"); v.srcObject = stream; await v.play().catch(() => {});
    $("scanner").hidden = false; $("manualCode").hidden = false;
    setFind("Hold strekkoden på baksiden av plata foran kameraet.");
    const tick = async () => {
      if (!stream) return;
      try {
        const codes = await detector.detect(v);
        if (codes && codes.length) {
          const code = codes[0].rawValue;
          if (navigator.vibrate) navigator.vibrate(60);
          stopScan(); $("codeInput").value = code; doBarcode(code); return;
        }
      } catch (e) {}
      scanTimer = setTimeout(tick, 250);
    };
    tick();
  }
  function stopScan() {
    clearTimeout(scanTimer);
    if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
    $("video").srcObject = null; $("scanner").hidden = true;
  }

  /* ---------------- Photo ---------------- */
  function showPhoto(src) {
    const box = $("photoBox"); box.textContent = "";
    if (src) { const i = el("img"); i.alt = "Cover"; i.src = src; box.append(i); }
    else { const p = el("div", "ph"); p.append(el("span", null, "+")); box.append(p); }
  }
  function shrink(file, max, q) {
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(file); const img = new Image();
      img.onload = () => {
        const s = Math.min(img.width, img.height); const side = Math.min(max, s);
        const cv = document.createElement("canvas"); cv.width = cv.height = side;
        cv.getContext("2d").drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, side, side);
        URL.revokeObjectURL(url);
        cv.toBlob((b) => (b ? res(b) : rej(new Error("Bildet kunne ikke leses"))), "image/jpeg", q);
      };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error("Bildet kunne ikke leses")); };
      img.src = url;
    });
  }
  /* ---------------- Beskjæring: dra, zoom og roter coverbildet ---------------- */
  const OUT = 700;
  const crop = { img: null, url: null, rot: 0, zoom: 1, x: 0, y: 0, V: 300, resolve: null, ptrs: new Map(), pinch: null };
  function cropDims() {
    const w = crop.img.naturalWidth, h = crop.img.naturalHeight;
    return crop.rot % 180 ? { w: h, h: w } : { w, h };
  }
  function cropScale() { const d = cropDims(); return (crop.V / Math.min(d.w, d.h)) * crop.zoom; }
  function clampCrop() {
    const d = cropDims(), s = cropScale();
    const mx = Math.max(0, (d.w * s - crop.V) / 2), my = Math.max(0, (d.h * s - crop.V) / 2);
    crop.x = Math.min(mx, Math.max(-mx, crop.x)); crop.y = Math.min(my, Math.max(-my, crop.y));
  }
  function drawCrop() {
    clampCrop();
    crop.img.style.transform = `translate(-50%, -50%) translate(${crop.x}px, ${crop.y}px) rotate(${crop.rot}deg) scale(${cropScale()})`;
    $("cropZoom").value = String(crop.zoom);
  }
  function setZoom(z, cx = 0, cy = 0) {
    const old = crop.zoom; z = Math.min(5, Math.max(1, z));
    // Zoom rundt punktet (cx, cy) i forhold til midten av rammen
    crop.x = cx - (cx - crop.x) * (z / old); crop.y = cy - (cy - crop.y) * (z / old);
    crop.zoom = z; drawCrop();
  }
  function openCropper(src) {
    return new Promise((resolve) => {
      const img = $("cropImg");
      crop.resolve = resolve; crop.rot = 0; crop.zoom = 1; crop.x = 0; crop.y = 0; crop.ptrs.clear(); crop.pinch = null;
      if (crop.url) URL.revokeObjectURL(crop.url);
      crop.url = src instanceof Blob ? URL.createObjectURL(src) : null;
      img.onload = () => {
        crop.img = img;
        $("cov").hidden = false;
        crop.V = $("cropFrame").getBoundingClientRect().width || 300;
        img.style.width = img.naturalWidth + "px"; img.style.height = img.naturalHeight + "px";
        drawCrop();
      };
      img.onerror = () => { finishCrop(null); setFind("Bildet kunne ikke leses.", true); };
      img.src = crop.url || src;
    });
  }
  function finishCrop(blob) {
    $("cov").hidden = true;
    const r = crop.resolve; crop.resolve = null;
    if (r) r(blob);
  }
  function exportCrop() {
    const n = Math.min(OUT, Math.round(Math.min(cropDims().w, cropDims().h) / crop.zoom)) || OUT;
    const k = n / crop.V;
    const cv = document.createElement("canvas"); cv.width = cv.height = n;
    const ctx = cv.getContext("2d");
    ctx.fillStyle = "#111"; ctx.fillRect(0, 0, n, n);
    ctx.translate(n / 2 + crop.x * k, n / 2 + crop.y * k);
    ctx.rotate((crop.rot * Math.PI) / 180);
    const s = cropScale() * k;
    ctx.scale(s, s);
    ctx.drawImage(crop.img, -crop.img.naturalWidth / 2, -crop.img.naturalHeight / 2);
    return new Promise((res) => cv.toBlob((b) => res(b), "image/jpeg", 0.85));
  }
  (function wireCropper() {
    const frame = $("cropFrame");
    const pt = (e) => { const r = frame.getBoundingClientRect(); return { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 }; };
    frame.addEventListener("pointerdown", (e) => { frame.setPointerCapture(e.pointerId); crop.ptrs.set(e.pointerId, pt(e)); crop.pinch = null; });
    frame.addEventListener("pointermove", (e) => {
      if (!crop.ptrs.has(e.pointerId)) return;
      const prev = crop.ptrs.get(e.pointerId), now = pt(e);
      crop.ptrs.set(e.pointerId, now);
      if (crop.ptrs.size === 1) { crop.x += now.x - prev.x; crop.y += now.y - prev.y; drawCrop(); return; }
      const [a, b] = [...crop.ptrs.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y), mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      if (crop.pinch) {
        crop.x += mid.x - crop.pinch.mid.x; crop.y += mid.y - crop.pinch.mid.y;
        setZoom(crop.zoom * (dist / crop.pinch.dist), mid.x, mid.y);
      }
      crop.pinch = { dist, mid };
    });
    const up = (e) => { crop.ptrs.delete(e.pointerId); crop.pinch = null; };
    frame.addEventListener("pointerup", up); frame.addEventListener("pointercancel", up);
    frame.addEventListener("wheel", (e) => { e.preventDefault(); const p = pt(e); setZoom(crop.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1), p.x, p.y); }, { passive: false });
    frame.addEventListener("keydown", (e) => {
      const step = 12, m = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
      if (m) { e.preventDefault(); crop.x += m[0]; crop.y += m[1]; drawCrop(); }
      if (e.key === "+" || e.key === "=") setZoom(crop.zoom * 1.1);
      if (e.key === "-") setZoom(crop.zoom / 1.1);
    });
    $("cropZoom").addEventListener("input", (e) => setZoom(Number(e.target.value)));
    $("cropRotate").onclick = () => { crop.rot = (crop.rot + 90) % 360; const t = crop.x; crop.x = -crop.y; crop.y = t; drawCrop(); };
    $("cropReset").onclick = () => { crop.zoom = 1; crop.x = 0; crop.y = 0; drawCrop(); };
    $("cropCancel").onclick = () => finishCrop(null);
    $("cropOk").onclick = async () => { $("cropOk").disabled = true; try { finishCrop(await exportCrop()); } finally { $("cropOk").disabled = false; } };
    window.addEventListener("resize", () => { if (!$("cov").hidden) { const r = crop.V; crop.V = frame.getBoundingClientRect().width || r; crop.x *= crop.V / r; crop.y *= crop.V / r; drawCrop(); } });
  })();

  function setCover(blob) {
    state.coverBlob = blob; state.coverUrl = null; state.coverChanged = true;
    showPhoto(URL.createObjectURL(blob)); updateAdjust();
  }
  function currentCoverBlob() {
    if (state.coverChanged) return state.coverBlob || null;
    return state.editing && state.editing.cover instanceof Blob ? state.editing.cover : null;
  }
  function updateAdjust() { $("adjustBtn").hidden = !(state.origBlob || currentCoverBlob()); }
  $("photo").addEventListener("change", async (e) => {
    const f = e.target.files && e.target.files[0]; e.target.value = ""; if (!f) return;
    state.origBlob = f;
    const b = await openCropper(f);
    if (b) setCover(b);
    updateAdjust();
  });
  $("adjustBtn").onclick = async () => {
    const src = state.origBlob || currentCoverBlob(); if (!src) return;
    const b = await openCropper(src);
    if (b) setCover(b);
  };

  /* ---------------- Form ---------------- */
  let delArmed = false, dupArmed = false;
  const norm = (x) => sortKey(x).replace(/[^\p{L}\p{N}]/gu, "");
  function findDupes(artist, album, exceptId) {
    const a = norm(artist), b = norm(album);
    if (!a || !b) return [];
    return state.records.filter((r) => r.id !== exceptId && norm(r.artist) === a && norm(r.album) === b);
  }
  function dupText(d) {
    const fm = FMTS.filter((f) => d.some((r) => fmtsOf(r).includes(f)));
    const n = d.length;
    return `Du har allerede ${n === 1 ? "denne" : n + " eksemplarer av denne"} i samlingen (${fm.join(" og ")}).`;
  }
  function getFormFmts() { return FMTS.filter((f) => $("f" + f).checked); }
  function setFormFmts(list) { FMTS.forEach((f) => { $("f" + f).checked = list.includes(f); }); }
  let mergeTarget = null;
  function resetDup() {
    if (!dupArmed) return;
    dupArmed = false; mergeTarget = null; $("mergeBtn").hidden = true;
    $("saveBtn").textContent = "Lagre"; $("saveBtn").classList.remove("secondary"); const st = $("saveStatus"); st.textContent = ""; st.className = "status";
  }
  FMTS.forEach((f) => $("f" + f).addEventListener("change", resetDup));
  async function storeRec(rec) {
    await putRec(rec); cloudSave(rec);
    const i = state.records.findIndex((x) => x.id === rec.id);
    if (i >= 0) state.records[i] = rec; else state.records.push(rec);
  }
  async function dropRec(id) {
    await delRec(id); cloudDel(id);
    state.records = state.records.filter((x) => x.id !== id);
    const u = urlCache.get(id); if (u) { URL.revokeObjectURL(u.url); urlCache.delete(id); }
  }
  // Slår sammen flere registreringer av samme album til én, med alle formatene krysset av.
  async function mergeInto(target, others, extra) {
    const all = [target, ...others];
    const formats = FMTS.filter((f) => all.some((r) => fmtsOf(r).includes(f)) || (extra && extra.formats.includes(f)));
    const rec = Object.assign({}, target, { formats, format: formats[0], updatedAt: Date.now() });
    if (!rec.cover && !rec.coverUrl) {
      const withCover = (extra && (extra.cover || extra.coverUrl)) ? extra : others.find((r) => r.cover || r.coverUrl);
      if (withCover) { rec.cover = withCover.cover || null; rec.coverUrl = withCover.coverUrl || null; }
    }
    for (const k of ["color", "number", "notes"]) if (!rec[k]) { const o = others.find((x) => x[k]); if (o) rec[k] = o[k]; }
    if (!rec.limited && others.some((x) => x.limited)) rec.limited = true;
    if (!rec.year) rec.year = (extra && extra.year) || (others.find((r) => r.year) || {}).year || null;
    if (!(rec.tracks && rec.tracks.length)) { const t = others.find((r) => r.tracks && r.tracks.length); if (t) { rec.tracks = t.tracks; rec.src = t.src || rec.src || null; } }
    if (!rec.addedAt || others.some((r) => r.addedAt && r.addedAt < rec.addedAt)) rec.addedAt = Math.min(...all.map((r) => r.addedAt || Date.now()));
    await storeRec(rec);
    for (const o of others) await dropRec(o.id);
    return rec;
  }
  ["fArtist", "fAlbum"].forEach((id) => $(id).addEventListener("input", resetDup));
  /* ---------------- Om utgaven: farge, opplag, notater ---------------- */
  function setEdition(r) {
    $("fColor").value = r.color || ""; $("fLimited").checked = !!r.limited;
    $("fNumber").value = r.number || ""; $("fNotes").value = r.notes || "";
    $("edition").open = !!(r.color || r.limited || r.number || r.notes);
    syncEditionUi();
  }
  function getEdition() {
    return {
      color: $("fColor").value.trim() || null, limited: $("fLimited").checked,
      number: $("fNumber").value.trim() || null, notes: $("fNotes").value.trim() || null,
    };
  }
  function syncEditionUi() {
    $("colorWrap").hidden = !$("fLP").checked && !$("fColor").value;
  }
  FMTS.forEach((f) => $("f" + f).addEventListener("change", syncEditionUi));
  function editionChips(r) {
    const out = [];
    if (r.color) out.push({ t: r.color.charAt(0).toUpperCase() + r.color.slice(1) + " vinyl" });
    if (r.limited) out.push({ t: "Begrenset opplag", cls: "ltd" });
    if (r.number) out.push({ t: "Nr. " + r.number });
    return out;
  }
  // Fra Discogs-utgaven (bare når strekkoden traff akkurat denne pressingen)
  async function editionFromDiscogs(id) {
    const r = await discogs(`releases/${id}`);
    const fm = r.formats || [];
    const vinyl = fm.find((f) => /vinyl/i.test(f.name || ""));
    const desc = fm.flatMap((f) => f.descriptions || []);
    let color = vinyl && vinyl.text ? vinyl.text.replace(/\s*vinyl\s*$/i, "").trim() : "";
    if (color && /^(black|svart)$/i.test(color)) color = "";
    return { color: color || null, limited: desc.some((d) => /limited/i.test(d)), numbered: desc.some((d) => /numbered/i.test(d)) };
  }

  function openForm(r) {
    state.editing = r; state.coverBlob = null; state.coverUrl = null; state.coverChanged = false; state.source = null; state.origBlob = null;
    $("formTitle").textContent = r ? "Rediger plate" : "Ny plate";
    $("finder").hidden = !!r;
    $("fArtist").value = (r && r.artist) || ""; $("fAlbum").value = (r && r.album) || "";
    $("fYear").value = (r && r.year) || ""; setFormFmts(r ? fmtsOf(r) : ["LP"]);
    setEdition(r || {});
    $("sArtist").value = ""; $("sAlbum").value = ""; $("codeInput").value = "";
    $("searchBox").hidden = true; $("manualCode").hidden = true; $("results").textContent = "";
    $("delBtn").hidden = !r; delArmed = false; $("delBtn").textContent = "Slett";
    dupArmed = false; mergeTarget = null; $("mergeBtn").hidden = true; $("saveBtn").textContent = "Lagre"; $("saveBtn").classList.remove("secondary");
    setFind(""); const ss = $("saveStatus"); ss.textContent = ""; ss.className = "status";
    showPhoto(r ? coverSrc(r) : ""); $("photo").value = ""; updateAdjust();
    $("ov").hidden = false;
  }
  function closeForm() { stopScan(); $("ov").hidden = true; state.editing = null; render(); }

  $("form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const st = $("saveStatus");
    const artist = $("fArtist").value.trim(), album = $("fAlbum").value.trim();
    const yRaw = $("fYear").value.trim(); const year = yRaw ? Number(yRaw) : null;
    if (!artist || !album) { st.className = "status err"; st.textContent = "Fyll inn både artist og album."; return; }
    if (yRaw && (!Number.isInteger(year) || year < 1900 || year > 2100)) { st.className = "status err"; st.textContent = "Året må være fire siffer, f.eks. 1979."; return; }
    const formats = getFormFmts();
    if (!formats.length) { st.className = "status err"; st.textContent = "Kryss av for LP, CD eller begge."; return; }
    const isEdit = !!state.editing;
    const dupes = findDupes(artist, album, state.editing && state.editing.id);
    if (dupes.length && !dupArmed) {
      dupArmed = true;
      st.className = "status err";
      const missing = !isEdit && dupes.length === 1 ? formats.filter((f) => !fmtsOf(dupes[0]).includes(f)) : [];
      if (missing.length) {
        mergeTarget = dupes[0];
        st.textContent = `Du har allerede denne som ${fmtLabel(dupes[0])}. Vil du krysse av ${missing.join(" og ")} på den du har, så den ligger i begge hyllene?`;
        $("mergeBtn").textContent = `Legg ${missing.join(" og ")} til den du har`;
        $("mergeBtn").hidden = false;
        $("saveBtn").textContent = "Lagre som egen plate"; $("saveBtn").classList.add("secondary");
      } else {
        st.textContent = dupText(dupes) + " Trykk «Lagre likevel» hvis du vil legge den inn en gang til.";
        $("saveBtn").textContent = "Lagre likevel";
      }
      return;
    }
    const base = state.editing || { id: "r" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7), addedAt: Date.now(), cover: null, coverUrl: null };
    const rec = Object.assign({}, base, { artist, album, year, formats, format: formats[0], updatedAt: Date.now() }, getEdition());
    // Ny kilde valgt, eller artist/album endret: sporlisten må hentes på nytt
    if (state.source) { rec.src = state.source; rec.tracks = null; }
    else if (base.artist !== artist || base.album !== album || fmtsOf(base)[0] !== formats[0]) { rec.src = null; rec.tracks = null; }
    if (state.coverChanged) { rec.cover = state.coverBlob || null; rec.coverUrl = state.coverUrl || null; }
    $("saveBtn").disabled = true;
    try {
      await putRec(rec);
      cloudSave(rec);
      const i = state.records.findIndex((x) => x.id === rec.id);
      if (i >= 0) state.records[i] = rec; else state.records.push(rec);
      render(); closeForm(); toast(isEdit ? "Endringer lagret" : "Lagt i hylla");
    } catch (err) {
      st.className = "status err";
      st.textContent = "Kunne ikke lagre. Telefonen kan være full. Frigjør plass og prøv igjen.";
    } finally { $("saveBtn").disabled = false; }
  });
  $("delBtn").onclick = async () => {
    if (!state.editing) return;
    if (!delArmed) { delArmed = true; $("delBtn").textContent = "Trykk igjen for å slette"; return; }
    const id = state.editing.id;
    try {
      await delRec(id);
      cloudDel(id);
      state.records = state.records.filter((x) => x.id !== id);
      const u = urlCache.get(id); if (u) { URL.revokeObjectURL(u.url); urlCache.delete(id); }
      render(); closeForm(); toast("Plata er slettet");
    } catch (err) { const s = $("saveStatus"); s.className = "status err"; s.textContent = "Kunne ikke slette. Prøv igjen."; }
  };

  $("mergeBtn").onclick = async () => {
    if (!mergeTarget) return;
    const extra = { formats: getFormFmts(), year: Number($("fYear").value) || null,
      cover: state.coverChanged ? state.coverBlob : null, coverUrl: state.coverChanged ? state.coverUrl : null };
    $("mergeBtn").disabled = true;
    try {
      const rec = await mergeInto(mergeTarget, [], extra);
      render(); closeForm(); toast(`«${rec.album}» ligger nå under ${fmtLabel(rec)}`);
    } catch (e) { const st = $("saveStatus"); st.className = "status err"; st.textContent = "Kunne ikke lagre. Prøv igjen."; }
    finally { $("mergeBtn").disabled = false; }
  };

  /* ---------------- Sporliste ---------------- */
  const secs = (ms) => (ms ? Math.round(ms / 1000) : null);
  function fromMbRelease(rel) {
    const media = rel.media || [];
    const out = [];
    media.forEach((m, i) => (m.tracks || m["track-list"] || []).forEach((t) => out.push({
      d: i + 1, p: String(t.number || t.position || ""), t: t.title || (t.recording && t.recording.title) || "", s: secs(t.length || (t.recording && t.recording.length)),
    })));
    return out;
  }
  const vinylish = (rel) => (rel.media || []).some((m) => /vinyl/i.test(m.format || ""));
  const cdish = (rel) => (rel.media || []).some((m) => /cd/i.test(m.format || ""));
  function pickRelease(list, format) {
    const want = format === "CD" ? cdish : vinylish;
    return list.find(want) || list[0];
  }
  async function tracksFromMbRg(rgid, format) {
    const d = await mb(`/release?release-group=${rgid}&inc=recordings&limit=25`);
    const rel = pickRelease((d.releases || []).filter((r) => (r.media || []).some((m) => (m.tracks || []).length)), format);
    return rel ? fromMbRelease(rel) : [];
  }
  async function tracksFromDeezer(id) {
    const d = await deezer(`album/${id}/tracks?limit=200`);
    return (d.data || []).map((t) => ({ d: t.disk_number || 1, p: String(t.track_position || ""), t: t.title || "", s: t.duration || null }));
  }
  async function tracksFromItunes(id) {
    const d = await itunes(`lookup?id=${id}&entity=song`);
    return (d.results || []).filter((r) => r.wrapperType === "track")
      .map((t) => ({ d: t.discNumber || 1, p: String(t.trackNumber || ""), t: t.trackName || "", s: secs(t.trackTimeMillis) }));
  }
  async function fetchTracks(rec) {
    let tracksBusy = false;
    const src = rec.src || {};
    const tries = [];
    if (src.relid) tries.push(async () => fromMbRelease(await mb(`/release/${src.relid}?inc=recordings`)));
    if (src.rgid) tries.push(() => tracksFromMbRg(src.rgid, fmtsOf(rec)[0]));
    if (src.dzid) tries.push(() => tracksFromDeezer(src.dzid));
    if (src.itid) tries.push(() => tracksFromItunes(src.itid));
    if (src.dgid || src.dgm) tries.push(() => tracksFromDiscogs(src));
    // Uten kjent kilde: søk på artist og album, Discogs først
    tries.push(async () => {
      const list = await discogsSearch(rec.artist, rec.album);
      const want = fmtsOf(rec)[0];
      const hits = list.filter((o) => norm(o.album).startsWith(norm(rec.album)) && norm(o.artist) === norm(rec.artist));
      const hit = hits.find((o) => o.format === want) || hits[0];
      return hit ? tracksFromDiscogs(hit) : [];
    });
    tries.push(async () => {
      const q = `release:"${luceneEsc(rec.album)}" AND artist:"${luceneEsc(rec.artist)}"`;
      const d = await mb(`/release/?query=${encodeURIComponent(q)}&limit=10`);
      const good = (d.releases || []).filter((r) => (r.score || 0) >= 80);
      const rel = pickRelease(good, fmtsOf(rec)[0]);
      return rel ? fromMbRelease(await mb(`/release/${rel.id}?inc=recordings`)) : [];
    });
    tries.push(async () => {
      const d = await deezer(`search/album?q=${encodeURIComponent(`artist:"${rec.artist}" album:"${rec.album}"`)}&limit=5`);
      const hit = (d.data || []).find((a) => norm(a.title).startsWith(norm(rec.album)) && norm((a.artist || {}).name) === norm(rec.artist));
      return hit ? tracksFromDeezer(hit.id) : [];
    });
    tries.push(async () => {
      const d = await itunes(`search?term=${encodeURIComponent(rec.artist + " " + rec.album)}&entity=album&limit=10`);
      const hit = (d.results || []).find((a) => norm(a.collectionName).startsWith(norm(rec.album)) && norm(a.artistName) === norm(rec.artist));
      return hit ? tracksFromItunes(hit.collectionId) : [];
    });
    for (const t of tries) {
      try { const list = await t(); if (list && list.length) return list.filter((x) => x.t); } catch (e) { if (e && e.message === "busy") tracksBusy = true; }
    }
    if (tracksBusy) throw new Error("busy");
    return [];
  }
  const mmss = (s) => (s == null ? "" : Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"));

  let detailRec = null;
  function openDetail(r) {
    detailRec = r;
    const box = $("dCover"); box.textContent = "";
    const src = coverSrc(r);
    if (src) { const i = el("img"); i.alt = "Cover"; i.src = src; box.append(i); }
    else { const p = el("div", "ph"); p.append(el("span", null, initials(r.artist))); box.append(p); }
    $("dAlbum").textContent = r.album || "Uten tittel";
    $("dArtist").textContent = r.artist || "";
    $("dMeta").textContent = [r.year || "Ukjent år", fmtLabel(r)].filter(Boolean).join(" · ");
    const chips = editionChips(r), dc = $("dChips"); dc.textContent = "";
    chips.forEach((c) => dc.append(el("span", c.cls || null, c.t)));
    $("dNotes").textContent = r.notes || "";
    $("dEdition").hidden = !chips.length && !r.notes;
    updateDetailMerge(r);
    $("dov").hidden = false;
    showTracks(r);
  }
  function closeDetail() { $("dov").hidden = true; detailRec = null; }
  function renderTracks(list) {
    const ol = $("dTracks"); ol.textContent = "";
    const discs = new Set(list.map((t) => t.d)).size;
    let last = null, total = 0;
    for (const t of list) {
      if (discs > 1 && t.d !== last) { ol.append(el("li", "disc", "Plate " + t.d)); last = t.d; }
      const li = el("li", "trk");
      li.append(el("span", "pos", t.p), el("span", "tt", t.t), el("span", "len", mmss(t.s)));
      ol.append(li); total += t.s || 0;
    }
    $("dTotal").textContent = list.length ? `${list.length} spor` + (total ? ` · ${Math.round(total / 60)} min` : "") : "";
  }
  async function showTracks(r, force) {
    const st = $("dStatus"); $("dRetry").hidden = true;
    if (r.tracks && r.tracks.length && !force) { st.textContent = ""; renderTracks(r.tracks); return; }
    renderTracks([]); st.className = "status"; st.textContent = "Henter sporliste …";
    try {
      const list = await fetchTracks(r);
      if (detailRec !== r) return;
      if (!list.length) { st.textContent = "Fant ikke sporlisten for denne plata."; $("dRetry").hidden = false; return; }
      st.textContent = ""; renderTracks(list);
      const upd = Object.assign({}, r, { tracks: list, updatedAt: Date.now() });
      await putRec(upd); cloudSave(upd);
      const i = state.records.findIndex((x) => x.id === r.id); if (i >= 0) state.records[i] = upd;
      detailRec = upd;
    } catch (e) {
      if (detailRec !== r) return;
      st.className = "status err"; st.textContent = netErr(e); $("dRetry").hidden = false;
    }
  }
  $("dClose").onclick = closeDetail;
  let dMergeArmed = false;
  function updateDetailMerge(r) {
    const d = findDupes(r.artist, r.album, r.id);
    const b = $("dMerge"); dMergeArmed = false;
    b.hidden = !d.length;
    if (!d.length) return;
    const all = FMTS.filter((f) => [r, ...d].some((x) => fmtsOf(x).includes(f)));
    b.dataset.label = all.length > fmtsOf(r).length ? `Slå sammen til én plate (${all.join(" + ")})` : `Slå sammen ${d.length + 1} like plater`;
    b.textContent = b.dataset.label;
  }
  $("dMerge").onclick = async () => {
    const r = detailRec; if (!r) return;
    const d = findDupes(r.artist, r.album, r.id); if (!d.length) return;
    if (!dMergeArmed) { dMergeArmed = true; $("dMerge").textContent = "Trykk igjen for å slå sammen"; return; }
    try {
      const rec = await mergeInto(r, d);
      render(); openDetail(rec); toast(`Slått sammen: ${fmtLabel(rec)}`);
    } catch (e) { toast("Kunne ikke slå sammen. Prøv igjen."); }
  };
  $("dEdit").onclick = () => { const r = detailRec; closeDetail(); if (r) openForm(r); };
  $("dRetry").onclick = () => { if (detailRec) showTracks(detailRec, true); };
  $("dov").addEventListener("click", (e) => { if (e.target === $("dov")) closeDetail(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("dov").hidden) closeDetail(); });

  /* ---------------- Backup ---------------- */
  const blobToData = (b) => new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => res(null); r.readAsDataURL(b); });
  async function dataToBlob(d) { try { return await (await fetch(d)).blob(); } catch (e) { return null; } }
  async function exportAll() {
    toggleMenu(false);
    if (!state.records.length) { toast("Samlingen er tom, ingenting å eksportere."); return; }
    toast("Lager backup …");
    const out = [];
    for (const r of state.records) {
      const o = Object.assign({}, r); delete o.cover;
      if (r.cover instanceof Blob) o.coverData = await blobToData(r.cover);
      out.push(o);
    }
    const blob = new Blob([JSON.stringify({ app: "platehylla", version: 1, exported: new Date().toISOString(), records: out })], { type: "application/json" });
    const name = `platehylla-backup-${new Date().toISOString().slice(0, 10)}.json`;
    const file = new File([blob], name, { type: "application/json" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: "Platehylla backup" }); return; } catch (e) { if (e && e.name === "AbortError") return; }
    }
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    toast("Backup lagret i Nedlastinger");
  }
  $("importFile").addEventListener("change", async (e) => {
    toggleMenu(false);
    const f = e.target.files && e.target.files[0]; e.target.value = ""; if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (!data || data.app !== "platehylla" || !Array.isArray(data.records)) throw new Error("fmt");
      let n = 0;
      for (const o of data.records) {
        if (!o || !o.id || !o.artist) continue;
        const rec = { id: String(o.id), artist: String(o.artist), album: String(o.album || ""), year: Number(o.year) || null,
          format: o.format === "CD" ? "CD" : "LP", formats: Array.isArray(o.formats) ? o.formats : null, addedAt: Number(o.addedAt) || Date.now(), coverUrl: o.coverUrl || null, cover: null,
          src: o.src || null, tracks: Array.isArray(o.tracks) ? o.tracks : null,
          color: o.color || null, limited: !!o.limited, number: o.number || null, notes: o.notes || null };
        if (o.coverData) rec.cover = await dataToBlob(o.coverData);
        rec.updatedAt = Date.now();
        await putRec(rec); cloudSave(rec); n++;
      }
      await load(); toast(`${n} plater hentet inn`);
    } catch (err) { toast("Filen er ikke en Platehylla-backup."); }
  });

  /* ---------------- Controls ---------------- */
  function saveView() { try { localStorage.setItem("platehylla.view", JSON.stringify({ sort: state.sort, fmt: state.fmt })); } catch (e) {} }
  function toggleMenu(open) { const m = $("menu"); m.hidden = open == null ? !m.hidden : !open; $("menuBtn").setAttribute("aria-expanded", String(!m.hidden)); }
  $("sortSeg").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; state.sort = b.dataset.sort; saveView(); render(); };
  $("fmtSeg").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; state.fmt = b.dataset.fmt; saveView(); render(); };
  $("q").oninput = (e) => { state.q = e.target.value; render(); };
  $("addBtn").onclick = () => openForm(null);
  $("menuBtn").onclick = () => toggleMenu();
  $("exportBtn").onclick = exportAll;

  /* ---------------- Hent utgaveinfo for hele samlingen ---------------- */
  let bulkRunning = false;
  async function bulkEdition() {
    if (bulkRunning) return;
    const st = $("bulkStatus");
    const todo = state.records.filter((r) => r.src && r.src.dgid && !r.color && !r.limited && !r.edChecked);
    if (!todo.length) { st.textContent = "Ingen plater å sjekke. Platene uten Discogs-kobling kan du skanne på nytt."; return; }
    bulkRunning = true; $("bulkEdBtn").disabled = true;
    let done = 0, changed = 0, unsure = 0, failed = 0;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    for (const r of todo) {
      st.textContent = `Sjekker ${done + 1} av ${todo.length}: ${r.album} …`;
      try {
        const ed = await editionFromDiscogs(r.src.dgid);
        const cur = state.records.find((x) => x.id === r.id); if (!cur) { done++; continue; }
        const upd = Object.assign({}, cur, { edChecked: true, updatedAt: Date.now() });
        let hit = false;
        if (ed.color && !upd.color) { upd.color = ed.color; hit = true; }
        if (ed.limited && !upd.limited) { upd.limited = true; hit = true; }
        await storeRec(upd);
        if (hit) { changed++; if (!(cur.src && cur.src.exact)) unsure++; }
      } catch (e) {
        failed++;
        if (e && /for mange/.test(e.message)) await sleep(20000);
      }
      done++;
      await sleep(1200); // Discogs tillater rundt 60 oppslag i minuttet
    }
    bulkRunning = false; $("bulkEdBtn").disabled = false; render();
    let msg = `Ferdig. ${changed} av ${todo.length} plater fikk vinylfarge eller begrenset opplag.`;
    if (unsure) msg += ` ${unsure} av dem ble lagt inn før appen husket om det var skannet, så sjekk at fargen stemmer med din utgave.`;
    if (failed) msg += ` ${failed} kunne ikke sjekkes nå. Trykk igjen senere.`;
    st.textContent = msg;
  }
  $("bulkEdBtn").onclick = bulkEdition;
  $("closeBtn").onclick = closeForm; $("cancelBtn").onclick = closeForm;
  $("ov").addEventListener("click", (e) => { if (e.target === $("ov")) closeForm(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("ov").hidden) closeForm(); });
  $("scanBtn").onclick = startScan;

  /* ---------------- Ta bilde av coveret: Gemini leser coveret, Discogs finner plata ---------------- */
  setInterval(() => { $("aiPhotoBtn").hidden = !(window.PH && window.PH.ai); }, 1000);
  $("aiPhoto").addEventListener("change", async (e) => {
    const f = e.target.files && e.target.files[0]; e.target.value = ""; if (!f) return;
    stopScan(); $("manualCode").hidden = true; $("results").textContent = "";
    let small;
    try { small = await shrink(f, 1024, 0.85); } catch (err) { setFind("Bildet kunne ikke leses.", true); return; }
    // Bildet brukes som cover hvis databasen ikke har et
    state.origBlob = f;
    try { setCover(await shrink(f, 700, 0.85)); } catch (err) {}
    setFind("Leser coveret …");
    let r;
    try { r = await window.PH.ai.identify(small); }
    catch (err) {
      const why = err && err.message;
      setFind(why === "quota" ? "Grensen for bildegjenkjenning i dag er nådd. Prøv i morgen, eller skann strekkoden."
        : why === "appcheck" ? "Bildegjenkjenning er ikke ferdig satt opp (App Check). Skann strekkoden eller søk i mellomtiden."
        : why === "network" ? "Ingen nettforbindelse. Prøv igjen når du er på nett."
        : "Klarte ikke å lese coveret. Prøv et nytt bilde med godt lys, eller skann strekkoden.", true);
      console.warn("Bildegjenkjenning feilet", err && err.cause);
      return;
    }
    if (r.barcode && r.barcode.length >= 8) {
      setFind(`Fant strekkode ${r.barcode} på bildet …`);
      $("codeInput").value = r.barcode;
      try { const list = await lookupBarcode(r.barcode); if (list.length) { if (r.format) list.forEach((o) => { o.format = o.format || r.format; }); if (list.length === 1) await choose(list[0]); else { setFind("Flere treff. Velg riktig album:"); showResults(list); } return; } } catch (err) {}
    }
    if (!r.artist && !r.album) { setFind("Fant ikke artist eller album på bildet. Prøv et nytt bilde, eller skann strekkoden.", true); return; }
    if (r.format && !state.editing) setFormFmts([r.format]);
    $("searchBox").hidden = false; $("sArtist").value = r.artist; $("sAlbum").value = r.album;
    setFind(`Ser ut som ${[r.artist, r.album].filter(Boolean).join(" – ")}. Søker …`);
    try {
      const list = await searchAlbum(r.artist, r.album);
      if (!list.length) {
        $("fArtist").value = r.artist; $("fAlbum").value = r.album;
        setFind(`Ser ut som «${r.album}» av ${r.artist}, men fant den ikke i databasene. Feltene er fylt ut, sjekk og trykk Lagre.`);
        return;
      }
      setFind(`Ser ut som ${[r.artist, r.album].filter(Boolean).join(" – ")}${r.confidence === "low" ? " (usikkert)" : ""}. Velg riktig utgave:`);
      showResults(list);
    } catch (err) { setFind(netErr(err), true); }
  });
  $("stopScan").onclick = stopScan;
  $("searchToggle").onclick = () => {
    stopScan(); $("manualCode").hidden = true; const sb = $("searchBox"); sb.hidden = !sb.hidden;
    if (!sb.hidden) { $("sArtist").value = $("fArtist").value; $("sAlbum").value = $("fAlbum").value; $("sArtist").focus(); }
  };
  $("searchBtn").onclick = doSearch;
  ["sArtist", "sAlbum"].forEach((id) => $(id).addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); doSearch(); } }));
  $("codeBtn").onclick = () => doBarcode($("codeInput").value);
  $("codeInput").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); doBarcode($("codeInput").value); } });
  document.addEventListener("visibilitychange", () => { if (document.hidden) stopScan(); });
  let tt; function toast(t) { const e = $("toast"); e.textContent = t; e.hidden = false; clearTimeout(tt); tt = setTimeout(() => (e.hidden = true), 2600); }

  /* ---------------- Skylagring (cloud.js) ---------------- */
  function cloudSave(rec) { try { if (window.PH.cloud) window.PH.cloud.save(rec); } catch (e) {} }
  function cloudDel(id) { try { if (window.PH.cloud) window.PH.cloud.remove(id); } catch (e) {} }
  window.PH = {
    cloud: null,
    records: () => state.records.slice(),
    async applyRemote(rec) {
      await putRec(rec);
      const i = state.records.findIndex((x) => x.id === rec.id);
      if (i >= 0) state.records[i] = rec; else state.records.push(rec);
      scheduleRender();
    },
    async removeRemote(id) {
      await delRec(id);
      state.records = state.records.filter((x) => x.id !== id);
      const u = urlCache.get(id); if (u) { URL.revokeObjectURL(u.url); urlCache.delete(id); }
      scheduleRender();
    },
    async clearLocal() {
      for (const r of state.records) await delRec(r.id);
      state.records = []; render();
    },
    toast: (t) => toast(t),
    closeMenu: () => toggleMenu(false),
  };
  let rq = 0;
  function scheduleRender() { cancelAnimationFrame(rq); rq = requestAnimationFrame(() => { if ($("ov").hidden) render(); else rq = 0; }); }

  if ("serviceWorker" in navigator) window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  render(); window.PH.ready = load();
})();
