import { BASE_CSS, GRID_SPAN_CSS, LAYER_ORDER } from '@/core/export/base-css'
import { MEDIA_CSS, MEDIA_JS } from '@/core/export/media-runtime'
import { NAV_CSS, NAV_JS } from '@/core/export/nav-runtime'
import { SLIDER_JS } from '@/core/export/slider-runtime'
import { MOCK_BASE_CSS } from '@/core/treatments/mocks'
import { SHADER_CSS } from '@/core/export/shaders'

/**
 * Runs inside every sandboxed clip iframe. Live changes (tokens, motion, copy,
 * fonts) arrive by postMessage so frames never reload or flash; height goes back
 * to the parent so frames size to their content.
 */
const BRIDGE = `(function () {
  var tokens = document.getElementById('mx-tokens');
  var motion = document.getElementById('mx-motion');
  var blockStyle = document.getElementById('mx-blocks');
  var post = function (m) { m.ns = 'mx'; parent.postMessage(m, '*'); };
  var last = -1;
  function report() {
    var h = Math.ceil(document.body.getBoundingClientRect().height);
    if (h !== last) { last = h; post({ height: h }); }
  }
  function sections() {
    var out = [];
    document.querySelectorAll('[data-mx-slot]').forEach(function (el) {
      out.push({ slot: el.getAttribute('data-mx-slot'), top: el.offsetTop, height: el.offsetHeight });
    });
    return out;
  }

  // ---- blocks: ids in document order, matching core/blocks.ts indexBlocks ----
  document.querySelectorAll('[data-mx-block]').forEach(function (el, i) { if (!el.hasAttribute('data-mx-b')) el.setAttribute('data-mx-b', 'b' + i); });
  /* Named icons say which icon they show in a plain attribute, as exports do, so a clip can style by it. */
  document.querySelectorAll('svg[data-mx-icon]').forEach(function (svg) { svg.setAttribute('data-icon', svg.getAttribute('data-mx-icon')); });
  var byId = function (id) { return id ? document.querySelector('[data-mx-b="' + id + '"]') : null; };
  /* Anything you can pick: a block, or a group (a header, a row of buttons) read off the layout's class names. */
  var PICK = '[data-mx-block], [data-mx-group]';
  var up = function (el) { return el && el.parentElement ? el.parentElement.closest(PICK) : null; };
  var rect = function (el) {
    if (!el) return null;
    var r = el.getBoundingClientRect();
    // A box-less element (display: contents, as slider items are) measures 0×0: take what its children draw.
    if (!r.width && !r.height && getComputedStyle(el).display === 'contents') {
      var l = Infinity, t = Infinity, rt = -Infinity, b = -Infinity;
      for (var i = 0; i < el.children.length; i++) {
        var c = rect(el.children[i]);
        if (!c || (!c.w && !c.h)) continue;
        l = Math.min(l, c.x); t = Math.min(t, c.y); rt = Math.max(rt, c.x + c.w); b = Math.max(b, c.y + c.h);
      }
      if (l < Infinity) return { x: l, y: t, w: rt - l, h: b - t };
    }
    var out = { x: r.left, y: r.top, w: r.width, h: r.height, r: radius(el, r) };
    if (el.hasAttribute('data-section-grid')) out.gridGap = parseFloat(getComputedStyle(el).columnGap) || 0;
    return out;
  };
  /* The element's own corner (its top-left one), so an outline can hug its shape: px, or a share of its short side. */
  var radius = function (el, r) {
    var v = getComputedStyle(el).borderTopLeftRadius || '0', n = parseFloat(v) || 0, short = Math.min(r.width, r.height);
    if (v.indexOf('%') > 0) n = (n / 100) * short;
    return Math.min(n, short / 2);
  };
  var editMode = false, noteMode = false, sel = null, hoverId = null, editing = null, tracked = [], drag = null;
  function reportTracked() {
    if (!tracked.length) return;
    var out = {};
    tracked.forEach(function (id) { var el = byId(id); if (el) out[id] = rect(el); });
    post({ rects: out });
  }

  /* A click picks what you clicked: the smallest block or group under the pointer. What's around it is a click on its
     own padding, a click again on what's selected, the bar's crumb or Escape away. */
  function target(node) {
    return node && node.closest ? node.closest(PICK) : null;
  }
  function fieldEl(el) {
    if (!el) return null;
    if (el.hasAttribute('data-mx-field')) return el;
    var all = el.querySelectorAll('[data-mx-field]');
    for (var i = 0; i < all.length; i++) if (all[i].closest('[data-mx-block]') === el) return all[i];
    return null;
  }
  /* The selection's box, and its type size (the block bar's size steps start from what's on screen). */
  function reportSel() { var el = byId(sel), r = rect(el); if (r && el) r.font = parseFloat(getComputedStyle(el).fontSize); post({ selRect: r }); }

  document.addEventListener('pointermove', function (e) {
    if (!editMode || editing || drag || carrying) return;
    var t = target(e.target);
    var id = t ? t.getAttribute('data-mx-b') : null;
    if (id !== hoverId) { hoverId = id; post({ hover: id ? { id: id, rect: rect(t) } : null }); }
  });
  /* A slider's track scrolling moves what's selected: keep the outlines on it. */
  document.addEventListener('scroll', function () { requestAnimationFrame(function () { if (sel) reportSel(); reportTracked(); }); }, true);
  document.addEventListener('pointerleave', function () { if (hoverId) { hoverId = null; post({ hover: null }); } });
  /* Press on the selected item (or anything in it) and move: the item is picked up. The parent draws the drag; the
     frame keeps the pointer until it's let go (it pressed here), so it passes the moves along. */
  var press = null, carrying = false, swallow = false;
  function itemOf(el) { for (var n = el; n; n = up(n)) if (n.getAttribute('data-mx-block') === 'item') return n; return null; }
  document.addEventListener('pointerdown', function (e) {
    if (!editMode || noteMode || editing || e.button !== 0 || !e.isPrimary) return;
    swallow = false;
    var it = itemOf(target(e.target)), s = byId(sel);
    /* Not in a list item: the selection itself, when it sits in a group or card (a button in a row), moves among its own. */
    var holder = s && !(it && it.contains(s)) && s.contains(e.target) ? up(s) : null;
    var inGroup = holder && (holder.hasAttribute('data-mx-group') || holder.getAttribute('data-mx-block') === 'card') ? s : null;
    var moving = it && s && it.contains(s) ? it : inGroup;
    press = moving ? { id: moving.getAttribute('data-mx-b'), x: e.clientX, y: e.clientY, pointer: e.pointerId } : null;
  }, true);
  document.addEventListener('dragstart', function (e) { if (press) e.preventDefault(); });
  document.addEventListener('pointermove', function (e) {
    if (!press || press.pointer !== e.pointerId) return;
    if (!carrying) {
      if (Math.abs(e.clientX - press.x) + Math.abs(e.clientY - press.y) < 5) return;
      carrying = true; swallow = true;
      document.documentElement.setPointerCapture(e.pointerId);
      document.documentElement.style.userSelect = 'none';
      var ws = getSelection(); if (ws) ws.removeAllRanges();
      if (hoverId) { hoverId = null; post({ hover: null }); }
      post({ dragItem: { id: press.id, x: press.x, y: press.y } });
    }
    e.preventDefault();
    post({ dragMove: { x: e.clientX, y: e.clientY } });
  }, true);
  function letGo(e) {
    if (!press || press.pointer !== e.pointerId) return;
    if (carrying) {
      post({ dragEnd: e.type === 'pointerup' ? 'drop' : 'cancel' });
      document.documentElement.style.userSelect = '';
    }
    press = null; carrying = false;
  }
  document.addEventListener('pointerup', letGo, true);
  document.addEventListener('pointercancel', letGo, true);
  document.addEventListener('lostpointercapture', letGo, true);

  /* Note mode: click marks a block, drag marks an area. */
  document.addEventListener('pointerdown', function (e) {
    if (!editMode || !noteMode || e.button !== 0) return;
    /* Starting on words lets the browser select them (Koati-style "select text to change it"). */
    var field = e.target.closest ? e.target.closest('[data-mx-field]') : null;
    if (!field) e.preventDefault();
    drag = { x: e.clientX, y: e.clientY, moved: false, field: field };
  }, true);
  document.addEventListener('pointermove', function (e) {
    if (!drag) return;
    var w = e.clientX - drag.x, h = e.clientY - drag.y;
    if (drag.field) return; /* selecting text, not drawing */
    if (!drag.moved && Math.abs(w) + Math.abs(h) < 6) return;
    /* Dragging lets go of the snapped block and draws a free area instead. */
    if (!drag.moved && hoverId) { hoverId = null; post({ hover: null }); }
    drag.moved = true;
    post({ drag: { x: Math.min(drag.x, e.clientX), y: Math.min(drag.y, e.clientY), w: Math.abs(w), h: Math.abs(h) } });
  }, true);
  document.addEventListener('pointerup', function (e) {
    if (!drag) return;
    var d = drag; drag = null;
    var px = e.clientX, py = e.clientY, tgt = e.target;
    /* The selection settles just after the pointer lifts, so look a tick later. */
    setTimeout(function () {
      if (d.field) {
        var ws = getSelection();
        var quote = ws ? ws.toString().replace(/\s+/g, ' ').trim() : '';
        if (quote && ws.rangeCount && d.field.contains(ws.getRangeAt(0).commonAncestorContainer)) {
          var r = ws.getRangeAt(0).getBoundingClientRect();
          var b = d.field.closest('[data-mx-block]');
          post({ words: { block: b ? b.getAttribute('data-mx-b') : null, field: d.field.getAttribute('data-mx-field'), quote: quote, rect: { x: r.left, y: r.top, w: r.width, h: r.height } } });
          return;
        }
        if (ws) ws.removeAllRanges();
      }
      if (d.moved) {
        post({ drag: null, area: { x: Math.min(d.x, px), y: Math.min(d.y, py), w: Math.abs(px - d.x), h: Math.abs(py - d.y) } });
      } else {
        var t = target(tgt);
        post({ notePick: t ? t.getAttribute('data-mx-b') : null, rect: t ? rect(t) : null, at: { x: px, y: py } });
      }
    }, 0);
  }, true);
  document.addEventListener('click', function (e) {
    /* The click that ends carrying an item is not a click. */
    if (swallow) { swallow = false; e.preventDefault(); e.stopPropagation(); return; }
    if (!editMode) return;
    if (noteMode) { e.preventDefault(); e.stopPropagation(); return; }
    /* Words being edited inside a tab's label: keep the click from switching the tab (which would end the edit). */
    if (editing && editing.contains(e.target)) { if (e.target.closest && e.target.closest('label')) e.preventDefault(); return; }
    /* Dots, tabs, toggles and accordions still work while editing: the click switches them, and selects as usual. */
    if (e.target.matches && e.target.matches('input[type=radio], input[type=checkbox]')) return;
    if (e.target.closest && e.target.closest('[data-slider-prev], [data-slider-next], [data-slider-dot], [data-nav-toggle]')) return;
    /* A question or a toggle: the first click selects it without opening or switching it; a click on it once it's
       selected (or on something selected inside it) works it. */
    var holder = e.target.closest && e.target.closest('label, summary');
    if (holder) {
      var hit = target(e.target), hid = hit ? hit.getAttribute('data-mx-b') : null, s0 = byId(sel);
      if (!(hid && hid === sel) && !(s0 && (holder.contains(s0) || s0.contains(holder)))) e.preventDefault();
      clearTimeout(upTimer);
      post({ pick: hid });
      return;
    }
    e.preventDefault(); e.stopPropagation();
    /* A click only ever selects: words are edited with a double-click, ↵ or the bar's Edit text. */
    var t = target(e.target);
    var id = t ? t.getAttribute('data-mx-b') : null;
    /* A click on what's already selected picks what's around it (a link, its item, the list, the section), and clicking
       the same spot again keeps climbing, once the double-click window has passed, so a double-click still edits the
       words. Past the section it starts again from what you clicked. A click on something else inside the selection
       picks that. */
    var s = byId(sel);
    if (id && (id === sel || (climb === t && s && s.contains(t)))) {
      clearTimeout(upTimer);
      if (e.detail === 1) upTimer = setTimeout(function () { climb = t; var p = up(s); post({ pick: p ? p.getAttribute('data-mx-b') : null }); }, 260);
      return;
    }
    clearTimeout(upTimer);
    climb = null;
    post({ pick: id });
  }, true);
  var upTimer = 0, climb = null;
  document.addEventListener('dblclick', function (e) {
    clearTimeout(upTimer);
    if (!editMode || noteMode) return;
    if (editing && editing.contains(e.target)) return; /* the page's own word selection */
    e.preventDefault();
    var w = e.target.closest ? e.target.closest('[data-mx-field]') : null;
    /* A picture or an icon has no words: a double-click opens what changes it. */
    var art = e.target.closest ? e.target.closest('[data-mx-block="image"], [data-mx-block="icon"]') : null;
    if (art && !w) { post({ pick: art.getAttribute('data-mx-b'), openMenu: true }); return; }
    var f = w && fieldEl(w.closest('[data-mx-block]')) === w ? w : fieldEl(byId(sel) || target(e.target));
    if (f) { post({ pick: f.closest('[data-mx-block]').getAttribute('data-mx-b') }); startEdit(f, caretAt(e.clientX, e.clientY)); }
  }, true);
  /* A file dragged onto a picture fills it; dropped anywhere else on the page it does nothing (never opens the file). */
  var dropId = null;
  var hasFiles = function (e) { var t = e.dataTransfer && e.dataTransfer.types; return !!t && [].indexOf.call(t, 'Files') >= 0; };
  var pictureAt = function (node) { return node && node.closest ? node.closest('[data-mx-block="image"]') : null; };
  var overDrop = function (p) {
    var id = p ? p.getAttribute('data-mx-b') : null;
    if (id === dropId) return;
    dropId = id;
    post({ dropOver: p ? { id: id, rect: rect(p) } : null });
  };
  document.addEventListener('dragover', function (e) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    var p = editMode && !noteMode ? pictureAt(e.target) : null;
    e.dataTransfer.dropEffect = p ? 'copy' : 'none';
    overDrop(p);
  }, true);
  document.addEventListener('dragleave', function (e) { if (!e.relatedTarget) overDrop(null); }, true);
  document.addEventListener('drop', function (e) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    var p = editMode && !noteMode ? pictureAt(e.target) : null;
    overDrop(null);
    var f = e.dataTransfer.files && e.dataTransfer.files[0];
    if (p && f) post({ dropFile: { id: p.getAttribute('data-mx-b'), file: f } });
  }, true);
  /* A picture pasted while the page has focus goes to the selected picture (the board decides). */
  document.addEventListener('paste', function (e) {
    if (!editMode || editing || formField(e.target)) return;
    var f = e.clipboardData && e.clipboardData.files && e.clipboardData.files[0];
    if (f) { e.preventDefault(); post({ pasteFile: f }); }
  }, true);
  /* The caret where a press landed (Koati's caretAt). */
  function caretAt(x, y) {
    if (document.caretPositionFromPoint) { var p = document.caretPositionFromPoint(x, y); if (!p) return null; var r = document.createRange(); r.setStart(p.offsetNode, p.offset); r.collapse(true); return r; }
    return document.caretRangeFromPoint ? document.caretRangeFromPoint(x, y) : null;
  }
  /* Edit words in place: with the caret where you pressed, or (from ↵ or the bar) all of them selected. */
  function startEdit(f, caret) {
    if (editing) return;
    editing = f;
    var before = f.textContent;
    f.setAttribute('contenteditable', 'plaintext-only');
    f.setAttribute('data-mx-editing', '');
    f.focus();
    var r = caret && f.contains(caret.startContainer) ? caret : null;
    if (!r) { r = document.createRange(); r.selectNodeContents(f); }
    var ws = getSelection(); ws.removeAllRanges(); ws.addRange(r);
    var done = function (keep) {
      if (editing !== f) return;
      editing = null;
      f.removeAttribute('contenteditable'); f.removeAttribute('data-mx-editing');
      f.removeEventListener('keydown', onKey); f.removeEventListener('blur', onBlur);
      var ws2 = getSelection(); if (ws2) ws2.removeAllRanges();
      var text = f.textContent.replace(/\\s+/g, ' ').trim();
      if (!keep || !text) { f.textContent = before; post({ editing: false }); return; }
      post({ word: { field: f.getAttribute('data-mx-field'), value: text }, editing: false });
    };
    var onKey = function (e) {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); done(true); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false); }
    };
    var onBlur = function () { done(true); };
    f.addEventListener('keydown', onKey); f.addEventListener('blur', onBlur);
    post({ editing: true });
    requestAnimationFrame(report);
  }
  /* The canvas pans with the wheel. Horizontal gestures over sliders belong to their track. */
  document.addEventListener('wheel', function (e) {
    var track = e.target.closest && e.target.closest('[data-slider-track]');
    var sideways = e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY);
    if (track && sideways && !e.ctrlKey && !e.metaKey && track.scrollWidth > track.clientWidth) return;
    e.preventDefault();
    post({ wheel: { dx: e.deltaX, dy: e.deltaY, mode: e.deltaMode, x: e.clientX, y: e.clientY, ctrl: e.ctrlKey, meta: e.metaKey, shift: e.shiftKey } });
  }, { passive: false });
  /* Safari pinches with gesture events: the page's zoom, never the frame's. */
  ['gesturestart', 'gesturechange', 'gestureend'].forEach(function (t) {
    document.addEventListener(t, function (e) {
      e.preventDefault();
      post({ gesture: { phase: t === 'gesturestart' ? 'start' : t === 'gesturechange' ? 'change' : 'end', scale: e.scale || 1, x: e.clientX || 0, y: e.clientY || 0 } });
    });
  });
  /* Keys pressed while the frame has focus still drive the canvas, except those typed into the page's own form fields
     (a newsletter box): Space, L or Backspace there are typing, not Mix, Lock or Hide. */
  var formField = function (t) { return !!(t && t.closest && t.closest('input, textarea, select')); };
  document.addEventListener('keydown', function (e) {
    if (editing || formField(e.target)) return;
    if (editMode && e.key === 'Enter' && sel) { var f = fieldEl(byId(sel)); if (f) { e.preventDefault(); startEdit(f); return; } }
    post({ key: { key: e.key, code: e.code, meta: e.metaKey, ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey } });
    if (e.key === ' ' || e.key === 'Tab' || e.key.indexOf('Arrow') === 0 || e.key === 'PageUp' || e.key === 'PageDown' || ((e.metaKey || e.ctrlKey) && (e.key === 'd' || e.key === 'D' || (e.key.length === 1 && '=+-_01'.indexOf(e.key) >= 0)))) e.preventDefault();
  });
  /* …and their release, so a key held down out here (Space pans) is let go of too. */
  document.addEventListener('keyup', function (e) {
    if (editing || formField(e.target)) return;
    post({ key: { key: e.key, code: e.code, meta: e.metaKey, ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey, up: true } });
  });
  /* A tab, toggle or accordion switched: what's selected and tracked may have moved, and the height changed. */
  function remeasure() { requestAnimationFrame(function () { report(); if (sel) reportSel(); reportTracked(); }); }
  document.addEventListener('change', remeasure, true);
  document.addEventListener('toggle', remeasure, true);
  /* Selecting something that's out of sight (in a closed tab or answer, or a slide out of view) brings it into view. */
  function reveal(el) {
    if (!el) return;
    if (el.getClientRects().length) {
      var tr = el.closest('[data-slider-track]');
      if (tr) {
        var slide = el; while (slide && slide.parentElement !== tr) slide = slide.parentElement;
        var r = slide && rect(slide), t = rect(tr);
        if (r && t && (r.x < t.x || r.x + r.w > t.x + t.w)) tr.scrollBy({ left: r.x - t.x, behavior: 'smooth' });
      }
      return;
    }
    for (var n = el; n && n !== document.body; n = n.parentElement) {
      if (n.tagName === 'DETAILS' && !n.open) { var sm = n.querySelector(':scope > summary'); if (!sm || !sm.contains(el)) n.open = true; }
      if (n.getAttribute && n.getAttribute('data-mx-block') === 'item') {
        var radios = n.querySelectorAll('input[type=radio]');
        for (var i = 0; i < radios.length; i++) {
          var it = radios[i].closest('[data-mx-block="item"]');
          if (it === n && !radios[i].checked) { radios[i].checked = true; radios[i].dispatchEvent(new Event('change', { bubbles: true })); break; }
        }
      }
    }
  }

  /* ---- pictures and moving media in image blocks (same elements the exports write) ---- */
  var blobUrls = {}, lastMedia = null;
  function mk(tag, attrs) { var e = document.createElement(tag); Object.keys(attrs).forEach(function (k) { if (attrs[k] != null) e.setAttribute(k, attrs[k]); }); return e; }
  /* Mockups bring their CSS along: one stylesheet for every mockup on the page. */
  function mockStyles(media) {
    var seen = {}, out = [];
    Object.keys(media).forEach(function (k) { var m = media[k]; if (m && m.kind === 'mock' && m.css && !seen[m.css]) { seen[m.css] = 1; out.push(m.css); } });
    var s = document.getElementById('mx-mocks');
    var css = out.length ? '@layer blocks {\\n' + out.join('\\n') + '\\n}' : '';
    if (s.textContent !== css) s.textContent = css;
  }
  /* ---- live shaders: the player (/mx-shaders.js) is fetched from the app the first time one is needed ---- */
  var shaderWait = null;
  function withShaders(cb) {
    if (window.mxShaders) return cb(window.mxShaders);
    if (!shaderWait) { shaderWait = []; post({ needShaders: true }); }
    shaderWait.push(cb);
  }
  function shaderEl(cls, spec, label) {
    var s = mk('div', { class: 'mx-shader ' + cls, 'aria-hidden': label ? null : 'true', role: label ? 'img' : null, 'aria-label': label || null });
    s.setAttribute('data-shader', JSON.stringify(spec));
    return s;
  }
  /* Same shader as before: new dials go in place (dragging one doesn't rebuild the canvas). */
  function showShader(s, spec) {
    var json = JSON.stringify(spec);
    s.setAttribute('data-shader', json);
    withShaders(function (x) {
      if (!s.isConnected) return;
      if (!s.hasAttribute('data-wired')) x.wire(s.parentElement);
      else if (!s.__mxSpec || JSON.stringify(s.__mxSpec) !== json) x.update(s, spec);
    });
  }
  function dropShaders(scope) { scope.querySelectorAll(':scope > .mx-shader').forEach(function (s) { if (window.mxShaders) window.mxShaders.dispose(s); }); }
  function drawBackdrop(spec) {
    var root = document.querySelector('[data-mx-section]');
    if (!root) return;
    var cur = root.querySelector(':scope > .mx-backdrop');
    if (!spec) { if (cur) { if (window.mxShaders) window.mxShaders.dispose(cur); cur.remove(); } return; }
    if (cur && JSON.parse(cur.getAttribute('data-shader')).id !== spec.id) { if (window.mxShaders) window.mxShaders.dispose(cur); cur.remove(); cur = null; }
    if (!cur) { cur = shaderEl('mx-backdrop', spec); root.appendChild(cur); }
    showShader(cur, spec);
  }

  function drawMedia(media) {
    mockStyles(media);
    document.querySelectorAll('[data-mx-block="image"]').forEach(function (el) {
      var m = media[el.getAttribute('data-mx-b')];
      var key = m ? JSON.stringify(m) + (m.asset && blobUrls[m.asset] ? '+' : '') : '';
      if (el.__mxKey === key) return;
      el.__mxKey = key;
      var live = m && m.kind === 'shader' ? el.querySelector(':scope > .mx-shader') : null;
      if (live && JSON.parse(live.getAttribute('data-shader')).id === m.shader.id) {
        if (m.alt) live.setAttribute('aria-label', m.alt);
        showShader(live, m.shader);
        return;
      }
      dropShaders(el);
      el.querySelectorAll(':scope > .mx-media, :scope > .mx-play').forEach(function (x) { x.remove(); });
      if (!m) { el.removeAttribute('data-mx-has-media'); el.removeAttribute('data-lightbox'); el.removeAttribute('data-wired'); return; }
      if (getComputedStyle(el).position === 'static') el.setAttribute('data-mx-rel', '');
      el.setAttribute('data-mx-has-media', m.fit);
      el.toggleAttribute('data-lightbox', !!m.lightbox);
      el.removeAttribute('data-wired');
      var src = m.asset ? blobUrls[m.asset] : m.src;
      var label = m.alt || null;
      if (m.kind === 'video') {
        if (!src) { if (m.poster) el.appendChild(mk('img', { class: 'mx-media', src: m.poster, alt: '' })); return; }
        var v = mk('video', { class: 'mx-media', src: src, poster: m.poster, playsinline: '', muted: '', preload: 'metadata', 'data-play': m.play || 'inview', 'aria-label': label, 'data-asset': m.asset || null });
        v.muted = true; if (m.loop) v.loop = true;
        v.addEventListener('loadeddata', report);
        el.appendChild(v);
      } else if (m.kind === 'lottie') {
        if (!src) return;
        el.appendChild(mk('canvas', { class: 'mx-media', 'data-lottie': src, 'data-play': m.play || 'inview', 'data-loop': String(m.loop !== false), role: 'img', 'aria-label': label, 'data-asset': m.asset || null }));
      } else if (m.kind === 'shader') {
        var sh = shaderEl('mx-media', m.shader, m.alt);
        el.appendChild(sh);
        showShader(sh, m.shader);
      } else if (m.kind === 'mock') {
        el.insertAdjacentHTML('beforeend', m.html);
        requestAnimationFrame(report);
      } else if (m.kind === 'embed') {
        if (m.poster) el.appendChild(mk('img', { class: 'mx-media', src: m.poster, alt: m.alt || '' }));
        el.appendChild(mk('button', { type: 'button', class: 'mx-play', 'data-embed': m.player, 'aria-label': label ? 'Play video: ' + label : 'Play video' }));
      } else {
        var img = mk('img', { class: 'mx-media', src: src, alt: m.alt || '' });
        img.onload = report;
        el.appendChild(img);
      }
      // Where the subject is: the crop keeps it in frame (MediaFill.focus).
      if (m.focus) el.querySelectorAll(':scope > img.mx-media, :scope > video.mx-media').forEach(function (x) { x.style.objectPosition = Math.round(m.focus.x * 100) + '% ' + Math.round(m.focus.y * 100) + '%'; });
      if (window.mxMedia) window.mxMedia.wire(el);
    });
  }
  /* ---- named icons, redrawn in the style guide's set ---- */
  var iconOrig = null;
  var KEEP_OUT = /^(viewbox|fill|stroke|stroke-width|stroke-linecap|stroke-linejoin|xmlns)$/i;
  function drawIcons(ic) {
    if (!iconOrig) iconOrig = [];
    /* New icons arrive with list items you add, so look for unseen ones every time. */
    document.querySelectorAll('svg:not([data-mx-i])').forEach(function (svg) {
      var b = svg.closest('[data-mx-block]');
      var iconBlock = b && b.getAttribute('data-mx-block') === 'icon' && b.querySelector('svg') === svg ? b.getAttribute('data-mx-b') : null;
      if (!svg.hasAttribute('data-mx-icon') && !iconBlock) return;
      if (svg.hasAttribute('data-mx-icon')) svg.setAttribute('data-icon', svg.getAttribute('data-mx-icon'));
      svg.setAttribute('data-mx-i', String(iconOrig.length));
      iconOrig.push({ html: svg.outerHTML, block: iconBlock, name: svg.getAttribute('data-mx-icon'), animated: !!svg.querySelector('[class]') });
    });
    iconOrig.forEach(function (o, i) {
      var cur = document.querySelector('[data-mx-i="' + i + '"]');
      if (!cur) return;
      var ov = ic && o.block ? ic.overrides[o.block] : null;
      var name = ov || o.name;
      var html = o.html;
      if (ic && name && ic.glyphs[name] && !(o.animated && !ov) && (!ic.only || ov)) {
        var t = document.createElement('template'); t.innerHTML = ic.glyphs[name];
        var next = t.content.firstElementChild;
        var orig = document.createElement('template'); orig.innerHTML = o.html;
        Array.prototype.forEach.call(orig.content.firstElementChild.attributes, function (a) { if (!KEEP_OUT.test(a.name)) next.setAttribute(a.name, a.value); });
        next.setAttribute('data-mx-icon', name);
        next.setAttribute('data-icon', name);
        html = next.outerHTML;
      }
      if (cur.outerHTML !== html) cur.outerHTML = html;
    });
  }

  /* ---- lists you changed: swap the list (or a marquee's mirrored copy) in place ---- */
  var listOrig = {}, listPatched = [], listKey = '[]';
  function patchLists(patches) {
    var key = JSON.stringify(patches);
    if (key === listKey) return;
    listKey = key;
    var had = {};
    document.querySelectorAll('[data-mx-b]').forEach(function (el) { had[el.getAttribute('data-mx-b')] = true; });
    /* Things the section added (a banner) come out, then go back in where they're still wanted. */
    document.querySelectorAll('[data-mx-extra]').forEach(function (x) { x.remove(); });
    listPatched.forEach(function (sel) { var cur = document.querySelector(sel); if (cur && listOrig[sel]) cur.replaceWith(listOrig[sel].cloneNode(true)); });
    listPatched = [];
    linkKey = ''; /* items that came or went need their links again */
    patches.forEach(function (p) {
      var cur = document.querySelector(p.sel);
      if (!cur) return;
      var t = document.createElement('template'); t.innerHTML = p.html;
      var next = t.content.firstElementChild;
      if (!next) return;
      if (p.before) cur.before(next);
      else if (p.after) cur.after(next);
      else {
        if (!listOrig[p.sel]) listOrig[p.sel] = cur.cloneNode(true);
        cur.replaceWith(next);
        listPatched.push(p.sel);
      }
      /* Items that were already on the page don't play their entrance again; new ones do. */
      next.getAnimations({ subtree: true }).forEach(function (a) {
        var tg = a.effect && a.effect.target, item = tg && tg.closest && tg.closest('[data-mx-b]');
        if (!item || had[item.getAttribute('data-mx-b')]) { try { a.finish(); } catch (_) {} }
      });
    });
    if (window.mxMedia) window.mxMedia.wire(document);
    /* The selection may be in what was just swapped in (an item you added): mark it again, and bring a new one into
       view (a slide off to the side, a tab that isn't open). The selection can arrive before the patch, too. */
    if (sel) {
      var ns = byId(sel);
      if (ns) { ns.setAttribute('data-mx-sel', ''); if (!had[sel]) reveal(ns); }
      requestAnimationFrame(reportSel);
    }
  }

  /* ---- where links lead: real hrefs, and following them while previewing ---- */
  var linkKey = '';
  function linkEl(b) {
    if (b.tagName === 'A') return b;
    var all = b.querySelectorAll('a');
    for (var i = 0; i < all.length; i++) if (all[i].closest('[data-mx-block]') === b) return all[i];
    return null;
  }
  function drawLinks(links) {
    var key = JSON.stringify(links);
    if (key === linkKey) return;
    linkKey = key;
    Object.keys(links).forEach(function (id) {
      var b = byId(id), a = b && linkEl(b), l = links[id];
      if (!a) return;
      a.setAttribute('href', l.href);
      if (l.slot) a.setAttribute('data-mx-goto', l.slot); else a.removeAttribute('data-mx-goto');
    });
  }
  document.addEventListener('click', function (e) {
    if (editMode) return;
    var a = e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    /* A sandboxed frame never navigates itself. */
    e.preventDefault();
    if (a.hasAttribute('data-mx-goto')) post({ goto: a.getAttribute('data-mx-goto') });
    else if (a.getAttribute('href') !== '#') post({ open: a.getAttribute('href') });
  });

  /* The lightbox opens over the whole app, not inside this section's frame. */
  window.__mxLightbox = function (p) {
    var clean = { kind: p.kind, src: p.src, poster: p.poster, alt: p.alt, player: p.player };
    post({ lightbox: clean, asset: (p.asset || null) });
  };

  new ResizeObserver(function () { report(); post({ sections: sections() }); if (sel) reportSel(); reportTracked(); }).observe(document.body);
  if (document.fonts) document.fonts.ready.then(report);
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (!d || d.ns !== 'mx') return;
    if (typeof d.css === 'string') tokens.textContent = d.css;
    if (typeof d.motion === 'boolean' && motion) motion.media = d.motion ? 'all' : 'not all';
    if (d.fonts) d.fonts.forEach(function (href) {
      if (!href || document.querySelector('link[href="' + href + '"]')) return;
      var l = document.createElement('link'); l.rel = 'stylesheet'; l.href = href; document.head.appendChild(l);
      l.onload = report;
    });
    if (d.lists) patchLists(d.lists);
    if (d.links) drawLinks(d.links);
    if (d.fields !== undefined) document.querySelectorAll('[data-mx-field],[data-mx-mirror]').forEach(function (el) {
      if (el === editing) return;
      if (!el.hasAttribute('data-mx-original')) el.setAttribute('data-mx-original', el.textContent);
      var k = el.getAttribute('data-mx-field') || el.getAttribute('data-mx-mirror');
      var v = d.fields && d.fields[k] != null ? d.fields[k] : el.getAttribute('data-mx-original');
      if (el.textContent !== v) el.textContent = v;
    });
    if (typeof d.outline === 'boolean') document.documentElement.toggleAttribute('data-mx-outline', d.outline);
    if (d.slider) {
      var sliderRoot = document.querySelector('[data-mx-section]');
      if (sliderRoot) [['data-slide', d.slider.slide], ['data-show', d.slider.show], ['data-intro', d.slider.intro]].forEach(function (a) {
        if (a[1] == null) sliderRoot.removeAttribute(a[0]); else sliderRoot.setAttribute(a[0], String(a[1]));
      });
    }
    if (d.blocks) {
      blockStyle.textContent = d.blocks.css;
      document.querySelectorAll('[data-mx-b]').forEach(function (el) {
        var v = d.blocks.variants[el.getAttribute('data-mx-b')];
        if (v) el.setAttribute('data-mx-v', v); else el.removeAttribute('data-mx-v');
      });
    }
    if (d.blobs) Object.keys(d.blobs).forEach(function (id) { if (!blobUrls[id]) blobUrls[id] = URL.createObjectURL(d.blobs[id]); });
    if (d.media) lastMedia = d.media;
    if (d.media || d.blobs) drawMedia(lastMedia || {});
    if (d.backdrop !== undefined) drawBackdrop(d.backdrop);
    if (typeof d.shadersJs === 'string' && !window.mxShaders) {
      var sc = document.createElement('script'); sc.textContent = d.shadersJs; document.head.appendChild(sc);
      var waiting = shaderWait || []; shaderWait = null;
      if (window.mxShaders) waiting.forEach(function (cb) { cb(window.mxShaders); });
    }
    if (d.icons !== undefined) drawIcons(d.icons);
    if (typeof d.edit === 'boolean') {
      editMode = d.edit;
      document.documentElement.toggleAttribute('data-mx-edit', d.edit);
      if (!d.edit && hoverId) { hoverId = null; post({ hover: null }); }
    }
    if (d.select !== undefined) {
      sel = d.select;
      document.querySelectorAll('[data-mx-sel]').forEach(function (x) { x.removeAttribute('data-mx-sel'); });
      var se = byId(sel); if (se) { se.setAttribute('data-mx-sel', ''); reveal(se); }
      reportSel();
    }
    if (d.clearSelection) { var cs = getSelection(); if (cs) cs.removeAllRanges(); }
    if (typeof d.noteMode === 'boolean') { noteMode = d.noteMode; document.documentElement.toggleAttribute('data-mx-note', d.noteMode); }
    if (d.track) { tracked = d.track; reportTracked(); }
    if (d.editText) { var f = fieldEl(byId(d.editText)); if (f) startEdit(f); }
    if (d.replay) document.getAnimations().forEach(function (a) { try { a.cancel(); a.play(); } catch (_) {} });
    requestAnimationFrame(function () { report(); if (sel) reportSel(); reportTracked(); });
  });
  post({ ready: true });
  report();
})();`

const FRAME_CSS = `html, body { overflow: hidden; }
html { cursor: default; }
html[data-mx-outline] body > * { outline: 2px dashed color-mix(in srgb, currentColor 35%, transparent); outline-offset: -6px; }
html[data-mx-edit], html[data-mx-edit] * { cursor: default; }
html[data-mx-edit] :is([data-mx-block], a, button, summary, label, select), html[data-mx-edit] :is([data-mx-block], a, button, summary, label) * { cursor: pointer; }
html[data-mx-note], html[data-mx-note] * { cursor: crosshair !important; user-select: none; }
html[data-mx-note] [data-mx-field], html[data-mx-note] [data-mx-field] * { cursor: text !important; user-select: text; }
html[data-mx-note] ::selection { background: color-mix(in srgb, #ff6aa8 35%, transparent); }
html[data-mx-edit] [data-mx-editing], html[data-mx-edit] [data-mx-editing] * { outline: none; cursor: text; caret-color: currentColor; }
html[data-mx-edit] [data-mx-editing]::selection { background: color-mix(in srgb, #ff6aa8 32%, transparent); }
[data-mx-rel] { position: relative; }
[data-mx-has-media] { overflow: hidden; }
[data-mx-has-media] > :not(.mx-media, .mx-play) { visibility: hidden; }
img.mx-media { position: absolute; inset: 0; width: 100%; height: 100%; max-width: none; object-fit: cover; display: block; border-radius: inherit; }
[data-mx-has-media='contain'] > img.mx-media { object-fit: contain; }
`


export interface SrcdocInput {
  html: string
  css: string
  motionCss?: string | null
  tokensCss: string
  fontHrefs: (string | null)[]
  motion?: boolean
  outline?: boolean
  blocksCss?: string
}

export function buildSrcdoc(i: SrcdocInput): string {
  const links = i.fontHrefs
    .filter(Boolean)
    .map((h) => `<link rel="stylesheet" href="${h}">`)
    .join('\n')
  return `<!doctype html>
<html${i.outline ? ' data-mx-outline' : ''}><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="preconnect" href="https://cdn.fontshare.com" crossorigin>
${links}
<style>${LAYER_ORDER}</style>
<style id="mx-tokens">${i.tokensCss}</style>
<style id="mx-base">@layer base {\n${BASE_CSS}}\n${FRAME_CSS}\n${GRID_SPAN_CSS}\n${NAV_CSS}</style>
<style id="mx-clip">@layer clip {\n${i.css}\n}</style>
<style id="mx-motion"${i.motion === false ? ' media="not all"' : ''}>@layer motion {\n${i.motionCss ?? ''}\n}</style>
<style id="mx-blocks">${i.blocksCss ?? ''}</style>
<style id="mx-media-css">${MEDIA_CSS}</style>
<style id="mx-mocks-base">@layer blocks {\n${MOCK_BASE_CSS}}</style>
<style id="mx-mocks"></style>
<style id="mx-shaders">${SHADER_CSS}</style>
</head><body>
${i.html}
<script>${BRIDGE}</script>
<script>${MEDIA_JS}</script>
<script>${SLIDER_JS}</script>
<script>${NAV_JS}</script>
</body></html>`
}
