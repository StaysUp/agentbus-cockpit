// The tab title's count of things that happened while the cockpit tab was
// hidden: a turn that ended, a command that began to wait for a person. It
// shows as "(2) AgentBus" and clears when the tab is visible again. While the
// tab is visible nothing is counted, and the title is never touched.

let base: string | null = null;
let count = 0;
let listening = false;

const hidden = (): boolean => typeof document !== 'undefined' && document.visibilityState === 'hidden';

function show(): void {
  if (base === null) return;
  document.title = count > 0 ? `(${count}) ${base}` : base;
}

function onVisibility(): void {
  if (!hidden()) clearAttention();
}

// noteAttention counts one more thing for the person, only while the tab is
// hidden.
export function noteAttention(): void {
  if (!hidden()) return;
  if (base === null) base = document.title.replace(/^\(\d+\)\s+/, '');
  if (!listening) {
    document.addEventListener('visibilitychange', onVisibility);
    listening = true;
  }
  count++;
  show();
}

// clearAttention puts the title back and forgets the count.
export function clearAttention(): void {
  count = 0;
  show();
}

// resetAttention is for tests: it also forgets the saved title and the listener.
export function resetAttention(): void {
  clearAttention();
  base = null;
  if (listening) document.removeEventListener('visibilitychange', onVisibility);
  listening = false;
}
