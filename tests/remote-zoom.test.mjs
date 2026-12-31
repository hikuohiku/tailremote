import test from 'node:test';
import assert from 'node:assert/strict';

import { installInput } from '../web/input.js';
import { installMobileUI } from '../web/mobile-ui.js';

function createClassList() {
  const set = new Set();
  return {
    add(...names) { for (const n of names) set.add(n); },
    remove(...names) { for (const n of names) set.delete(n); },
    contains(n) { return set.has(n); },
    toggle(n, force) {
      const next = force === undefined ? !set.has(n) : Boolean(force);
      if (next) set.add(n);
      else set.delete(n);
      return next;
    },
  };
}

function createFakeElement(id = '') {
  const listeners = new Map();
  const attrs = new Map();
  const children = [];
  const styleProps = new Map();
  const el = {
    id,
    hidden: false,
    inert: false,
    value: '',
    title: '',
    dataset: {},
    classList: createClassList(),
    style: {
      transition: '',
      transform: '',
      setProperty(k, v) { styleProps.set(k, v); },
      getPropertyValue(k) { return styleProps.get(k) || ''; },
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent(type, init = {}) {
      const ev = {
        type,
        target: el,
        cancelable: true,
        defaultPrevented: false,
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() {},
        ...init,
      };
      for (const fn of listeners.get(type) || []) fn(ev);
      return ev;
    },
    click() {
      const ev = {
        type: 'click',
        target: el,
        detail: 1,
        preventDefault() {},
        stopPropagation() {},
      };
      el.onclick?.(ev);
    },
    focus() {
      if (globalThis.document) globalThis.document.activeElement = el;
    },
    blur() {},
    contains(node) { return node === el || children.includes(node); },
    querySelectorAll() { return []; },
    replaceChildren(...nodes) {
      children.length = 0;
      children.push(...nodes);
    },
    append(...nodes) { children.push(...nodes); },
    get firstElementChild() { return children[0] || null; },
    getBoundingClientRect() {
      return { left: 100, top: 700, right: 278, bottom: 800, width: 178, height: 100 };
    },
    setPointerCapture() {},
    hasPointerCapture() { return false; },
    releasePointerCapture() {},
  };
  return el;
}

function setupTouchHarness(initialTouchMode = 'mouse') {
  const elements = new Map();
  const make = (id, hidden = false) => {
    const e = createFakeElement(id);
    e.hidden = hidden;
    elements.set(id, e);
    return e;
  };
  const stage = make('stage');
  const touchCursor = make('touchCursor', true);
  const softKeyboard = make('softKeyboard');
  const mouseDock = make('mouseDock', true);
  const mouseWheel = make('mouseWheel');
  const dockKeyboard = make('dockKeyboard', true);
  const dockZoom = make('dockZoom', true);
  const mouseButton = make('mouseButton');
  const keyBar = make('keyBar', true);
  make('statsHud', true);
  make('connection', true);
  const panel = make('panel', true);
  panel.open = false;

  const winListeners = new Map();
  const docListeners = new Map();
  const fakeWindow = {
    innerWidth: 390,
    innerHeight: 844,
    scrollX: 0,
    scrollY: 0,
    scrollTo() {},
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    dispatchEvent(type, ev = {}) {
      for (const fn of winListeners.get(type) || []) fn({ type, ...ev });
    },
  };
  const body = createFakeElement('body');
  const documentElement = createFakeElement('html');
  const fakeDocument = {
    body,
    documentElement,
    hidden: false,
    activeElement: stage,
    getElementById(id) { return elements.get(id) || null; },
    createElement(tag) { return createFakeElement(tag); },
    querySelectorAll() { return []; },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
  };

  class NoopObserver {
    observe() {}
    disconnect() {}
  }

  const saved = new Map();
  const installGlobals = () => {
    const globals = {
      window: fakeWindow,
      document: fakeDocument,
      MutationObserver: NoopObserver,
      ResizeObserver: NoopObserver,
      requestAnimationFrame: () => 1,
      cancelAnimationFrame: () => {},
    };
    for (const [k, v] of Object.entries(globals)) {
      saved.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
      Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
    }
  };
  const restoreGlobals = () => {
    for (const [k, desc] of saved.entries()) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
  };

  installGlobals();

  const zoomCalls = [];
  const zoom = {
    scale: 1,
    isZoomed: false,
    keyboardInset: 0,
    viewport: { left: 0, top: 0, right: 390, bottom: 844, width: 390, height: 844 },
    frame: { left: 0, top: 100, width: 390, height: 220 },
    zoomAt(...args) { zoomCalls.push(args); },
    panBy() {},
    settle() {},
    stopSettle() {},
    isOutOfBounds() { return false; },
    setKeyboardInset() {},
  };

  const prefs = { touch: initialTouchMode };
  const sent = [];
  const input = installInput({
    zoom,
    touchViewer: true,
    stage,
    touchCursor,
    softKeyboard,
    mode: () => (prefs.touch === 'direct' ? 'direct' : 'mouse'),
    getHost: () => ({ platform: 'linux' }),
    getSwapCtrlCmd: () => false,
    send: (ev) => { sent.push(ev); return true; },
    cancelPending: () => {},
  });
  const mobile = installMobileUI({
    touchViewer: true,
    zoom,
    input,
    getHost: () => ({ platform: 'linux' }),
    getPrefs: () => prefs,
    save: () => {},
    closePanel: () => {},
    restoreStageFocus: () => {},
  });
  mobile.refreshTouchMode();

  return {
    stage,
    mouseDock,
    mouseWheel,
    dockKeyboard,
    dockZoom,
    mouseButton,
    keyBar,
    prefs,
    zoom,
    zoomCalls,
    sent,
    input,
    mobile,
    cleanup() {
      input.releaseAll(false);
      restoreGlobals();
    },
  };
}

test('dockZoom toggle switches 2-finger pinch between local viewer zoom and remote magnify', () => {
  const h = setupTouchHarness('mouse');
  try {
    assert.equal(h.dockZoom.hidden, false);
    assert.equal(h.dockZoom.getAttribute('aria-pressed'), 'false');
    assert.equal(h.dockZoom.classList.contains('dock-solo'), false);

    // Default (OFF): 2-finger pinch zooms local viewer only, sends no magnify.
    h.sent.length = 0;
    h.stage.dispatchEvent('touchstart', {
      targetTouches: [{ clientX: 150, clientY: 200 }, { clientX: 250, clientY: 200 }],
    });
    h.stage.dispatchEvent('touchmove', {
      targetTouches: [{ clientX: 130, clientY: 200 }, { clientX: 270, clientY: 200 }],
    });
    h.stage.dispatchEvent('touchend', { targetTouches: [] });

    assert.ok(h.zoomCalls.length > 0, 'local zoom.zoomAt should run when remote zoom is OFF');
    assert.equal(h.sent.filter((e) => e.type === 'magnify').length, 0);

    // Tap #dockZoom to enable remote zoom.
    h.zoomCalls.length = 0;
    h.sent.length = 0;
    h.dockZoom.click();
    assert.equal(h.input.isRemoteZoom(), true);
    assert.equal(h.dockZoom.getAttribute('aria-pressed'), 'true');

    // ON: 2-finger spread + pinch sends magnify begin -> change(+) -> change(-) -> end on first finger lift.
    h.stage.dispatchEvent('touchstart', {
      targetTouches: [{ clientX: 150, clientY: 200 }, { clientX: 250, clientY: 200 }],
    });
    h.stage.dispatchEvent('touchmove', {
      targetTouches: [{ clientX: 135, clientY: 200 }, { clientX: 265, clientY: 200 }], // lock at span 130
    });
    h.stage.dispatchEvent('touchmove', {
      targetTouches: [{ clientX: 102.5, clientY: 200 }, { clientX: 297.5, clientY: 200 }], // spread to span 195 (+0.5)
    });
    h.stage.dispatchEvent('touchmove', {
      targetTouches: [{ clientX: 135, clientY: 200 }, { clientX: 265, clientY: 200 }], // pinch back to 130 (-0.333)
    });
    assert.equal(h.zoomCalls.length, 0, 'local zoom.zoomAt must not run while remote zoom is ON');

    // Lifting 1 finger immediately emits magnify phase: end so host Ctrl never lingers.
    h.stage.dispatchEvent('touchend', {
      targetTouches: [{ clientX: 135, clientY: 200 }],
    });
    const mags = h.sent.filter((e) => e.type === 'magnify');
    assert.deepEqual(
      mags.map((m) => m.phase),
      ['begin', 'change', 'change', 'end'],
    );
    assert.ok(Math.abs(mags[1].amount - 0.5) < 1e-6);
    assert.ok(mags[2].amount < 0);

    // Lifting the second finger does not emit duplicate magnify end.
    h.stage.dispatchEvent('touchend', { targetTouches: [] });
    assert.equal(h.sent.filter((e) => e.type === 'magnify').length, 4);

    // 2-finger parallel drag still sends normal remote scroll even while remote zoom is ON.
    h.sent.length = 0;
    h.stage.dispatchEvent('touchstart', {
      targetTouches: [{ clientX: 160, clientY: 200 }, { clientX: 220, clientY: 200 }],
    });
    h.stage.dispatchEvent('touchmove', {
      targetTouches: [{ clientX: 160, clientY: 170 }, { clientX: 220, clientY: 170 }],
    });
    h.stage.dispatchEvent('touchend', { targetTouches: [] });
    assert.equal(h.sent.filter((e) => e.type === 'magnify').length, 0);
    assert.ok(h.sent.some((e) => e.type === 'wheel' && e.dy > 0));
  } finally {
    h.cleanup();
  }
});

test('toggling remote zoom off mid-pinch or touchcancel cleanly ends magnify without snapping local zoom', () => {
  const h = setupTouchHarness('direct');
  try {
    assert.equal(h.dockZoom.classList.contains('dock-solo'), true);
    h.dockZoom.click();
    h.sent.length = 0;

    // Mid-pinch toggle OFF immediately emits magnify end and ignores further moves until lift.
    h.stage.dispatchEvent('touchstart', {
      targetTouches: [{ clientX: 150, clientY: 200 }, { clientX: 250, clientY: 200 }],
    });
    h.stage.dispatchEvent('touchmove', {
      targetTouches: [{ clientX: 130, clientY: 200 }, { clientX: 270, clientY: 200 }],
    });
    h.stage.dispatchEvent('touchmove', {
      targetTouches: [{ clientX: 110, clientY: 200 }, { clientX: 290, clientY: 200 }],
    });
    h.dockZoom.click(); // toggle OFF mid-gesture
    assert.equal(h.input.isRemoteZoom(), false);
    assert.equal(h.sent.filter((e) => e.type === 'magnify').at(-1)?.phase, 'end');

    h.stage.dispatchEvent('touchmove', {
      targetTouches: [{ clientX: 90, clientY: 200 }, { clientX: 310, clientY: 200 }],
    });
    h.stage.dispatchEvent('touchend', { targetTouches: [] });
    assert.equal(h.zoomCalls.length, 0, 'mid-gesture toggle off must not call zoom.zoomAt');

    // touchcancel mid-pinch also emits magnify end.
    h.dockZoom.click();
    h.sent.length = 0;
    h.stage.dispatchEvent('touchstart', {
      targetTouches: [{ clientX: 150, clientY: 200 }, { clientX: 250, clientY: 200 }],
    });
    h.stage.dispatchEvent('touchmove', {
      targetTouches: [{ clientX: 120, clientY: 200 }, { clientX: 280, clientY: 200 }],
    });
    h.stage.dispatchEvent('touchcancel');
    assert.deepEqual(
      h.sent.filter((e) => e.type === 'magnify').map((m) => m.phase),
      ['begin', 'end'],
    );
  } finally {
    h.cleanup();
  }
});

test('virtual mouseWheel drags magnify remote host when dockZoom is ON and scrolls when OFF', () => {
  const h = setupTouchHarness('mouse');
  try {
    // OFF: dragging mouseWheel emits wheel events.
    h.sent.length = 0;
    h.mouseWheel.dispatchEvent('pointerdown', { pointerId: 1, clientY: 750 });
    h.mouseWheel.dispatchEvent('pointermove', { pointerId: 1, clientY: 730 });
    h.mouseWheel.dispatchEvent('pointerup', { pointerId: 1, clientY: 730 });
    assert.ok(h.sent.some((e) => e.type === 'wheel'));
    assert.equal(h.sent.filter((e) => e.type === 'magnify').length, 0);

    // ON: dragging mouseWheel up zooms in (amount > 0), down zooms out (amount < 0), and ends on pointerup.
    h.dockZoom.click();
    h.sent.length = 0;
    h.mouseWheel.dispatchEvent('pointerdown', { pointerId: 2, clientY: 750 });
    h.mouseWheel.dispatchEvent('pointermove', { pointerId: 2, clientY: 730 }); // drag up -> zoom in
    h.mouseWheel.dispatchEvent('pointermove', { pointerId: 2, clientY: 745 }); // drag down -> zoom out
    h.mouseWheel.dispatchEvent('pointerup', { pointerId: 2, clientY: 745 });

    assert.equal(h.sent.filter((e) => e.type === 'wheel').length, 0);
    const mags = h.sent.filter((e) => e.type === 'magnify');
    assert.deepEqual(mags.map((m) => m.phase), ['begin', 'change', 'change', 'end']);
    assert.ok(mags[1].amount > 0, 'dragging wheel up should zoom in (positive amount)');
    assert.ok(mags[2].amount < 0, 'dragging wheel down should zoom out (negative amount)');

    // Non-drag tap on mouseWheel still performs middle-click without emitting magnify.
    h.sent.length = 0;
    h.mouseWheel.dispatchEvent('pointerdown', { pointerId: 3, clientY: 750 });
    h.mouseWheel.dispatchEvent('pointerup', { pointerId: 3, clientY: 750 });
    assert.equal(h.sent.filter((e) => e.type === 'magnify').length, 0);
    assert.deepEqual(
      h.sent.filter((e) => e.type === 'pointer').map((p) => [p.action, p.button]),
      [['down', 1], ['up', 1]],
    );
  } finally {
    h.cleanup();
  }
});
