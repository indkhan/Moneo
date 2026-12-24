const KEEP_FOR_MS = 10_000;

const script = `(() => {
  const waiting = new Set();
  const live = button => Object.keys(button).some(key => key.startsWith("__reactProps"));
  addEventListener("click", event => {
    const button = event.target instanceof Element && event.target.closest("button[type=button]");
    if (!button || waiting.has(button) || live(button)) return;
    let heard = false;
    const hear = () => { heard = live(button); };
    const until = Date.now() + ${KEEP_FOR_MS};
    const settle = () => {
      if (!heard && live(button)) button.click();
      if (!heard && button.isConnected && Date.now() < until) return requestAnimationFrame(settle);
      button.removeEventListener("click", hear);
      waiting.delete(button);
    };
    waiting.add(button);
    button.addEventListener("click", hear);
    requestAnimationFrame(settle);
  }, true);
})()`;

export function EarlyClicks() {
  return <script dangerouslySetInnerHTML={{ __html: script }} />;
}
