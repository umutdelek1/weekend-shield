// Spotlight Card effect (pattern from 21st.dev): a soft glow follows the pointer or finger over a card.
// Pure decoration: no data, no network, nothing to do with signing.
let lit = null;
const move = (e) => {
  const card = e.target instanceof Element ? e.target.closest(".card") : null;
  if (lit && lit !== card) lit.classList.remove("lit");
  lit = card;
  if (!card) return;
  const r = card.getBoundingClientRect();
  card.style.setProperty("--mx", `${e.clientX - r.left}px`);
  card.style.setProperty("--my", `${e.clientY - r.top}px`);
  card.classList.add("lit");
};
document.addEventListener("pointermove", move, { passive: true });
document.addEventListener("pointerdown", move, { passive: true });
document.addEventListener("pointerleave", () => { lit?.classList.remove("lit"); lit = null; });
