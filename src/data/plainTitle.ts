// First line of a session's default title, with common markdown marks removed for display.
export function plainSessionTitle(text: string): string {
  if (!text) return '';
  let line = '';
  for (const raw of text.split(/\r?\n/)) {
    const trimmed = raw.trim();
    if (trimmed) {
      line = trimmed;
      break;
    }
  }
  if (!line) return '';

  line = line.replace(/^#{1,6}\s+/, '');
  line = line.replace(/^\d+\.\s+/, '');
  line = line.replace(/^[-*+]\s+/, '');

  for (let i = 0; i < 8; i++) {
    const next = line
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/`([^`]*)`/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/__([^_]+)__/g, '$1')
      .replace(/\*([^*]+)\*/g, '$1')
      .replace(/_([^_]+)_/g, '$1');
    if (next === line) break;
    line = next;
  }

  return line.replace(/\s+/g, ' ').trim();
}