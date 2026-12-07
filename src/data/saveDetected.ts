import { AgentFields, SavedAgent } from '../types';

export class UnconfirmedAgentSave extends Error {}

// The service enforces unique names, including concurrent creates. Re-read
// its list after a refusal or a lost reply before choosing another name.
export async function saveDetectedAgent(
  fields: AgentFields,
  create: (fields: AgentFields) => Promise<SavedAgent>,
  list: () => Promise<SavedAgent[]>,
): Promise<SavedAgent> {
  // Only a service response during this save can establish an existing ID.
  let known: SavedAgent[] = [];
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
        try {
          known = await list();
        } catch {
          throw new UnconfirmedAgentSave(`${(error as Error).message}. The agent may have been saved. Reopen New session to check.`);
        }
        taken = find(known);
        if (!taken) throw error;
      }
    }
    if (taken.harness === fields.harness && taken.access === fields.access &&
        (taken.model ?? '') === (fields.model ?? '') && (taken.key_env ?? '') === (fields.key_env ?? '')) return taken;
  }
}
