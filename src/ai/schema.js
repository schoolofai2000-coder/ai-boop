// The shape every AI-written brief must have, and the checks every reply has to pass.
// One schema goes to both providers. It uses only keywords both accept: Claude rejects maxItems and
// maxLength, and Gemini ignores maxLength, so size limits live in the prompt and in checkBrief() instead.

export const LIMITS = { top: 6, topMin: 3, builders: 3, look: 2, words: 40 };

const text = (description) => ({ type: 'string', description });
const object = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
// `id` comes first so that, while streaming, a line already has its link when its words arrive.
const line = (name) => object({
  id: text('Story id from the list, for example s4'),
  name: text(name),
  text: text('One plain sentence saying what happened'),
});

export const BRIEF_SCHEMA = object({
  headline: text('One sentence: the single biggest story of the day'),
  top_stories: { type: 'array', description: 'Most important first', items: line('Company or product') },
  outages: {
    type: 'array',
    description: 'One entry per service problem; an empty list when there is none',
    items: object({
      id: text('Story id from the list'),
      name: text('The service'),
      status: { type: 'string', enum: ['ongoing', 'resolved'] },
      text: text('One plain sentence saying what is or was wrong'),
    }),
  },
  for_builders: { type: 'array', description: 'Useful tools, open-source projects or papers', items: line('Project or paper') },
  worth_a_look: { type: 'array', description: 'Discussions or curator picks', items: line('Where it comes from') },
});

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
const show = (v) => { const s = JSON.stringify(v) ?? String(v); return s.length > 60 ? `${s.slice(0, 57)}…` : s; };

/** Checks a value against the part of JSON Schema used above. Returns readable errors; an empty list means valid. */
export function validate(schema, value, path = 'reply') {
  if (schema.type === 'integer' ? !Number.isInteger(value) : typeOf(value) !== schema.type) return [`${path} must be ${/^[aeiou]/.test(schema.type) ? 'an' : 'a'} ${schema.type}, got ${typeOf(value)}`];
  if (schema.enum && !schema.enum.includes(value)) return [`${path} must be one of ${schema.enum.join(', ')}, got ${show(value)}`];
  if (schema.type === 'array') return value.flatMap((v, i) => validate(schema.items, v, `${path}[${i}]`));
  if (schema.type !== 'object') return [];
  const sub = (k) => (path === 'reply' ? k : `${path}.${k}`);
  return [
    ...schema.required.filter((k) => !Object.hasOwn(value, k)).map((k) => `${sub(k)} is missing`),
    ...Object.keys(value).filter((k) => !Object.hasOwn(schema.properties, k)).map((k) => `${sub(k)} is not allowed`),
    ...Object.keys(schema.properties).filter((k) => Object.hasOwn(value, k)).flatMap((k) => validate(schema.properties[k], value[k], sub(k))),
  ];
}

const SECTIONS = ['top_stories', 'outages', 'for_builders', 'worth_a_look'];
const wordCount = (s) => s.trim().split(/\s+/).filter(Boolean).length;

/** Checks a schema can't express: every line must point at a real story, and service problems must match the facts. */
export function checkBrief(brief, stories) {
  const errors = [];
  const count = (test) => [...stories.values()].filter(test).length;
  const news = count((i) => i.category !== 'outage'), main = count((i) => ['launch', 'breaking'].includes(i.category));
  const size = (key, min, max) => {
    const n = brief[key].length;
    if (n < min || n > max) errors.push(`${key} must have ${min === max ? min : `${min} to ${max}`} entries, got ${n}`);
  };
  size('top_stories', news ? Math.max(1, Math.min(LIMITS.topMin, main)) : 0, LIMITS.top);
  size('for_builders', 0, LIMITS.builders);
  size('worth_a_look', 0, LIMITS.look);

  const words = (path, s) => {
    const n = wordCount(s);
    if (!n) errors.push(`${path} is empty`);
    else if (n > LIMITS.words) errors.push(`${path} must be at most ${LIMITS.words} words, got ${n}`);
  };
  words('headline', brief.headline);

  const usedAt = new Map();
  for (const key of SECTIONS) {
    brief[key].forEach((entry, i) => {
      const at = `${key}[${i}]`, story = stories.get(entry.id);
      words(`${at}.name`, entry.name);
      words(`${at}.text`, entry.text);
      if (!story) { errors.push(`${at}.id ${show(entry.id)} is not in the list of stories`); return; }
      if (usedAt.has(entry.id)) errors.push(`${at}.id ${entry.id} was already used in ${usedAt.get(entry.id)}; use each story once`);
      else usedAt.set(entry.id, at);
      if (key !== 'outages') return;
      if (story.category !== 'outage') errors.push(`${at}.id ${entry.id} is not an [Outages] story`);
      const truth = { active: 'ongoing', resolved: 'resolved' }[story.status];
      if (truth && entry.status !== truth) errors.push(`${at}.status must be ${truth} for ${entry.id}, got ${entry.status}`);
    });
  }
  const listed = new Set(brief.outages.map((o) => o.id));
  for (const [id, s] of stories) if (s.category === 'outage' && !listed.has(id)) errors.push(`outages must include ${id}`);
  return errors;
}

/** The full check for one reply: is it JSON, does it follow the schema, does it match the stories? */
export function readReply(reply, stories) {
  let value;
  try { value = JSON.parse(reply); } catch (e) { return { stage: 'json', errors: [`The reply is not valid JSON: ${e.message}`] }; }
  const schemaErrors = validate(BRIEF_SCHEMA, value);
  if (schemaErrors.length) return { stage: 'schema', errors: schemaErrors };
  const factErrors = checkBrief(value, stories);
  return factErrors.length ? { stage: 'facts', errors: factErrors } : { stage: 'ok', errors: [], brief: value };
}
