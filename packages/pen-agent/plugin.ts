import { fileURLToPath } from 'node:url';
import { securityProfiles } from './agents.ts';
import type { AgentPlugin } from '../../agent-runtime/plugin.ts';

export default {
  name: 'pen-agent',
  agents: securityProfiles('Read the execution contract referenced by the skill first. Treat original host commands, native broker, SQLite ledger and seal/publication gates as reference only; do not claim them. Shell exists only when the host explicitly enables it. File writes are restricted to configured output roots; requested permission is not a grant.'),
  skillDirectories: [fileURLToPath(new URL('./skills', import.meta.url))],
  readRoots: [fileURLToPath(new URL('.', import.meta.url))],
} satisfies AgentPlugin;
