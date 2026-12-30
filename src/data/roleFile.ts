// A role file is local input, not an AgentBus resource. Read the top-level
// YAML scalars only: the Markdown body, other fields and aliases are not
// agent settings. Never convert the YAML document to an object (aliases).
export const MAX_ROLE_FILE_BYTES = 1024 * 1024;
const MAX_FRONT_MATTER = 64 * 1024;
export interface RoleFields { name: string; description: string }

export async function roleFields(markdown: string): Promise<RoleFields> {
  const lines = markdown.replace(/^\uFEFF/, '').split(/\r?\n/);
  const end = lines.findIndex((line, i) => i > 0 && /^---[ \t]*$/.test(line));
  if (!/^---[ \t]*$/.test(lines[0]) || end < 0)
    throw new Error('The Markdown file needs YAML front matter between --- lines.');
  const front = lines.slice(1, end).join('\n');
  if (front.length > MAX_FRONT_MATTER) throw new Error('The front matter is too large.');
  // Most users never import a role file; don't load the parser until needed.
  const { isMap, isScalar, parseDocument } = await import('yaml').catch(() => {
    throw new Error('Could not load the file reader. Reload the page.');
  });
  const doc = parseDocument(front, { uniqueKeys: true, schema: 'core' });
  // Unresolved tags on unused metadata are harmless: we never evaluate
  // those values. Other parser warnings, syntax errors and a tagged root
  // that is not a standard map are still invalid.
  if (doc.errors.length || doc.warnings.some((w) => w.code !== 'TAG_RESOLVE_FAILED') ||
      !isMap(doc.contents) || (doc.contents.tag && doc.contents.tag !== 'tag:yaml.org,2002:map'))
    throw new Error('The file has invalid YAML front matter.');
  const map = doc.contents;
  const text = (key: string): string => {
    const pair = map.items.find((p) => isScalar(p.key) && p.key.value === key);
    const keyNode: unknown = pair?.key;
    const node: unknown = pair?.value;
    // Required keys and values may only have the standard string tag.
    const stringTag = (tag: string | undefined) => !tag || tag === 'tag:yaml.org,2002:str';
    if (!isScalar(keyNode) || !stringTag(keyNode.tag) ||
        !isScalar(node) || !stringTag(node.tag) || typeof node.value !== 'string' || !node.value.trim())
      throw new Error(`The front matter needs a text ${key}.`);
    return node.value.trim();
  };
  const name = text('name');
  const description = text('description');
  if (/[\x00-\x1f\x7f]/.test(name)) throw new Error('The name must be one line.');
  if (description.length > 16384) throw new Error('The description is too long (16,384 characters maximum).');
  return { name, description };
}

export function readRoleFile(file: File): Promise<RoleFields> {
  if (!/\.(md|markdown)$/i.test(file.name)) return Promise.reject(new Error('Choose a Markdown (.md or .markdown) file.'));
  if (file.size > MAX_ROLE_FILE_BYTES) return Promise.reject(new Error('Choose a Markdown file no larger than 1 MiB.'));
  return readText(file).then(roleFields, () => Promise.reject(new Error('Could not read the Markdown file.')));
}

// The text of a file a person picked.
export function readText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the file.'));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsText(file);
  });
}
