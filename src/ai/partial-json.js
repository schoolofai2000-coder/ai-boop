// Reads JSON that is still arriving, so the brief can be shown while the model is writing it.
// Display only: the finished reply is always re-read with the strict JSON.parse (see schema.js).

const ESCAPES = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
const CUT = Symbol('cut');          // "nothing usable here yet"

/** Returns everything that can already be read, or undefined when nothing can. Never throws. */
export function parsePartial(src) {
  let i = 0, open = true;           // open = false once the text ends or stops making sense
  const stop = () => { open = false; return CUT; };
  const space = () => { while (i < src.length && ' \n\r\t'.includes(src[i])) i++; };

  function string() {               // i is on the opening quote
    let out = '';
    for (i++; i < src.length; i++) {
      const c = src[i];
      if (c === '"') { i++; return out; }
      if (c !== '\\') { out += c; continue; }
      const e = src[++i];
      if (e === 'u') {
        const hex = src.slice(i + 1, i + 5);
        if (!/^[0-9a-f]{4}$/i.test(hex)) break;
        out += String.fromCharCode(parseInt(hex, 16)); i += 4;
      } else if (e in ESCAPES) out += ESCAPES[e];
      else break;
    }
    open = false;
    return out.replace(/[\uD800-\uDBFF]$/, '');      // half of an emoji: its other half is still on the way
  }

  function value() {
    space();
    const c = src[i];
    if (c === '"') return string();
    if (c === '{') return object();
    if (c === '[') return array();
    const m = /^(true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)(?=[\s,\]}])/.exec(src.slice(i, i + 40));
    if (!m) return stop();
    i += m[0].length;
    return JSON.parse(m[0]);
  }

  function array() {
    const out = []; i++;
    for (space(); open && src[i] !== ']'; space()) {
      const v = value();
      if (v !== CUT) out.push(v);
      if (!open) return out;
      space();
      if (src[i] === ',') i++; else if (src[i] !== ']') { open = false; return out; }
    }
    i++;
    return out;
  }

  function object() {
    const out = {}; i++;
    for (space(); open && src[i] !== '}'; space()) {
      if (src[i] !== '"') { open = false; return out; }
      const key = string();
      if (!open) return out;
      space();
      if (src[i] !== ':') { open = false; return out; }
      i++;
      const v = value();
      if (v !== CUT) Object.defineProperty(out, key, { value: v, enumerable: true, configurable: true, writable: true });
      if (!open) return out;
      space();
      if (src[i] === ',') i++; else if (src[i] !== '}') { open = false; return out; }
    }
    i++;
    return out;
  }

  const v = value();
  return v === CUT ? undefined : v;
}
