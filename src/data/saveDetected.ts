import { AgentFields, SavedAgent } from '../types';

// The service enforces unique names, including concurrent creates. Re-read
// its list after a refusal or a lost reply before choosing another name.
export async function saveDetectedAgent(
  fields: AgentFields,
  known: SavedAgent[],
  create: (fields: AgentFields) => Promise<SavedAgent>,
  list: () => Promise<SavedAgent[]>,
): Promise<SavedAgent> {
  for (let number = 1; ; number++) {
    const suffix = number === 1 ? '' : ` (${number})`;
    // AgentBus limits names to 100 UTF-8 bytes. A long provider model can
    // still be saved in full in the model field.
    const name = new TextEncoder().encode(fields.name + suffix).length <= 100
      ? fields.name + suffix : fields.harness + suffix;
    const find = (rows: SavedAgent[]) => rows.find((a) => a.name.toLowerCase() === name.toLowerCase());
    let taken = find(known);
    if (!taken) {
      try {
        return await create({ ...fields, name });
      } catch (error) {
        known = await list().catch(() => []);
        taken = find(known);
        if (!taken) throw error;
      }
    }
    if (taken.harness === fields.harness && taken.access === fields.access &&
        (taken.model ?? '') === (fields.model ?? '') && (taken.key_env ?? '') === (fields.key_env ?? '')) return taken;
  }
}
