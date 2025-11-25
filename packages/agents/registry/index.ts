/**
 * Agent Registry - Export
 */

import { AgentRegistry as AgentRegistryClass, globalAgentRegistry as _globalAgentRegistry, registerUserAgents as _registerUserAgents } from './AgentRegistry.js';

export { AgentRegistryClass as AgentRegistry, _globalAgentRegistry as globalAgentRegistry };
export type { Agent, AgentFactory, AgentRegistryEntry } from './AgentRegistry.js';
export { registerAllAgents } from './registerAgents.js';
export const registerUserAgents = _registerUserAgents;

// Helper to get global registry
export function getGlobalAgentRegistry() {
    return _globalAgentRegistry;
}
