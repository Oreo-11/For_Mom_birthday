/* ============================================================================
   magic-cover.js v7 — волшебная надпись на обложке книги
   ----------------------------------------------------------------------------
   1. Находит рамку/арт обложки (svg) и родной заголовок.
   2. Хост = общий предок рамки и заголовка (обложка целиком).
   3. Берёт из темы: X (coverTextX), Y (coverTextY), размер (coverTextSize).
   4. Размер = доля ширины обложки: 96 ≈ 55% обложки.
   5. Собирает реальные точки контуров всех крупных SVG обложки (рамка + арт).
   6. Ищет свободную горизонтальную полосу: сначала у заданного Y, при
      тесноте — ближайшую, где надпись влезает целиком; сжимает только
      если нигде не влезает.
   7. Рисуется ровно за coverTitleDrawMs до конца анимации обложки.
   =========================================================================== */
(function () {
  "use strict";

  var NS = "http://www.w3.org/2000/svg";
  var TAG = "[magic-cover]";

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function num(v, d) { var n = Number(v); return isFinite(n) ? n : d; }
  function r1(v) { return Math.round(v * 10) / 10; }

  /* ------------------------------------------------------------- данные --- */

  function storyData() {
    try { if (typeof STORY_DATA !== "undefined" && STORY_DATA) return STORY_DATA; } catch (e) {}
    return window.__INITIAL_STORY_DATA__ || window.STORY_DATA || null;
  }
  function themeNow() { var sd = storyData(); return (sd && sd.theme) || {}; }
function letteringNow() {
  var sd = storyData();
  var L = (sd && sd.theme && sd.theme.lettering) || (sd && sd.lettering) || {};
  var c = L.cover || {};
  var g = "";
  try { g = (getComputedStyle(document.body).getPropertyValue("--cover-ink") || "").trim(); } catch (e) {}
  if (!g) try { g = (getComputedStyle(document.body).getPropertyValue("--cover-gold") || "").trim(); } catch (e) {}
  if (!g) g = c.color || L.color || "#f3cc73";
  var cover = {};
  for (var k in c) cover[k] = c[k];
  cover.color = g;
  return { L: L, cover: cover };
}

  function recolor(){ /*mc-safe-recolor*/
  try{
    var g="";
    try{ g=(getComputedStyle(document.body).getPropertyValue("--cover-ink")||"").trim(); }catch(e){}
    if(!g){ try{ g=(getComputedStyle(document.body).getPropertyValue("--cover-gold")||"").trim(); }catch(e){} }
    if(!g){ try{ var ld=letteringNow(); g=(ld&&ld.cover&&ld.cover.color)||""; }catch(e){} }
    if(!g) g="#f3cc73";
    if(state.cover) state.cover.color=g;
    if(state.L && state.L.cover) state.L.cover.color=g;
    var c="var(--cover-ink, var(--cover-gold, "+g+"))";
    (state.paths||[]).forEach(function(p){
      try{
        p.setAttribute("stroke", c);
        p.style.setProperty("stroke", c, "important");
        p.style.setProperty("color", c, "important");
      }catch(e){}
    });
  }catch(e){}
}

  /* ---------------------------------------------------------- состояние --- */

  var state = {
    started: false, t0: 0, total: 6000, drawMs: 3000,
    L: null, cover: null, vb: [0, 0, 1000, 1000],
    host: null, border: null, orig: null,
    overlay: null, g: null, paths: [],
    ink: null, target: null, safe: null,
    hostKey: "", safeBorderRef: null, lastScan: 0,
    themeXY: { x: 0.5, y: 0.5, size: 96, hasX: false, hasY: false, hasSize: false },
    scheduled: false, drawing: false, done: false, seq: 0,
    guardTimer: null, guardAt: 0,
    pts: null, ptsKey: "", fit: null, fitKey: "", fitSig: "", tgtSig: ""
  };

  function parseVB(v) {
    if (Array.isArray(v) && v.length === 4) {
      var a = v.map(Number);
      return (a.every(isFinite) && a[2] > 0 && a[3] > 0) ? a : null;
    }
    var s = String(v == null ? "" : v).trim().replace(/,/g, " ").split(/\s+/);
    if (s.length !== 4) return null;
    var n = s.map(Number);
    return (n.every(isFinite) && n[2] > 0 && n[3] > 0) ? n : null;
  }

  /* ------------------------------------------------------------- утилиты -- */

  function rectOfEl(el) {
    try {
      var r = el.getBoundingClientRect();
      if (!r || isNaN(r.left) || isNaN(r.top)) return null;
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    } catch (e) { return null; }
  }
  function unionAcc(acc, r) {
    if (!acc) return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    if (r.left < acc.left) acc.left = r.left;
    if (r.top < acc.top) acc.top = r.top;
    if (r.right > acc.right) acc.right = r.right;
    if (r.bottom > acc.bottom) acc.bottom = r.bottom;
    return acc;
  }
  function accToRect(a) {
    return { left: a.left, top: a.top, width: a.right - a.left, height: a.bottom - a.top };
  }

  function svgBBoxScreen(svg) {
    var bb;
    try { bb = svg.getBBox(); } catch (e) { return null; }
    if (!bb || !(bb.width > 0.5) || !(bb.height > 0.5)) return null;
    var m;
    try { m = svg.getScreenCTM(); } catch (e) { return null; }
    if (!m) return null;
    var pt = svg.createSVGPoint();
    var xs = [bb.x, bb.x + bb.width], ys = [bb.y, bb.y + bb.height];
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (var i = 0; i < 2; i++) {
      for (var j = 0; j < 2; j++) {
        pt.x = xs[i]; pt.y = ys[j];
        var q = pt.matrixTransform(m);
        if (q.x < minX) minX = q.x;
        if (q.x > maxX) maxX = q.x;
        if (q.y < minY) minY = q.y;
        if (q.y > maxY) maxY = q.y;
      }
    }
    return { left: minX, top: minY, width: maxX - minX, height: maxY - minY };
  }

  function childrenUnion(root, skipWrite) {
    var nodes;
    try {
      nodes = root.querySelectorAll("text, tspan, path, polyline, polygon, line, circle, ellipse, use, rect");
    } catch (e) { return null; }
    var acc = null, n = 0;
    for (var i = 0; i < nodes.length; i++) {
      var nd = nodes[i];
      var nid = nd.id || "";
      if (skipWrite && /write|clip/i.test(nid)) continue;
      if (nd.closest && nd.closest("defs, clipPath, mask, pattern, symbol, marker")) continue;
      var r = rectOfEl(nd);
      if (!r || r.width < 0.5 || r.height < 0.5) continue;
      acc = unionAcc(acc, r);
      n++;
    }
    return n ? accToRect(acc) : null;
  }

  /* ------------------------------------------------------- поиск узлов --- */

  function findOrigTitle() {
    var wr = document.getElementById("coverWriteRect");
    if (wr) {
      var s = wr.ownerSVGElement || (wr.closest ? wr.closest("svg") : null);
      if (s) return s;
    }
    var ct = document.getElementById("coverTitle");
    if (ct && ct.id !== "magicCoverTitle") return ct;

    var list = document.querySelectorAll('[id*="coverTitle" i], [class*="coverTitle" i], [class*="cover-title" i]');
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      if (el.id === "magicCoverTitle") continue;
      var key = (el.id || "") + " " + (el.getAttribute("class") || "");
      if (/orn|star|decor|under|line|shadow|glow|sub/i.test(key)) continue;
      return el;
    }
    return null;
  }

  function findBorderSvg() {
    var list = document.querySelectorAll("svg");
    var best = null, bestScore = -1;
    for (var i = 0; i < list.length; i++) {
      var svg = list[i];
      if (!svg.isConnected) continue;
      if (svg.id === "magicCoverTitle") continue;
      if (svg.closest && svg.closest("#magicCoverTitle")) continue;
      if (svg.querySelector && svg.querySelector("#coverWriteRect")) continue;

      var key = (svg.id || "") + " " + (svg.getAttribute("class") || "");
      if (/coverart|cover-art|magic|title/i.test(key)) continue;

      var vb = (svg.getAttribute("viewBox") || "").trim().replace(/\s+/g, " ");
      var byId = /border|frame|ramka|obraml|рамк/i.test(key);
      var byVb = vb === "0 0 600 1260";
      if (!byId && !byVb) continue;

      var r = rectOfEl(svg);
      if (!r || r.width * r.height < 4000) continue;

      var score = (byId ? 5 : 0) + (byVb ? 5 : 0) + (r.width * r.height) / 1e5;
      if (score > bestScore) { bestScore = score; best = svg; }
    }
    return best;
  }

  function fallbackHost() {
    var ids = ["bookCover", "cover", "coverScreen", "coverStage", "coverWrap"];
    for (var i = 0; i < ids.length; i++) {
      var el = document.getElementById(ids[i]);
      if (el) return el;
    }
    var o = state.orig;
    if (o) {
      var p = (o.ownerSVGElement || o).parentElement;
      while (p && p !== document.body) {
        var r = rectOfEl(p);
        if (r && r.width > 150 && r.height > 200) return p;
        p = p.parentElement;
      }
    }
    return null;
  }

  /* --------------------------------------------------------------- хост --- */

  function resolveHost() {
    var border = state.border, orig = state.orig;
    var cand = null;

    if (border && orig) {
      var a = border.parentElement;
      while (a && a !== document.documentElement) {
        if (a.contains(orig)) { cand = a; break; }
        a = a.parentElement;
      }
    }

    if (!cand && border) {
      var br = rectOfEl(border);
      var ba = br ? br.width * br.height : 0;
      var el = border.parentElement;
      while (el && el !== document.documentElement) {
        var r = rectOfEl(el);
        if (!r) break;
        var aa = r.width * r.height;
        if (ba > 0 && aa > ba * 1.5) break;
        cand = el;
        el = el.parentElement;
      }
    }

    if (!cand && orig) {
      var p = orig.parentElement || (orig.ownerSVGElement && orig.ownerSVGElement.parentElement);
      while (p && p !== document.documentElement) {
        var pr = rectOfEl(p);
        if (pr && pr.width > 150 && pr.height > 200) { cand = p; break; }
        p = p.parentElement;
      }
    }

    if (!cand) cand = fallbackHost();
    if (!cand) return null;

    if (cand === document.body || cand === document.documentElement) {
      var kids = cand.children, best = null;
      for (var i = 0; i < kids.length; i++) {
        var k = kids[i];
        if (border && !k.contains(border)) continue;
        var kr = rectOfEl(k);
        if (!kr || kr.width < 100 || kr.height < 100) continue;
        if (!best || (kr.width * kr.height) < (best._a || Infinity)) { best = k; best._a = kr.width * kr.height; }
      }
      if (best) cand = best;
    }
    return cand;
  }

  function hostMetrics() {
    var host = state.host;
    var hr = host.getBoundingClientRect();
    var w = host.offsetWidth || hr.width || 1;
    var h = host.offsetHeight || hr.height || 1;
    return {
      hr: hr, w: w, h: h,
      kx: hr.width > 0 ? hr.width / w : 1,
      ky: hr.height > 0 ? hr.height / h : 1
    };
  }

  /* ------------------------------------------------------ рамка и отступ --- */

  function borderInk(hostRect) {
    var b = state.border;
    if (!b || !b.isConnected) return null;
    var r = svgBBoxScreen(b);
    if (r) {
      var full = hostRect && r.width > hostRect.width * 0.96 && r.height > hostRect.height * 0.96;
      if (!full) return r;
    }
    var u = childrenUnion(b, false);
    return u || r;
  }

  function computeSafe(m) {
    var r = borderInk(m.hr);
    var f = { x0: 0.06, x1: 0.94, y0: 0.04, y1: 0.96 };
    if (r && m.hr.width > 0 && m.hr.height > 0) {
      var fx0 = (r.left - m.hr.left) / m.hr.width;
      var fx1 = (r.left + r.width - m.hr.left) / m.hr.width;
      var fy0 = (r.top - m.hr.top) / m.hr.height;
      var fy1 = (r.top + r.height - m.hr.top) / m.hr.height;
      if (fx1 - fx0 > 0.5 && fy1 - fy0 > 0.5) {
        f = { x0: clamp(fx0, -0.5, 1.5), x1: clamp(fx1, -0.5, 1.5), y0: clamp(fy0, -0.5, 1.5), y1: clamp(fy1, -0.5, 1.5) };
      }
    }
    var padX = Math.max(m.w * 0.055, 14);
    var padY = Math.max(m.h * 0.022, 12);
    var o = {
      x0: f.x0 + padX / m.w, x1: f.x1 - padX / m.w,
      y0: f.y0 + padY / m.h, y1: f.y1 - padY / m.h
    };
    o.x0 = clamp(o.x0, 0, 0.42);
    o.x1 = clamp(o.x1, 0.58, 1);
    o.y0 = clamp(o.y0, 0, 0.32);
    o.y1 = clamp(o.y1, 0.68, 1);
    return o;
  }

  /* ---------------------------------------------------------- тема X/Y --- */

  function pickNum(obj, keys) {
    if (!obj || typeof obj !== "object") return null;
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var v = obj[k];
      if (typeof v === "number" && isFinite(v)) return v;
    }
    return null;
  }

  function readThemeXY() {
    var out = { x: 0.5, y: 0.5, size: 96, hasX: false, hasY: false, hasSize: false };
    var th = themeNow();

    var vx = pickNum(th, ["coverTextX", "coverTitleX", "titleX", "coverX"]);
    var vy = pickNum(th, ["coverTextY", "coverTitleY", "titleY", "coverY"]);
    var vs = pickNum(th, ["coverTextSize", "coverTitleSize", "titleSize", "coverSize"]);

    if (vx == null || vy == null || vs == null) {
      var xs = [], ys = [], ss = [];
      (function walk(node, depth, path) {
        if (!node || typeof node !== "object" || depth > 3) return;
        for (var k in node) {
          if (!Object.prototype.hasOwnProperty.call(node, k)) continue;
          var v = node[k];
          var p = path ? path + "." + k : k;
          if (v && typeof v === "object" && !Array.isArray(v)) { walk(v, depth + 1, p); continue; }
          if (typeof v !== "number" || !isFinite(v)) continue;
          if (!/(text|title|заголов)/i.test(p)) continue;
          var kl = k.toLowerCase();
          if (/max|min|ms$|width|height|weight|opacity|delay|italic|scale/i.test(kl)) continue;
          if (/size|размер/.test(kl)) { ss.push(v); continue; }
          if (/x$/.test(kl)) { xs.push(v); continue; }
          if (/y$/.test(kl)) { ys.push(v); continue; }
        }
      })(th, 0, "");
      if (vx == null && xs.length) vx = xs[0];
      if (vy == null && ys.length) vy = ys[0];
      if (vs == null && ss.length) vs = ss[0];
    }

    function toFrac(v) {
      if (v == null) return null;
      var f = Math.abs(v) > 2 ? v / 100 : v;
      if (!isFinite(f)) return null;
      return clamp(f, -0.5, 2.0);
    }
    var fx = toFrac(vx), fy = toFrac(vy);
    if (fx != null) { out.x = fx; out.hasX = true; }
    if (fy != null) { out.y = fy; out.hasY = true; }
    if (vs != null && vs >= 8 && vs <= 800) { out.size = vs; out.hasSize = true; }
    return out;
  }

  /* ------------------------------------------------------------- ссылки --- */

  function refreshRefs(force) {
    var now = performance.now();
    var scan = force || (now - state.lastScan > 400);
    if (scan) state.lastScan = now;

    if (scan && (!state.border || !state.border.isConnected)) {
      var b = findBorderSvg();
      if (b) state.border = b;
    }
    if (scan && (!state.orig || !state.orig.isConnected)) {
      var o = findOrigTitle();
      if (o) state.orig = o;
    }

    if (state.host && (
      !state.host.isConnected ||
      (state.border && !state.host.contains(state.border)) ||
      (state.orig && !state.host.contains(state.orig))
    )) {
      state.host = null;
    }

    if (!state.host && scan) {
      var h = resolveHost();
      if (h) {
        state.host = h;
        try {
          var cs = getComputedStyle(h);
          if (cs.position === "static") h.style.position = "relative";
        } catch (e) {}
        state.safe = null;
        state.hostKey = "";
        state.target = null;
        state.ptsKey = ""; state.pts = null;
        state.fitKey = ""; state.fit = null;
        console.log(TAG, "хост: " + (h.id ? "#" + h.id : h.tagName) + " " +
          Math.round(h.getBoundingClientRect().width) + "×" +
          Math.round(h.getBoundingClientRect().height));
      }
    }

    if (state.safeBorderRef !== state.border) {
      state.safeBorderRef = state.border;
      state.safe = null;
      state.target = null;
      state.ptsKey = ""; state.pts = null;
      state.fitKey = ""; state.fit = null;
    }

    if (state.host) {
      var m = hostMetrics();
      var key = Math.round(m.w) + "x" + Math.round(m.h);
      if (key !== state.hostKey || !state.safe) {
        state.hostKey = key;
        state.safe = computeSafe(m);
        state.target = null;
        state.ptsKey = ""; state.pts = null;
        state.fitKey = ""; state.fit = null;
      }
    }
  }

  /* ------------------------------------------------------ наша SVG-сцена --- */

  function ensureOverlay() {
    if (!state.host) return;
    if (state.overlay && state.overlay.isConnected && state.overlay.parentElement === state.host) { return; }
    if (state.overlay && state.overlay.parentElement) state.overlay.parentElement.removeChild(state.overlay);
    var stale = document.getElementById("magicCoverTitle");
    if (stale && stale.parentElement) stale.parentElement.removeChild(stale);

    var c = state.cover || {};
    var svg = document.createElementNS(NS, "svg");
    svg.setAttribute("id", "magicCoverTitle");
    svg.setAttribute("viewBox", state.vb.join(" "));
    svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
    svg.style.position = "absolute";
    svg.style.left = "0px";
    svg.style.top = "0px";
    svg.style.width = "10px";
    svg.style.height = "10px";
    svg.style.overflow = "visible";
    svg.style.pointerEvents = "none";
    svg.style.zIndex = "30";
    svg.style.opacity = "1";
    svg.style.visibility = "visible";
    svg.style.filter = "none";
    svg.style.transform = "none";
    svg.style.mixBlendMode = "normal";

    var g = document.createElementNS(NS, "g");
    g.setAttribute("fill", "none");
    g.style.setProperty("opacity", "0", "important");

    var color = (c.color && String(c.color)) || "#f3cc73";
    var colorVar = "var(--cover-ink, var(--cover-gold, " + color + "))";
    var stroke = num(c.stroke, num(state.L && state.L.stroke, 20));
    if (!(stroke > 0)) stroke = 20;

    var paths = [];
    for (var i = 0; i < c.paths.length; i++) {
      var src = c.paths[i];
      var el = document.createElementNS(NS, "path");
      el.setAttribute("d", src.d);
      el.setAttribute("pathLength", "1000");
      el.setAttribute("data-stage", String(src.stage != null ? src.stage : i));
      el.setAttribute("fill", "none");
      el.setAttribute("stroke", colorVar);
      el.setAttribute("stroke-width", String(stroke));
      el.setAttribute("stroke-linecap", "round");
      el.setAttribute("stroke-linejoin", "round");
      el.style.setProperty("fill", "none", "important");
      el.style.setProperty("stroke", colorVar, "important");
      el.style.setProperty("stroke-width", stroke + "px", "important");
      el.style.setProperty("stroke-linecap", "round", "important");
      el.style.setProperty("stroke-linejoin", "round", "important");
      el.style.setProperty("opacity", "0", "important");
      el.style.setProperty("stroke-dasharray", "1000px", "important");
      el.style.setProperty("stroke-dashoffset", "1000px", "important");
      g.appendChild(el);
      paths.push(el);
    }

    svg.appendChild(g);
    state.host.appendChild(svg);

    state.overlay = svg;
    state.g = g;
    state.paths = paths;
    state.ink = null;
    state.lastGeom = "";
  }

  function measureInk() {
    if (!state.g) return false;
    var bb;
    try { bb = state.g.getBBox(); } catch (e) { return false; }
    if (!bb || !(bb.width > 0.5) || !(bb.height > 0.5)) return false;
    state.ink = { x: bb.x, y: bb.y, w: bb.width, h: bb.height };
    return true;
  }

  /* ---------------------------------------------------- родной заголовок - */

  function origCenter(m) {
    var el = state.orig;
    if (!el) return null;
    var tag = (el.tagName || "").toLowerCase();
    var svg = tag === "svg" ? el : (el.ownerSVGElement || null);
    var root = svg || el;
    var u = childrenUnion(root, true);
    var r = null;
    if (u && u.width > 4 && u.height > 4) r = u;
    else if (svg) {
      var sb = svgBBoxScreen(svg);
      if (sb && sb.width > 4 && sb.height > 4) r = sb;
    }
    if (!r) {
      var rr = rectOfEl(el);
      if (rr && rr.width > 4 && rr.height > 4) r = rr;
    }
    if (!r) return null;
    if (r.width > m.hr.width * 0.99 && r.height > m.hr.height * 0.99) return null;
    return {
      cx: (r.left + r.width / 2 - m.hr.left) / (m.kx || 1),
      cy: (r.top + r.height / 2 - m.hr.top) / (m.ky || 1),
      w: r.width / (m.kx || 1)
    };
  }

  function hideOrig() {
    var el = state.orig;
    if (!el) return;
    if (el.__mcHidden) return;
    try {
      var cs = getComputedStyle(el);
      if (cs.visibility === "hidden" && num(cs.opacity, 1) === 0) return;
    } catch (e) {}
    el.style.setProperty("visibility", "hidden", "important");
    el.style.setProperty("opacity", "0", "important");
    el.style.setProperty("pointer-events", "none", "important");
    el.__mcHidden = true;
  }

  /* --------------------------------------------- точки контура обложки ---- */

  var PT_TAGS = "path, circle, ellipse, line, polyline, polygon, rect";
  var MAX_PTS = 16000;

  function inkSvgs(m) {
    var host = state.host, out = [];
    if (!host) return out;
    var list;
    try { list = host.querySelectorAll("svg"); } catch (e) { return out; }
    var hw = (m && m.hr ? m.hr.width : 0) || host.getBoundingClientRect().width || 1;
    var hh = (m && m.hr ? m.hr.height : 0) || host.getBoundingClientRect().height || 1;
    var hArea = hw * hh;
    for (var i = 0; i < list.length; i++) {
      var svg = list[i];
      if (!svg.isConnected) continue;
      if (svg.id === "magicCoverTitle") continue;
      if (svg.closest && svg.closest("#magicCoverTitle")) continue;
      if (state.orig) {
        var ost = (state.orig.tagName || "").toLowerCase() === "svg"
          ? state.orig : (state.orig.ownerSVGElement || null);
        if (ost && (svg === ost || svg.contains(state.orig))) continue;
      }
      var r = rectOfEl(svg);
      if (!r || r.width < 6 || r.height < 6) continue;
      if (hArea > 0 && r.width * r.height < hArea * 0.01) continue; // мелкие снежинки и т.п.
      var cs = null;
      try { cs = getComputedStyle(svg); } catch (e) {}
      if (cs && (cs.display === "none" || cs.visibility === "hidden" || num(cs.opacity, 1) === 0)) continue;
      out.push(svg);
    }
    return out;
  }

  function inkSig(m) {
    var svgs = inkSvgs(m);
    var s = svgs.length + "|";
    for (var i = 0; i < svgs.length; i++) {
      var v = svgs[i];
      s += (v.id || v.tagName) + ":" + (v.getAttribute("viewBox") || "") + ";";
    }
    return s;
  }

  function collectSvgPoints(svg, m, pts) {
    if (!svg || !m || !(m.hr.width > 0)) return;
    var nodes;
    try { nodes = svg.querySelectorAll(PT_TAGS); } catch (e) { return; }
    var sp = null;
    try { sp = svg.createSVGPoint(); } catch (e) {}
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (el.id && /write|clip/i.test(el.id)) continue;
      if (el.closest && el.closest("defs, clipPath, mask, pattern, symbol, marker")) continue;
      var ctm = null;
      try { ctm = el.getScreenCTM(); } catch (e) {}
      if (!ctm) continue;
      try {
        var cs = getComputedStyle(el);
        var noStroke = (!cs.stroke || cs.stroke === "none" || cs.strokeOpacity === "0");
        var noFill = (!cs.fill || cs.fill === "none" || cs.fillOpacity === "0");
        if (noStroke && noFill) continue;
        if (cs.display === "none" || cs.visibility === "hidden") continue;
      } catch (e) {}
      var len = 0;
      try { len = el.getTotalLength(); } catch (e) { len = 0; }
      if (!(len > 0)) continue;
      var n = Math.max(3, Math.min(500, Math.ceil(len / 5)));
      for (var j = 0; j <= n; j++) {
        var p;
        try { p = el.getPointAtLength(len * j / n); } catch (e) { break; }
        if (!p) continue;
        var sx = p.x, sy = p.y;
        if (sp) {
          sp.x = p.x; sp.y = p.y;
          try { var q = sp.matrixTransform(ctm); sx = q.x; sy = q.y; } catch (e) {}
        }
        pts.push((sx - m.hr.left) / (m.kx || 1), (sy - m.hr.top) / (m.ky || 1));
        if (pts.length >= MAX_PTS * 2) return;
      }
    }
  }

  function collectAllPoints(m) {
    var pts = [];
    var svgs = inkSvgs(m);
    for (var i = 0; i < svgs.length; i++) {
      collectSvgPoints(svgs[i], m, pts);
      if (pts.length >= MAX_PTS * 2) break;
    }
    return pts;
  }

  /* -------------------------------------------------------- размещение --- */

  function buildTarget(m) {
    var sf = state.safe || computeSafe(m);
    var tn = state.themeXY;
    var oc = origCenter(m);

    var fx = tn.hasX ? tn.x : (oc ? oc.cx / m.w : 0.5);
    var fy = (tn.hasY && tn.y > 0.001) ? tn.y : (oc ? oc.cy / m.h : 0.5);

    var sizeF = clamp(num(tn.size, 96) / 96, 0.12, 2.4);
    var ls = num(state.cover && state.cover.scale, 100) / 100;
    if (!(ls > 0.05)) ls = 1;

    var safeW = Math.max(10, (sf.x1 - sf.x0) * m.w);
    var wReq = safeW * 0.68 * sizeF * ls;

    state.target = {
      cx: clamp(fx, 0, 1.6) * m.w,
      cy: clamp(fy, 0, 1.6) * m.h,
      w: wReq
    };

    var sig = Math.round(fx * 1000) + "/" + Math.round(fy * 1000) + "/" + Math.round(wReq);
    if (sig !== state.tgtSig) {
      state.tgtSig = sig;
      console.log(TAG, "цель: X=" + Math.round(fx * 100) + "% Y=" + Math.round(fy * 100) +
        "%, размер=" + Math.round(num(tn.size, 96)) + " → ширина " +
        Math.round(wReq / m.w * 100) + "% обложки (безопасная зона " +
        Math.round(safeW / m.w * 100) + "%)");
    }
  }

  function planPlacement(pts, m, sf, Wreq, ar, ax, ay) {
    var g = clamp(m.w * 0.04, 10, 34);
    var minX = sf.x0 * m.w, maxX = sf.x1 * m.w;
    var minY = sf.y0 * m.h, maxY = sf.y1 * m.h;
    if (!(maxX - minX > 20)) { minX = m.w * 0.1; maxX = m.w * 0.9; }
    if (!(maxY - minY > 20)) { minY = m.h * 0.1; maxY = m.h * 0.9; }
    var safeW = maxX - minX, safeH = maxY - minY;

    var axc = clamp(ax, minX, maxX);
    var ayc = clamp(ay, minY, maxY);

    var W = clamp(Wreq, 8, safeW);
    var H = W * ar;
    if (H > safeH) { var k = safeH / H; W *= k; H *= k; }

    function scanAt(width, height) {
      var halfV = height / 2 + g;
      var lo = minY + height / 2;
      var hi = maxY - height / 2;
      if (hi < lo - 0.5) return null;
      var step = Math.max(2, Math.min(10, Math.round(m.h * 0.005)));
      var list = [];
      var maxS = 0;
      for (var cy = lo; cy <= hi + 0.001; cy += step) {
        var L = minX, R = maxX;
        for (var i = 0, n = pts.length; i < n; i += 2) {
          var py = pts[i + 1];
          if (py < cy - halfV || py > cy + halfV) continue;
          var px = pts[i];
          if (px <= axc) { if (px > L) L = px; }
          else if (px < R) { R = px; }
        }
        var avail = R - L - 2 * g;
        var s = avail <= 4 ? 0 : Math.min(1, avail / width);
        if (s > maxS) maxS = s;
        list.push({ cy: cy, L: L, R: R, avail: avail, s: s });
      }
      if (!list.length) return null;
      var tol = 0.02;
      var chosen = null, bestD = Infinity;
      for (var j = 0; j < list.length; j++) {
        var c = list[j];
        if (c.s < maxS - tol) continue;
        var d = Math.abs(c.cy - ayc);
        if (d < bestD) { bestD = d; chosen = c; }
      }
      if (!chosen) chosen = list[Math.max(0, (list.length - 1) >> 1)];
      return { maxS: maxS, chosen: chosen };
    }

    var out = null;
    for (var it = 0; it < 3; it++) {
      var res = scanAt(W, H);
      if (!res) break;
      var c = res.chosen;
      if (res.maxS >= 0.999) {
        var w2 = Math.min(W, Math.max(6, c.avail));
        var lo2 = c.L + g + w2 / 2, hi2 = c.R - g - w2 / 2;
        var cx = (lo2 > hi2) ? (c.L + c.R) / 2 : clamp(axc, lo2, hi2);
        out = { cx: cx, cy: c.cy, w: w2, h: w2 * ar, g: g };
        break;
      }
      var nw = W * res.maxS;
      if (!(nw > 6)) nw = 6;
      if (Math.abs(nw - W) < 1) {
        var cw = Math.max(6, Math.min(W, c.avail));
        var l3 = c.L + g + cw / 2, h3 = c.R - g - cw / 2;
        out = { cx: (l3 > h3) ? (c.L + c.R) / 2 : clamp(axc, l3, h3), cy: c.cy, w: cw, h: cw * ar, g: g };
        break;
      }
      W = nw; H = W * ar;
    }

    if (!out) {
      var cw0 = Math.max(6, Math.min(W, safeW - 2 * g));
      out = { cx: axc, cy: clamp(ayc, minY + cw0 * ar / 2, maxY - cw0 * ar / 2), w: cw0, h: cw0 * ar, g: g };
    }
    return out;
  }

  /* ------------------------------------------------------------ раскладка - */

  function layout() {
    if (!state.overlay || !state.ink || !state.target || !state.host) return;
    var m = hostMetrics();
    if (m.w < 30 || m.h < 60) return;
    if (!state.safe) state.safe = computeSafe(m);

    var pkey = Math.round(m.w) + "x" + Math.round(m.h) + "|" + inkSig(m);
    if (pkey !== state.ptsKey) {
      state.ptsKey = pkey;
      state.pts = null;
      state.fitKey = "";
    }

    var t = state.target;
    var ar = state.ink.h / state.ink.w;
    if (!(ar > 0.02)) ar = 0.3;

    var fkey = Math.round(t.w) + "," + Math.round(t.cx) + "," + Math.round(t.cy) + "," +
      Math.round(m.w) + "," + Math.round(m.h) + "," + 0 + "," +
      Math.round(ar * 1000);
    if (fkey !== state.fitKey || !state.fit) {
      state.fitKey = fkey;
      var sk = state.safe || computeSafe(m);
      var dw = Math.max(8, Math.min(t.w, (sk.x1 - sk.x0) * m.w));
      var dh2 = dw * ar;
      var loCx = sk.x0 * m.w + dw / 2, hiCx = sk.x1 * m.w - dw / 2;
      var loCy = sk.y0 * m.h + dh2 / 2, hiCy = sk.y1 * m.h - dh2 / 2;
      var dcx = (loCx <= hiCx) ? clamp(t.cx, loCx, hiCx) : m.w / 2;
      var dcy = (loCy <= hiCy) ? clamp(t.cy, loCy, hiCy) : clamp(t.cy, dh2 / 2, m.h - dh2 / 2);
      state.fit = { cx: dcx, cy: dcy, w: dw, h: dh2, g: 0 };
      var fit = state.fit;
      var sig = Math.round(fit.cx / m.w * 100) + "/" + Math.round(fit.cy / m.h * 100) + "/" + Math.round(fit.w / m.w * 100);
      if (sig !== state.fitSig) {
        state.fitSig = sig;
        console.log(TAG, "подгонка: центр X=" + Math.round(fit.cx / m.w * 100) +
          "% Y=" + Math.round(fit.cy / m.h * 100) + "%, ширина " +
          Math.round(fit.w / m.w * 100) + "% (просили " + Math.round(t.w / m.w * 100) +
          "%), отступ " + Math.round(fit.g) + "px, точек " + ((state.pts || []).length / 2));
      }
    }

    var fit2 = state.fit;
    var ink = state.ink;
    var scale = fit2.w / ink.w;
    if (!isFinite(scale) || scale <= 0) return;

    var vb = state.vb;
    var left = fit2.cx - (ink.x + ink.w / 2 - vb[0]) * scale - (state.host.clientLeft || 0);
    var top = fit2.cy - (ink.y + ink.h / 2 - vb[1]) * scale - (state.host.clientTop || 0);

    var gw = vb[2] * scale, gh = vb[3] * scale, gl = r1(left), gt = r1(top);
    var gkey = gw + "|" + gh + "|" + gl + "|" + gt;
    if (gkey === state.lastGeom) return;
    state.lastGeom = gkey;
    var svg = state.overlay;
    svg.style.width = gw + "px";
    svg.style.height = gh + "px";
    svg.style.left = gl + "px";
    svg.style.top = gt + "px";
  }

  /* ----------------------------------------------------------- отрисовка -- */

  function playPaths(ms) {
    var paths = state.paths;
    if (!paths || !paths.length) return;
    var order = [], groups = {}, i;
    for (i = 0; i < paths.length; i++) {
      var k = paths[i].getAttribute("data-stage") || "0";
      if (!groups[k]) { groups[k] = []; order.push(k); }
      groups[k].push(paths[i]);
      paths[i].__shown = false;
      paths[i].__done = false;
      paths[i].__off = "";
    }
    var m = order.length;
    var stagger = m <= 1 ? 0 : Math.max(16, ms / (m + 0.6));
    var dur = m <= 1 ? ms : Math.min(ms, Math.max(150, stagger * 1.45));
    var t0 = performance.now();
    var seq = ++state.seq;
    for (i = 0; i < paths.length; i++) {
      paths[i].style.setProperty("stroke-dashoffset", "1000", "important");
      paths[i].style.setProperty("opacity", "0", "important");
    }
    function frame() {
      if (seq !== state.seq) return;
      var t = performance.now() - t0;
      var allDone = true;
      for (var s = 0; s < m; s++) {
        var local = (t - s * stagger) / dur;
        if (local < 1) allDone = false;
        if (local < 0) continue;
        var arr = groups[order[s]], j, el;
        if (local >= 1) {
          for (j = 0; j < arr.length; j++) {
            el = arr[j];
            if (el.__done) continue;
            el.__done = true;
            if (!el.__shown) { el.__shown = true; el.style.setProperty("opacity", "1", "important"); }
            el.style.setProperty("stroke-dashoffset", "0", "important");
          }
          continue;
        }
        var kk = 0.5 - Math.cos(Math.PI * local) / 2;
        var off = (1000 * (1 - kk)).toFixed(1);
        for (j = 0; j < arr.length; j++) {
          el = arr[j];
          if (!el.__shown) { el.__shown = true; el.style.setProperty("opacity", "1", "important"); }
          if (el.__off !== off) { el.__off = off; el.style.setProperty("stroke-dashoffset", off, "important"); }
        }
      }
      if (!allDone) {
        requestAnimationFrame(frame);
      } else {
        for (var q = 0; q < paths.length; q++) {
          paths[q].style.setProperty("opacity", "1", "important");
          paths[q].style.setProperty("stroke-dashoffset", "0", "important");
        }
      }
    }
    requestAnimationFrame(frame);
  }

  function dueAt() { return state.t0 + Math.max(0, state.total - state.drawMs); }

  function scheduleDraw() {
    if (state.scheduled) return;
    state.scheduled = true;
    var wait = Math.max(0, dueAt() - performance.now());
    console.log(TAG, "надпись начнётся через " + Math.round(wait) +
      " мс (за " + Math.round(state.drawMs) + " мс до конца обложки)");
    if (wait <= 4) startDraw();
    else setTimeout(startDraw, wait);
  }

  function startDraw() {
    if (state.drawing || state.done) return;
    if (!state.g || !state.paths.length) return;
    var remain = state.t0 + state.total - performance.now();
    var ms = clamp(remain, 400, state.drawMs);
    state.drawing = true;
    state.done = true;
    layout();
    state.g.style.setProperty("opacity", "1", "important");
    playPaths(ms);
    console.log(TAG, "рисую " + state.paths.length + " контуров за " + Math.round(ms) + " мс");
  }

  /* --------------------------------------------------------------- цикл --- */

  function tick() {
    if (!state.started || state.done) return;
    refreshRefs(false);
    if (state.host) ensureOverlay();
    if (state.overlay && !state.ink) measureInk();
    if (state.orig && state.orig.isConnected) hideOrig();
    if (state.overlay && state.ink && state.host) {
      if (!state.target) buildTarget(hostMetrics());
      if (state.target) layout();
    }
    var wait = dueAt() - performance.now();
    if (wait > 0) {
      if (state.waitTimer) clearTimeout(state.waitTimer);
      state.waitTimer = setTimeout(function () { state.waitTimer = null; tick(); }, wait + 24);
      return;
    }
    if (!state.target && state.host && state.overlay && state.ink) {
      buildTarget(hostMetrics());
      if (state.target) layout();
    }
    if (state.target) { scheduleDraw(); return; }
    if (state.waitTimer) clearTimeout(state.waitTimer);
    state.waitTimer = setTimeout(function () { state.waitTimer = null; tick(); }, 120);
  }

  function startGuard() {
    if (state.guardTimer) return;
    state.guardTimer = setInterval(function () {
      if (!state.started) return;
      var t = performance.now();
      if (t - state.guardAt < 450) return;
      state.guardAt = t;

      refreshRefs(true);
      if (state.host) ensureOverlay();
      if (state.overlay && !state.ink) measureInk();
      if (state.orig && state.orig.isConnected) hideOrig();
      if (!state.done && state.host && state.overlay && state.ink) {
        if (!state.target) buildTarget(hostMetrics());
        if (state.target) layout();
      }
      if (t - state.t0 > 90000) {
        clearInterval(state.guardTimer);
        state.guardTimer = null;
      }
    }, 500);
  }

  function begin() {
    if (state.started) return;
    var ld = letteringNow();
    if (!ld) {
      console.log(TAG, "нет сохранённой надписи — работает родной механизм");
      return;
    }
    state.started = true;
    state.L = ld.L;
    state.cover = ld.cover;
    state.vb = parseVB(ld.cover.viewBox) || [0, 0, 1000, 1000];
    state.t0 = performance.now();

    var th = themeNow();
    state.total = clamp(num(th.coverArtMs, 6000), 1500, 20000);
    state.drawMs = clamp(num(th.coverTitleDrawMs, 3000), 400, state.total);
    state.themeXY = readThemeXY();

    console.log(TAG, "старт: обложка " + Math.round(state.total) + " мс, надпись " +
      Math.round(state.drawMs) + " мс, ждём " +
      Math.round(Math.max(0, state.total - state.drawMs)) + " мс; тема: X=" +
      Math.round(state.themeXY.x * 100) + "% Y=" + Math.round(state.themeXY.y * 100) +
      "% размер=" + Math.round(state.themeXY.size));

    requestAnimationFrame(tick);
    startGuard();
  }

  /* ------------------------------------------------------------- запуск --- */

  function arm() {
    if (!document.body) return;
    if (document.body.hasAttribute("data-gate-open")) { begin(); return; }
    try {
      var mo = new MutationObserver(function () {
        if (document.body.hasAttribute("data-gate-open")) {
          mo.disconnect();
          begin();
        }
      });
      mo.observe(document.body, { attributes: true, attributeFilter: ["data-gate-open"] });
    } catch (e) {
      setTimeout(function () {
        if (document.body && document.body.hasAttribute("data-gate-open")) begin();
      }, 500);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", arm);
  } else {
    arm();
  }

  try {
    new MutationObserver(function () { recolor(); })
      .observe(document.body, { attributes: true, attributeFilter: ["data-cover"] });
  } catch (e) {}
  try { window.addEventListener("load", recolor); } catch (e) {}

  window.__magicCover = {
    lettering: letteringNow,
    data: storyData,
    begin: begin,
    layout: layout,
    recolor: recolor,
    state: state,
    theme: readThemeXY,
    refit: function () {
      state.themeXY = readThemeXY();
      state.target = null;
      state.tgtSig = "";
      state.ptsKey = ""; state.pts = null;
      state.fitKey = ""; state.fit = null;
      layout();
    }
  };
})();