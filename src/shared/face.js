// Boop's face. One drawing per mood, used by the card (a copy, checked by a test), popup, settings, brief and icons.
// 64×64, drawn with currentColor; the coin behind it comes from CSS (or from scripts/make-icons.mjs for PNGs).
export const FACES = {
  sleepy: '<g class="eyes"><path d="M17 30q5 5 10 0M37 30q5 5 10 0"/></g><path d="M28.5 43h7"/>',
  curious: '<g class="eyes"><circle cx="22.5" cy="28" r="4.6" fill="currentColor" stroke="none"/><circle cx="41.5" cy="28" r="4.6" fill="currentColor" stroke="none"/></g><path d="M25.5 41q6.5 5 13 0"/>',
  excited: '<g class="eyes"><path d="M17 30q5-8 10 0M37 30q5-8 10 0"/></g><path d="M22.5 38h19q-1.5 11-9.5 11t-9.5-11z" fill="currentColor"/>',
};
export const MOOD_TEXT = {
  sleepy: 'All quiet', curious: 'News for you', excited: 'Something launched',
};
export const face = (mood = 'curious') =>
  `<svg class="face" viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${FACES[mood] || FACES.curious}</svg>`;
/** Fill every <span class="logo"> on an extension page. */
export const paintLogos = (mood, root = document) => root.querySelectorAll('.logo').forEach((el) => {
  if (el.dataset.mood === mood) return;
  el.dataset.mood = mood;
  el.innerHTML = face(mood);
});
