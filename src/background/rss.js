// Minimal RSS 2.0 + Atom parser. Service workers have no DOMParser, so this works on the raw text.
import { decodeEntities, stripTags } from '../shared/util.js';

function tag(block, name) {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`, 'i'));
  if (!m) return '';
  return m[1].replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1').trim();
}

function atomLink(block) {
  const links = [...block.matchAll(/<link\b([^>]*)\/?>/gi)].map((m) => m[1]);
  const pick = links.find((a) => /rel=["']alternate["']/i.test(a)) || links.find((a) => !/rel=/i.test(a)) || links[0];
  const href = pick && pick.match(/href=["']([^"']+)["']/i);
  return href ? decodeEntities(href[1]) : '';
}

/** @returns {{title:string, url:string, ts:number, summary:string}[]} */
export function parseFeed(xml) {
  const out = [];
  const isAtom = /<feed[\s>]/i.test(xml) && !/<rss[\s>]/i.test(xml);
  const blocks = xml.match(isAtom ? /<entry\b[\s\S]*?<\/entry>/gi : /<item\b[\s\S]*?<\/item>/gi) || [];
  for (const b of blocks) {
    // Atom type="html" titles are escaped markup: decode once, then strip the tags. Plain titles may legitimately contain "<dialog>".
    const rawTitle = tag(b, 'title');
    const title = stripTags(/<title\b[^>]*type=["']html["']/i.test(b) ? decodeEntities(rawTitle) : rawTitle);
    const url = isAtom ? atomLink(b) : decodeEntities(stripTags(tag(b, 'link')) || stripTags(tag(b, 'guid')));
    const dateStr = tag(b, 'pubDate') || tag(b, 'published') || tag(b, 'updated') || tag(b, 'dc:date');
    const ts = Date.parse(stripTags(dateStr));
    const summary = stripTags(tag(b, 'description') || tag(b, 'summary') || '').slice(0, 280);
    if (title && url) out.push({ title, url, ts: Number.isFinite(ts) ? ts : 0, summary });
  }
  return out;
}
