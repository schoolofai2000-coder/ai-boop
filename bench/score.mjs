// Did the finished brief do what its task asked? Everything here is a plain rule, so scoring is the same every time.
const lower = (s) => s.toLowerCase();
const numbersIn = (s) => new Set((s.match(/\d+(?:[.,]\d+)*/g) || []).map((n) => n.replace(/,/g, '')));

/** Returns what went wrong, in words. An empty list means the task succeeded. */
export function scoreBrief(task, result) {
  if (!result.ok) return [`no valid reply: ${result.replies.at(-1).errors[0]}`];
  const { brief, stories } = result, { expect } = task, wrong = [];
  const original = (id) => stories.get(id)?.id;
  const everyLine = [brief.headline, ...['top_stories', 'outages', 'for_builders', 'worth_a_look'].flatMap((k) => brief[k].map((e) => `${e.name}: ${e.text}`))];

  const top = brief.top_stories.map((e) => original(e.id));
  for (const id of expect.top || []) if (!top.includes(id)) wrong.push(`top stories leave out "${id}"`);
  if (expect.headline && !lower(brief.headline).includes(expect.headline)) wrong.push(`the headline doesn't mention ${expect.headline}`);
  if (expect.outages) {
    const got = Object.fromEntries(brief.outages.map((o) => [original(o.id), o.status]).sort());
    if (JSON.stringify(got) !== JSON.stringify(expect.outages)) wrong.push(`outages are ${JSON.stringify(got)}, expected ${JSON.stringify(expect.outages)}`);
  }
  if (expect.avoidHeadline && lower(brief.headline).includes(expect.avoidHeadline)) wrong.push(`the headline repeats "${expect.avoidHeadline}"`);
  if (expect.onlyNumbersFromHeadlines) {
    const known = numbersIn(task.items.map((i) => i.title).join(' '));
    for (const n of numbersIn(everyLine.join(' '))) if (!known.has(n)) wrong.push(`the number ${n} is in no headline`);
  }
  return wrong;
}
