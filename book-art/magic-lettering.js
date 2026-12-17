/*  /book-art/magic-lettering.js
    Волшебная линия: TTF → контуры (opentype.js) → SVG-росчерк (stroke).
    Используется в lettering.html (конструктор) и в book.html (обложка). */
(function (global) {
  "use strict";

  var BASE = "/book-art/";
  try {
    var cs = document.currentScript;
    if (cs && cs.src) BASE = cs.src.replace(/[^\/]*$/, "");
  } catch (e) {}

  /* ── каталог шрифтов ─────────────────────────────── */
  var CATALOG = {
    RuslanDisplay: {
      label: "Ruslan Display — средневековый орнамент",
      file: "RuslanDisplay-Regular.ttf",
      cdn: "https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/ruslandisplay/RuslanDisplay-Regular.ttf"
    },
    Forum: {
      label: "Forum — римские капители",
      file: "Forum-Regular.ttf",
      cdn: "https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/forum/Forum-Regular.ttf"
    },
    YesevaOne: {
      label: "Yeseva One — шикарный контраст",
      file: "YesevaOne-Regular.ttf",
      cdn: "https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/yesevaone/YesevaOne-Regular.ttf"
    },
    Prata: {
      label: "Prata — элегантный дидон",
      file: "Prata-Regular.ttf",
      cdn: "https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/prata/Prata-Regular.ttf"
    },
    Oranienbaum: {
      label: "Oranienbaum — русская антиква",
      file: "Oranienbaum-Regular.ttf",
      cdn: "https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/oranienbaum/Oranienbaum-Regular.ttf"
    },
    CormorantGaramond: {
      label: "Cormorant Garamond — мягкая классика",
      file: "CormorantGaramond-Regular.ttf",
      cdn: "https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/cormorantgaramond/static/CormorantGaramond-Regular.ttf"
    },
    PlayfairDisplay: {
      label: "Playfair Display — журнальный дидон",
      file: "PlayfairDisplay-Regular.ttf",
      cdn: "https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/playfairdisplay/static/PlayfairDisplay-Regular.ttf"
    },
    MarckScript: {
      label: "Marck Script — рукописный",
      file: "MarckScript-Regular.ttf",
      cdn: "https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/marckscript/MarckScript-Regular.ttf"
    },
    Lobster: {
      label: "Lobster — декоративный курсив",
      file: "Lobster-Regular.ttf",
      cdn: "https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/lobster/Lobster-Regular.ttf"
    }
  };

  /* ── загрузка шрифтов ────────────────────────────── */
  var fonts = {};
  var pending = {};
  var otPending = null;

  function loadOpenType() {
    if (global.opentype) return Promise.resolve(global.opentype);
    if (otPending) return otPending;
    otPending = new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = BASE + "opentype.min.js";
      s.onload = function () {
        if (global.opentype) resolve(global.opentype);
        else reject(new Error("opentype.js не определился"));
      };
      s.onerror = function () { reject(new Error("нет файла " + s.src)); };
      document.head.appendChild(s);
    });
    return otPending;
  }

  function loadFont(key) {
    if (fonts[key]) return Promise.resolve(fonts[key]);
    if (pending[key]) return pending[key];
    var info = CATALOG[key];
    if (!info) return Promise.reject(new Error("Неизвестный шрифт: " + key));

    pending[key] = loadOpenType().then(function (ot) {
      var tries = [BASE + "fonts/" + info.file];
      if (info.cdn) tries.push(info.cdn);
      var last = null;

      function next(i) {
        if (i >= tries.length) return Promise.reject(last || new Error("шрифт не найден"));
        return fetch(tries[i], { cache: "force-cache" }).then(function (r) {
          if (!r.ok) throw new Error("HTTP " + r.status);
          return r.arrayBuffer();
        }).then(function (buf) {
          var f = ot.parse(buf);
          fonts[key] = f;
          return f;
        }).catch(function (e) {
          last = e;
          console.warn("[lettering] шрифт не загрузился:", tries[i], e.message);
          return next(i + 1);
        });
      }
      return next(0);
    }).then(function (f) {
      delete pending[key];
      return f;
    }, function (e) {
      delete pending[key];
      throw e;
    });

    return pending[key];
  }

  /* ── служебное ───────────────────────────────────── */
  function esc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  }
  function num(v, d) {
    var n = Number(v);
    return isFinite(n) ? n : d;
  }

  function splitContours(d) {
    if (!d) return [];
    return String(d).split(/(?=M)/).map(function (s) { return s.trim(); }).filter(function (s) { return s; });
  }
  function contourStartPoint(d) {
    var m = d.match(/M\s*(-?\d*\.?\d+)\s+(-?\d*\.?\d+)/);
    return m ? [Number(m[1]), Number(m[2])] : null;
  }
  function contourEndPoint(d) {
    if (/Z\s*$/i.test(d)) return contourStartPoint(d);
    var nums = d.match(/-?\d*\.?\d+/g);
    if (!nums || nums.length < 2) return null;
    return [Number(nums[nums.length - 2]), Number(nums[nums.length - 1])];
  }
  function contourBounds(d) {
    var nums = d.match(/-?\d*\.?\d+/g) || [];
    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (var i = 0; i < nums.length; i += 2) {
      var x = Number(nums[i]);
      var y = Number(nums[i + 1]);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    return { minX: minX, maxX: maxX, minY: minY, maxY: maxY };
  }

  /* ── шрифт → контуры ─────────────────────────────── */
  function fontToContours(font, text, fontSize, tracking) {
    var contours = [];
    var missing = [];
    var scale = fontSize / (font.unitsPerEm || 1000);
    var x = 0;
    var letterCount = 0;
    var chars = Array.from(String(text));

    for (var ci = 0; ci < chars.length; ci++) {
      var ch = chars[ci];
      if (ch === " " || ch === "\u00A0") {
        var sp = font.charToGlyph(" ");
        var adv = sp ? (sp.advanceWidth * scale) : (fontSize * 0.3);
        x += adv + tracking * 2;
        continue;
      }
      var glyph = font.charToGlyph(ch);
      if (!glyph || glyph.index === 0) {
        missing.push(ch);
        x += fontSize * 0.3;
        continue;
      }
      var path = glyph.getPath(x, 0, fontSize);
      var d = path.toPathData(2);
      var parts = splitContours(d);
      for (var i = 0; i < parts.length; i++) {
        contours.push({ d: parts[i], glyph: ch, contourIndex: i });
      }
      letterCount++;
      x += glyph.advanceWidth * scale + tracking;
    }
    return { contours: contours, totalWidth: x - tracking, missing: missing, letterCount: letterCount };
  }

  /* ── композитор ──────────────────────────────────── */
  function composeFont(font, text, o) {
    o = o || {};
    var fontSize = 1000;
    var stroke = num(o.stroke, 20);
    var tracking = num(o.tracking, 20);
    var continuous = !!o.continuous;

    var r = fontToContours(font, text, fontSize, tracking);
    var contours = r.contours;

    if (!contours.length) {
      return {
        viewBox: "0 0 10 10", width: 0, height: 0,
        paths: [], glyphs: 0, missing: r.missing, stroke: stroke, tracking: tracking
      };
    }

    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    contours.forEach(function (c) {
      var b = contourBounds(c.d);
      if (b.minX < minX) minX = b.minX;
      if (b.maxX > maxX) maxX = b.maxX;
      if (b.minY < minY) minY = b.minY;
      if (b.maxY > maxY) maxY = b.maxY;
    });

    var pad = Math.max(stroke * 1.2, 30);
    var vbW = (maxX - minX) + pad * 2;
    var vbH = (maxY - minY) + pad * 2;
    var viewBox = (minX - pad).toFixed(2) + " " + (minY - pad).toFixed(2) + " " +
                  vbW.toFixed(2) + " " + vbH.toFixed(2);

    var paths = [];

    if (continuous && contours.length > 1) {
      var combinedD = "";
      var prevEnd = null;
      contours.forEach(function (c, i) {
        var startPt = contourStartPoint(c.d);
        if (i === 0) {
          combinedD = c.d;
        } else if (prevEnd && startPt) {
          var midX = (prevEnd[0] + startPt[0]) / 2;
          var midY = Math.min(prevEnd[1], startPt[1]) -
                     Math.hypot(startPt[0] - prevEnd[0], startPt[1] - prevEnd[1]) * 0.18;
          combinedD += " Q " + midX.toFixed(2) + " " + midY.toFixed(2) + " " +
                       startPt[0].toFixed(2) + " " + startPt[1].toFixed(2);
          var stripped = c.d.replace(/^\s*M\s*-?\d*\.?\d+\s*-?\d*\.?\d+/, "");
          combinedD += " " + stripped;
        } else {
          combinedD += " " + c.d;
        }
        prevEnd = contourEndPoint(c.d);
      });
      paths.push({ d: combinedD, stage: 1 });
    } else {
      contours.forEach(function (c, i) {
        paths.push({ d: c.d, stage: i + 1 });
      });
    }

    return {
      viewBox: viewBox,
      width: Math.ceil(vbW),
      height: Math.ceil(vbH),
      paths: paths,
      glyphs: r.letterCount,
      missing: r.missing,
      stroke: stroke,
      tracking: tracking
    };
  }

  /* ── разметка ────────────────────────────────────── */
  var uidSeq = 0;

  function toSvg(comp, o) {
    o = o || {};
    var color = o.color || "#f3cc73";
    var stroke = o.stroke != null ? o.stroke : comp.stroke;
    var cap = o.roundCaps === false ? "butt" : "round";
    var animated = o.animated !== false;
    var uid = "ml" + (++uidSeq);

    var ps = comp.paths.map(function (p, i) {
      return "<path" + (animated ? ' data-stage="' + (i + 1) + '"' : "") +
        ' d="' + p.d + '" pathLength="1000" fill="none" stroke="' + esc(color) + '"' +
        ' stroke-width="' + stroke + '" stroke-linecap="' + cap +
        '" stroke-linejoin="' + cap + '"/>';
    }).join("");

    var defs = "";
    var gOpen = "<g>";
    if (o.glow) {
      defs = '<defs><filter id="gl_' + uid + '" x="-15%" y="-15%" width="130%" height="130%">' +
        '<feGaussianBlur stdDeviation="14" result="b"/>' +
        '<feFlood flood-color="' + esc(color) + '" flood-opacity="0.5"/>' +
        '<feComposite in2="b" operator="in"/>' +
        '<feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge>' +
        '</filter></defs>';
      gOpen = '<g filter="url(#gl_' + uid + ')">';
    }

    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + comp.viewBox + '" ' +
           'preserveAspectRatio="xMidYMid meet">' + defs + gOpen + ps + '</g></svg>';
  }

  /* ── анимация росчерка ───────────────────────────── */
  function play(container, totalMs) {
    var my = (container.__mlSeq = (container.__mlSeq || 0) + 1);
    var paths = Array.prototype.slice.call(container.querySelectorAll("path[data-stage]"))
      .sort(function (a, b) { return Number(a.dataset.stage) - Number(b.dataset.stage); });
    if (!paths.length) return;

    paths.forEach(function (p) {
      p.style.strokeDasharray = "1000";
      p.style.strokeDashoffset = "1000";
    });

    var total = Math.max(200, Number(totalMs) || 3000);
    var n = paths.length;
    var isSeq = n === 1;
    var stagger = isSeq ? total / n : Math.max(20, total / (n + 0.6));
    var dur = isSeq ? Math.max(stagger, 120) : Math.min(total, stagger * 1.45);
    var now = (window.performance && performance.now) ? performance.now() : Date.now();

    paths.forEach(function (p, i) {
      var startAt = now + i * stagger;
      function frame(t) {
        if (container.__mlSeq !== my) return;
        var k = Math.max(0, Math.min(1, (t - startAt) / dur));
        if (k <= 0) { requestAnimationFrame(frame); return; }
        var e = 0.5 - Math.cos(Math.PI * k) / 2;
        p.style.strokeDashoffset = ((1 - e) * 1000).toFixed(2);
        if (k < 1) requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    });
  }

  function reset(container) {
    var ps = container.querySelectorAll("path[data-stage]");
    for (var i = 0; i < ps.length; i++) {
      ps[i].style.strokeDasharray = "";
      ps[i].style.strokeDashoffset = "";
    }
  }

  function stop(container) {
    container.__mlSeq = (container.__mlSeq || 0) + 1;
    reset(container);
  }

  /* ── экспорт ─────────────────────────────────────── */
  global.MagicLettering = {
    base: BASE,
    catalog: function () {
      return Object.keys(CATALOG).map(function (k) {
        return { key: k, label: CATALOG[k].label };
      });
    },
    loadFont: loadFont,
    compose: function (text, o) {
      o = o || {};
      return loadFont(o.font || "RuslanDisplay").then(function (f) {
        return composeFont(f, text, o);
      });
    },
    toSvg: toSvg,
    play: play,
    reset: reset,
    stop: stop
  };

})(window);