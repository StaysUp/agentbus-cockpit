// The space Go counts as space (unicode.IsSpace), for a text the service
// trims or splits. It is not JavaScript's: that also takes U+FEFF, which Go
// keeps, and keeps U+0085, which Go takes.
const SPACE = '\\t\\n\\v\\f\\r \\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const EDGES = new RegExp(`^[${SPACE}]+|[${SPACE}]+$`, 'g');
const RUN = new RegExp(`[${SPACE}]+`);

// strings.TrimSpace.
export const goTrim = (s: string): string => s.replace(EDGES, '');

// strings.Fields.
export const goFields = (s: string): string[] => s.split(RUN).filter((x) => x !== '');
