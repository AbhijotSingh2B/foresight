// A small stand-in for the browser's DOM: enough for the page's own modules to run in Node.
export class El {
  constructor(tagName = 'div') {
    Object.assign(this, { tagName: tagName.toUpperCase(), children: [], attributes: {}, listeners: {}, classes: new Set(), dataset: {}, textContent: '', hidden: false, checked: false, disabled: false, value: '', className: '', scrollTop: 0, scrollHeight: 0, clientHeight: 400, offsetHeight: 40, offsetTop: 0, parent: null });
    this.style = { props: {}, setProperty(k, v) { this.props[k] = v; } };
    this.classList = {
      add: (c) => this.classes.add(c),
      remove: (c) => this.classes.delete(c),
      toggle: (c, on) => (on ?? !this.classes.has(c) ? this.classes.add(c) : this.classes.delete(c)),
      contains: (c) => this.classes.has(c),
    };
  }
  get childElementCount() { return this.children.length; }
  addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
  dispatch(type, event = {}) {
    for (const fn of this.listeners[type] ?? []) fn({ button: 0, pointerId: 1, detail: 1, target: this, preventDefault() {}, ...event });
  }
  dispatchEvent(event) { this.dispatch(event.type); }
  append(...nodes) {
    for (const node of nodes) if (node instanceof El) node.parent = this;
    this.children.push(...nodes);
  }
  prepend(...nodes) { this.append(...nodes); }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  remove() {}
  setAttribute(k, v) { this.attributes[k] = String(v); }
  getAttribute(k) { return this.attributes[k] ?? null; }
  removeAttribute(k) { delete this.attributes[k]; }
  toggleAttribute(k, on) { if (on) this.attributes[k] = ''; else delete this.attributes[k]; }
  contains(node) { return node === this || this.children.some((child) => child.contains?.(node)); }
  closest() { return null; }
  querySelectorAll() { return []; }
  focus() { globalThis.document.activeElement = this; }
  blur() {}
  setPointerCapture() {}
  hasPointerCapture() { return true; }
  getBoundingClientRect() { return { left: 0, top: 0, width: 375, height: 100 }; }
  getContext() { return drawing; }
}

export const drawCalls = { arc: 0, fillRect: 0 };
const drawing = new Proxy({}, {
  get(target, name) {
    if (name in target) return target[name];
    if (name === 'createLinearGradient' || name === 'createRadialGradient') return () => ({ addColorStop() {} });
    if (name === 'createImageData') return (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) });
    if (name === 'getImageData') return (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) });
    return (...args) => { if (name in drawCalls) drawCalls[name]++; return args; };
  },
  set: (target, name, value) => { target[name] = value; return true; },
});

/** Every element with an id in some HTML, with the attributes that matter at the start. */
function elementsIn(html) {
  return [...html.matchAll(/<(\w+)([^>]*\sid="([^"]+)"[^>]*)>/g)].map(([, tag, attributes, id]) => {
    const element = new El(tag);
    element.id = id;
    element.hidden = /\shidden(?=[\s>]|$)/.test(attributes);
    for (const [, name, value] of attributes.matchAll(/\s([\w-]+)="([^"]*)"/g)) element.attributes[name] = value;
    return element;
  });
}

/** Sets up `document`, `window` and friends. Every id looked up must exist, as on the real page. */
export function installDom({ html, wide = true, ...globals }) {
  const elements = new Map();
  const register = (list) => list.forEach((element) => elements.set(element.id, element));
  register(elementsIn(html));
  const listeners = { document: {}, window: {} };
  const document = {
    hidden: false,
    body: new El('body'),
    head: new El('head'),
    documentElement: new El('html'),
    activeElement: null,
    getElementById: (id) => elements.get(id) ?? null,
    createElement: (tag) => new El(tag),
    addEventListener: (type, fn) => (listeners.document[type] ??= []).push(fn),
  };
  const stored = new Map();
  Object.assign(globalThis, {
    document,
    getComputedStyle: () => ({ color: '#eee', transform: 'none' }),
    matchMedia: (query) => ({ matches: query.includes('min-width') && wide, addEventListener() {} }),
    ResizeObserver: class { observe() {} },
    DOMParser: class {
      parseFromString(text) {
        const found = elementsIn(text);
        register(found);
        return { body: { childNodes: found } };
      }
    },
    localStorage: { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, String(v)) },
    ...globals,
  });
  globalThis.window = { devicePixelRatio: 2, addEventListener: (type, fn) => (listeners.window[type] ??= []).push(fn) };
  return { elements, listeners, document, stored };
}
