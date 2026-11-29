import type { AgentProfile } from './profiles.ts';
import type { Tool } from './native/types.ts';
import type { SessionGuardFactory } from './native/guard.ts';

/** A trusted module supplies roles and skill directories; the runtime has no domain hierarchy. */
export interface AgentPlugin {
  name: string;
  agents: AgentProfile[];
  skillDirectories?: string[];
  /** Package documentation/resources that built-in file tools may read. */
  readRoots?: string[];
  /** Role-exclusive tools and validation; never implicitly exposed to a parent. */
  extensions?: Record<string, { tools: Tool[]; guard?: SessionGuardFactory; budgetScope?: import('./native/loop-policy.ts').BudgetScope; connections?: string[] }>;
}
