import { devProfiles } from './agents.ts';
import type { AgentPlugin } from '../../agent-runtime/plugin.ts';

export default { name: 'dev-agents', agents: devProfiles() } satisfies AgentPlugin;
