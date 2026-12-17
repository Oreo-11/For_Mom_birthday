/* ═══════════════════════════════════════════════════════════════
   CoverAnim — движок прорисовки SVG-артов обложки.
   ═══════════════════════════════════════════════════════════════ */
(function (global) {
  'use strict';

  const EASE = function (t) {
    return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  };

  const PRESETS = {
    intro: {
      totalMs: 12000, minStageMs: 800, gapRatio: 0.15,
      durBase: 700, durCeilRatio: 0.85,
      staggerMax: 360, waveSpanMax: 700
    },
    exit: { totalMs: 6000, eraseBase: 500, holdDefault: 200 },
    preview: {
      totalMs: 2400, minStageMs: 400, gapRatio: 0.10,
      durBase: 240, durCeilRatio: 0.90,
      staggerMax: 80, waveSpanMax: 240
    }
  };

  /* ─── tween ─── */

  function tween(dur, cb) {
    return new Promise(function (resolve) {
      const D = Math.max(16, dur);
      const start = performance.now();
      function frame(now) {
        const t = Math.min(1, (now - start) / D);
        cb(t);
        if (t < 1) requestAnimationFrame(frame);
        else resolve();
      }
      requestAnimationFrame(frame);
    });
  }

  /* ─── автомат стадий (если data-stage нет) ─── */

  function isDrawing(el) {
    const t = el.nodeName.toLowerCase();
    return t === 'path' || t === 'circle' || t === 'ellipse' || t === 'line' ||
           t === 'polyline' || t === 'polygon' || t === 'rect';
  }

  function autoStage(root) {
    if (!root) return 0;
    if (root.querySelector('[data-stage]')) return 0;

    const candidates = Array.from(root.children).filter(function (el) {
      const t = el.nodeName.toLowerCase();
      return t === 'g' || isDrawing(el);
    });

    if (!candidates.length) return 0;

    /* единственный <g> — делим его детей на 3…5 стадий */
    if (candidates.length === 1 && candidates[0].nodeName.toLowerCase() === 'g') {
      const kids = Array.from(candidates[0].children).filter(function (el) {
        return isDrawing(el) || el.nodeName.toLowerCase() === 'g';
      });
      if (kids.length >= 3) {
        const nStages = Math.min(5, kids.length);
        kids.forEach(function (el, k) {
          const n = Math.floor(k * nStages / kids.length) + 1;
          el.setAttribute('data-stage', String(n));
        });
        return nStages;
      }
    }

    /* каждый top-level <g> — своя стадия */
    candidates.forEach(function (el, i) {
      el.setAttribute('data-stage', String(i + 1));
    });
    return candidates.length;
  }

  /* ─── парсинг (с авто-обёрткой и авто-стадиями) ─── */

function parse(markup, defBox, defPar) {
  const vb  = defBox || '0 0 200 200';
  const par = defPar || 'xMidYMid meet';

  function fail(err) {
    return { ok: false, viewBox: vb, par: par, inner: '', root: null, error: err, autoN: 0 };
  }

  let src = String(markup || '').trim();
  if (!src) return fail('пустой SVG');

  /* Голый фрагмент без <svg> — оборачиваем */
  if (!/<\s*svg[\s>\/]/i.test(src)) {
    src = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + vb +
          '" preserveAspectRatio="' + par + '">' + src + '</svg>';
  }

  /* ── Проход 1: HTML-парсер. Он терпим к data-draw без значения
        и молча превращает его в data-draw="". ── */
  let htmlSvg = null;
  try {
    const htmlDoc = new DOMParser().parseFromString(src, 'text/html');
    htmlSvg = htmlDoc.querySelector('svg');
  } catch (e) {
    return fail('HTML-parse: ' + e.message);
  }
  if (!htmlSvg) return fail('нет <svg> в разметке');

  /* ── Проход 2: сериализуем и перечитываем как XML.
        Это даёт чистую разметку и ловит настоящие XML-ошибки. ── */
  let xmlSvg = null;
  try {
    const cleaned = new XMLSerializer().serializeToString(htmlSvg);
    const xmlDoc  = new DOMParser().parseFromString(cleaned, 'image/svg+xml');
    const perr    = xmlDoc.querySelector('parsererror');
    if (perr) {
      const msg = (perr.textContent || '').replace(/\s+/g, ' ').slice(0, 180);
      return fail('parsererror: ' + msg);
    }
    xmlSvg = xmlDoc.documentElement;
  } catch (e) {
    return fail('XML-serialize: ' + e.message);
  }

  if (!xmlSvg || xmlSvg.nodeName.toLowerCase() !== 'svg') {
    return fail('корневой элемент не <svg>');
  }

  const autoN = autoStage(xmlSvg);

  return {
    ok: true,
    viewBox: xmlSvg.getAttribute('viewBox') || vb,
    par:     xmlSvg.getAttribute('preserveAspectRatio') || par,
    inner:   xmlSvg.innerHTML,
    root:    xmlSvg,
    autoN:   autoN
  };
}

  /* ─── измерение ─── */

  function measure(el) {
    if (el.__m) return el.__m;

    /* pathLength переопределяет длину для dasharray — снимаем всегда */
    if (el.hasAttribute && el.hasAttribute('pathLength')) {
      el.removeAttribute('pathLength');
    }

    let cs;
    try { cs = window.getComputedStyle(el); } catch (e) { return null; }

    const stroked = cs.stroke && cs.stroke !== 'none' && cs.stroke !== 'rgba(0, 0, 0, 0)';
    const filled  = cs.fill  && cs.fill  !== 'none' && cs.fill  !== 'rgba(0, 0, 0, 0)';
    const noscale = cs.vectorEffect === 'non-scaling-stroke';

    let rawLen = 0;
    if (stroked && typeof el.getTotalLength === 'function') {
      try { rawLen = el.getTotalLength(); } catch (e) { rawLen = 0; }
    }

    let lenScreen = rawLen;
    if (noscale && rawLen > 0) {
      try {
        const ctm = el.getScreenCTM && el.getScreenCTM();
        if (ctm) {
          const k = Math.sqrt(Math.abs(ctm.a * ctm.d - ctm.b * ctm.c));
          if (k > 0 && isFinite(k)) lenScreen = rawLen * k;
        }
      } catch (e) {}
    }

    let mode = 'none';
    if (stroked && lenScreen > 0.5 && isFinite(lenScreen)) mode = 'draw';
    else if (filled || stroked) mode = 'fade';

    let bbox = null;
    if (typeof el.getBBox === 'function') {
      try { bbox = el.getBBox(); } catch (e) { bbox = null; }
    }

    const m = { rawLen, lenScreen, mode, stroked, filled, bbox };
    el.__m = m;
    return m;
  }

  function prepareOne(el) {
    const m = measure(el);
    if (!m || m.mode === 'none') { el.style.opacity = '0'; return; }

    el.style.transition = 'none';
    if (m.mode === 'draw') {
      el.style.strokeDasharray  = m.lenScreen + 'px';
      el.style.strokeDashoffset = m.lenScreen + 'px';
      el.style.opacity = '1';
    } else {
      el.style.opacity = '0';
    }
  }

  function drawOne(el, dur) {
    const m = measure(el);
    if (!m || m.mode === 'none') return Promise.resolve();
    if (m.mode === 'fade') {
      return Promise.race([
        tween(dur, function (t) { el.style.opacity = String(EASE(t)); })
          .then(function () { el.style.opacity = '1'; }),
        new Promise(function (resolve) {
          setTimeout(function () { el.style.opacity = '1'; resolve(); }, dur + 80);
        })
      ]);
    }
    const from = m.lenScreen;
    el.style.strokeDasharray  = from + 'px';
    el.style.strokeDashoffset = from + 'px';
    el.style.opacity = '1';
    let done = false;
    function finish() {
      if (done) return;
      done = true;
      el.style.strokeDashoffset = '0';
    }
    return Promise.race([
      tween(dur, function (t) {
        if (done) return;
        el.style.strokeDashoffset = String(from * (1 - EASE(t)));
      }).then(finish),
      new Promise(function (resolve) {
        setTimeout(function () { finish(); resolve(); }, dur + 80);
      })
    ]);
  }

  function eraseOne(el, dur) {
    const m = measure(el);
    if (!m || m.mode === 'none') return Promise.resolve();

    if (m.mode === 'fade') {
      return tween(dur, function (t) { el.style.opacity = String(1 - EASE(t)); })
        .then(function () { el.style.opacity = '0'; });
    }

    const from = m.lenScreen;
    return tween(dur, function (t) {
      el.style.strokeDashoffset = String(from * EASE(t));
    }).then(function () { el.style.opacity = '0'; });
  }

  /* ─── выборка элементов стадии (учитывая data-stage на самом элементе) ─── */

  function elementsOfStage(layer, n) {
    const sel = '[data-stage="' + n + '"]';
    const all = Array.from(layer.querySelectorAll(
      sel + ', ' +
      sel + ' path, ' + sel + ' line, ' + sel + ' polyline, ' + sel + ' polygon, ' +
      sel + ' circle, ' + sel + ' ellipse, ' + sel + ' rect'
    ));
    return all.filter(function (el) { return isDrawing(el); });
  }

  /* ─── сортировка ─── */

  function sortEls(els, dir) {
    const arr = els.slice();
    const bb = function (el) { return (el.__m && el.__m.bbox) || { x: 0, y: 0, width: 0, height: 0 }; };
    const y  = function (el) { return bb(el).y; };
    const x  = function (el) { return bb(el).x; };

    if (dir === 'dom')     return arr;
    if (dir === 'reverse') return arr.reverse();
    if (dir === 'up')      return arr.sort(function (a, b) { return y(b) - y(a); });
    if (dir === 'left')    return arr.sort(function (a, b) { return x(a) - x(b); });
    if (dir === 'right')   return arr.sort(function (a, b) { return x(b) - x(a); });
    if (dir === 'center') {
      const bxc = arr.map(function (e) { const b = bb(e); return b.x + b.width / 2; });
      const mid = (Math.min.apply(null, bxc) + Math.max.apply(null, bxc)) / 2;
      return arr.sort(function (a, b) {
        const ba = bb(a), bbb = bb(b);
        return Math.abs((ba.x + ba.width / 2) - mid) - Math.abs((bbb.x + bbb.width / 2) - mid);
      });
    }
    return arr.sort(function (a, b) { return y(a) - y(b); });
  }

  function waveOf(el, top) {
    let node = el.parentElement;
    while (node && node !== top) {
      if (node.getAttribute) {
        const w = node.getAttribute('data-wave');
        if (w != null) return parseFloat(w) || 0;
      }
      node = node.parentElement;
    }
    return 0;
  }

  function stageDir(layer, n) {
    const g = layer.querySelector('[data-stage="' + n + '"]');
    return (g && g.getAttribute('data-dir')) || 'down';
  }

  function stageStagger(layer, n) {
    const g = layer.querySelector('[data-stage="' + n + '"][data-stagger]');
    if (!g) return NaN;
    return parseInt(g.getAttribute('data-stagger'), 10);
  }

  /* ─── intro ─── */

   function playIntro(layer, cfg, isAlive) {
    const groups = Array.from(layer.querySelectorAll('[data-stage]'));
    if (!groups.length) return Promise.resolve();
    const stages = [];
    groups.forEach(function (g) {
      const n = parseInt(g.getAttribute('data-stage'), 10);
      if (!isNaN(n) && stages.indexOf(n) === -1) stages.push(n);
    });
    stages.sort(function (a, b) { return a - b; });
    if (!stages.length) return Promise.resolve();
    const total = Math.max(cfg.minStageMs * stages.length, cfg.totalMs);
    const step  = Math.floor(total / stages.length);
    const tasks = [];
    stages.forEach(function (n, i) {
      const stageStart = i * step;
      const els = elementsOfStage(layer, n);
      if (!els.length) return;
      els.forEach(function (el) { measure(el); });
      const sorted = sortEls(els, stageDir(layer, n));
      const manual  = stageStagger(layer, n);
      const nn      = sorted.length;
      const stagger = !isNaN(manual) && manual > 0
        ? manual
        : (nn > 1 ? Math.min(cfg.staggerMax, (step * cfg.gapRatio) / (nn - 1)) : 0);
      const perPathMs = Math.round(step * cfg.durCeilRatio);
      const pairStarts = {};
      sorted.forEach(function (el, k) {
        prepareOne(el);
        let start = stageStart + waveOf(el, layer) + k * stagger;
        const pair = el.getAttribute && el.getAttribute('data-pair');
        if (pair) {
          if (pairStarts[pair] != null) start = pairStarts[pair];
          else pairStarts[pair] = start;
        }
        tasks.push(new Promise(function (resolve) {
          setTimeout(function () {
            if (!isAlive()) return resolve();
            const remaining = Math.max(200, step - (start - stageStart));
            const dur = Math.max(200, Math.min(perPathMs, Math.round(remaining * 0.95)));
            drawOne(el, dur).then(resolve);
          }, start);
        }));
      });
    });
    const fallbackMs = total + 400;
    return Promise.race([
      Promise.all(tasks),
      new Promise(function (resolve) { setTimeout(resolve, fallbackMs); })
    ]).then(function () {
      if (!isAlive()) return;
      Array.from(layer.querySelectorAll(
        '[data-stage] path, [data-stage] line, [data-stage] polyline, [data-stage] polygon, ' +
        '[data-stage] circle, [data-stage] ellipse, [data-stage] rect'
      )).forEach(function (el) {
        if (el.style && el.style.strokeDasharray) {
          el.style.strokeDashoffset = '0';
        }
      });
    });
  }

  /* ─── exit ─── */

  function playExit(layer, cfg, isAlive) {
    const steps = Array.from(layer.querySelectorAll('[data-exit-step]'));

    if (!steps.length) {
      const all = Array.from(layer.querySelectorAll(
        '[data-stage], [data-stage] path, [data-stage] line, [data-stage] polyline, ' +
        '[data-stage] polygon, [data-stage] circle, [data-stage] ellipse, [data-stage] rect'
      )).filter(isDrawing);

      return Promise.all(all.map(function (el, k) {
        return new Promise(function (resolve) {
          setTimeout(function () {
            if (!isAlive()) return resolve();
            eraseOne(el, cfg.eraseBase).then(resolve);
          }, k * 12);
        });
      }));
    }

    steps.sort(function (a, b) {
      return (+a.getAttribute('data-exit-step')) - (+b.getAttribute('data-exit-step'));
    });

    let cursor = 0;
    const tasks = [];

    steps.forEach(function (g) {
      const draw  = +g.getAttribute('data-exit-draw')  || 900;
      const hold  = +g.getAttribute('data-exit-hold')  || cfg.holdDefault;
      const erase = +g.getAttribute('data-exit-erase') || 460;

      const els = Array.from(g.querySelectorAll('path, line, polyline, polygon, circle, ellipse, rect'));
      const startDraw  = cursor;
      const startErase = startDraw + draw + hold;

      els.forEach(function (el, k) {
        measure(el);
        prepareOne(el);
        el.style.strokeDasharray  = '0';
        el.style.strokeDashoffset = '0';
        el.style.opacity = '0';

        tasks.push(new Promise(function (resolve) {
          setTimeout(function () {
            if (!isAlive()) return resolve();
            drawOne(el, draw).then(resolve);
          }, startDraw + k * 30);
        }));

        tasks.push(new Promise(function (resolve) {
          setTimeout(function () {
            if (!isAlive()) return resolve();
            eraseOne(el, erase).then(resolve);
          }, startErase + k * 20);
        }));
      });

      cursor = startErase;
    });

    return Promise.all(tasks);
  }

  /* ─── фабрика ─── */

  function create(layer, markup, opts) {
      /* ===== до нажатия на кнопку старта не рисуем и не заводим таймеры ===== */
  if (typeof document !== "undefined" &&
      document.documentElement.hasAttribute("data-tale-gate") &&
      document.body &&
      !document.body.hasAttribute("data-gate-open")) {
    try { if (layer) layer.innerHTML = ""; } catch (e) {}
    var _noop = function () {};
    return {
      mount: _noop,
      intro: function () { return Promise.resolve(); },
      preview: function () { return Promise.resolve(); },
      exit: function () { return Promise.resolve(); },
      stop: _noop,
      reset: _noop,
      destroy: _noop,
      on: _noop
    };
  }
  /* ===================================================================== */
    if (!layer) throw new Error('CoverAnim: layer required');
    const config = Object.assign({ viewBox: '0 0 200 200', par: 'xMidYMid meet', preset: 'intro' }, opts || {});

    let token = 0;
    let current = 0;
    const handlers = { stage: [], done: [], error: [] };

    function emit(name, data) {
      (handlers[name] || []).forEach(function (fn) { try { fn(data); } catch (e) {} });
    }
    function isAlive() { return current === token; }
    function revive() { current = ++token; }

    function collectPrepared() {
      return Array.from(layer.querySelectorAll(
        '[data-stage], [data-exit] path, [data-exit] line, [data-exit] polyline, ' +
        '[data-exit] polygon, [data-exit] circle, [data-exit] ellipse, [data-exit] rect, ' +
        '[data-stage] path, [data-stage] line, [data-stage] polyline, [data-stage] polygon, ' +
        '[data-stage] circle, [data-stage] ellipse, [data-stage] rect'
      )).filter(isDrawing);
    }

    function mount() {
      const parsed = parse(markup, config.viewBox, config.par);

      layer.setAttribute('viewBox', parsed.viewBox);
      layer.setAttribute('preserveAspectRatio', parsed.par);

      if (!parsed.ok) {
        layer.innerHTML = String(markup || '');
        emit('error', parsed);
        return api;
      }

      layer.innerHTML = parsed.inner;
      Array.from(layer.querySelectorAll('*')).forEach(function (el) { el.__m = null; });
      void layer.getBoundingClientRect();

      collectPrepared().forEach(prepareOne);
      return api;
    }

    function intro(over) {
      revive();
      const cfg = Object.assign({}, PRESETS[config.preset] || PRESETS.intro, over || {});
      return playIntro(layer, cfg, isAlive).then(function () {
        if (isAlive()) emit('done', { kind: 'intro' });
      });
    }

    function exit(over) {
      revive();
      const cfg = Object.assign({}, PRESETS.exit, over || {});
      return playExit(layer, cfg, isAlive).then(function () {
        if (isAlive()) emit('done', { kind: 'exit' });
      });
    }

    function stop() { token++; return Promise.resolve(); }

    function reset() {
      token++;
      Array.from(layer.querySelectorAll('*')).forEach(function (el) { el.__m = null; });
      void layer.getBoundingClientRect();
      collectPrepared().forEach(prepareOne);
      return api;
    }

    function destroy() { token++; layer.innerHTML = ''; return api; }

    function on(name, fn) {
      if (!handlers[name]) handlers[name] = [];
      handlers[name].push(fn);
      return api;
    }

    const api = { mount, intro, exit, stop, reset, destroy, on };
    return api;
  }

  /* ─── валидатор ─── */

  function validate(markup) {
    const problems = [];
    let parsed;
    try { parsed = parse(markup); }
    catch (e) { problems.push({ level: 'err', msg: 'parse исключение: ' + e.message }); return problems; }

    if (!parsed.ok) {
      problems.push({ level: 'err', msg: parsed.error });
      return problems;
    }

    problems.push({ level: 'ok', msg: 'viewBox ' + parsed.viewBox });

    if (parsed.autoN > 0) {
      problems.push({ level: 'warn', msg: 'авто-стадии: ' + parsed.autoN });
    } else {
      const stages = new Set();
      parsed.root.querySelectorAll('[data-stage]').forEach(function (g) {
        stages.add(g.getAttribute('data-stage'));
      });
      if (!stages.size) problems.push({ level: 'err', msg: 'нет стадий' });
      else if (stages.size === 1) problems.push({ level: 'info', msg: '1 стадия — блок целиком' });
      else problems.push({ level: 'ok', msg: 'стадии: ' + Array.from(stages).sort().join(', ') });
    }

    const allEls = Array.from(parsed.root.querySelectorAll('path, circle, ellipse, line, polyline, polygon, rect'));
    const orphans = allEls.filter(function (el) {
      return !el.closest('[data-stage]') && !el.closest('[data-exit]');
    });
    if (orphans.length) {
      problems.push({ level: 'warn', msg: orphans.length + ' элем. вне стадий → невидимы' });
    }

    let multipaths = 0;
    parsed.root.querySelectorAll('path').forEach(function (p) {
      const d = p.getAttribute('d') || '';
      if ((d.match(/[Mm]/g) || []).length > 1) multipaths++;
    });
    if (multipaths) {
      problems.push({ level: 'warn', msg: multipaths + ' path с подпутями → общий старт' });
    }

    const exitSteps = parsed.root.querySelectorAll('[data-exit-step]').length;
    if (exitSteps) problems.push({ level: 'info', msg: 'exit: ' + exitSteps + ' шагов' });

    return problems;
  }

  function hud(layer, problems) {
    const host = layer.parentElement || document.body;
    const box = document.createElement('div');
    box.style.cssText =
      'position:absolute;top:8px;left:8px;z-index:99999;max-width:340px;padding:8px 10px;' +
      'background:rgba(15,15,30,.88);color:#e8e8ff;font:12px/1.5 ui-monospace,monospace;' +
      'border-radius:8px;pointer-events:none;white-space:pre-wrap;box-shadow:0 4px 20px rgba(0,0,0,.4)';
    box.textContent = problems.map(function (p) {
      const icon = p.level === 'err' ? '✗ ' : p.level === 'warn' ? '⚠ ' : p.level === 'ok' ? '✓ ' : 'ℹ ';
      return icon + p.msg;
    }).join('\n');
    host.appendChild(box);
    setTimeout(function () { box.remove(); }, 14000);
  }

  global.CoverAnim = { create: create, validate: validate, hud: hud, PRESETS: PRESETS };

})(window);