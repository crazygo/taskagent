/**
 * Agent Registry
 * 
 * Central registry for all available agents in the application.
 * Provides unified interface for agent discovery and instantiation.
 */

import type { EventBus } from '@core/event-bus';
import type { AgentStartContext, AgentStartSinks, ExecutionHandle, RunnableAgent } from '../runtime/types.js';
import { MessageAdapter } from '@execution/MessageAdapter.js';
import { loadUserAgents } from '../runtime/userAgentLoader.js';
import { convertPromptAgent, convertLoopAgent, convertSequentialAgent } from '../runtime/converters/index.js';
import type { PromptAgentConfig, LoopAgentConfig, SequentialAgentConfig } from '../sdk/types.js';
import { createRunAgentDependency } from '../runtime/agentExecutor.js';

/**
 * Agent Factory - creates agent instances
 */
export type AgentFactory = () => Promise<Agent>;

/**
 * Agent interface - all agents must implement this
 */
export type Agent = RunnableAgent;

/**
 * Agent Registration Entry
 */
export interface AgentRegistryEntry {
    id: string;
    factory: AgentFactory;
    description: string;
    tags?: string[];  // e.g., ['planning', 'code-gen', 'review']
}

/**
 * Agent Registry - manages all available agents
 */
export class AgentRegistry {
    private agents = new Map<string, AgentRegistryEntry>();

    /**
     * Register an agent
     */
    register(entry: AgentRegistryEntry): void {
        if (this.agents.has(entry.id)) {
            console.warn(`[AgentRegistry] Agent ${entry.id} already registered, overwriting`);
        }
        this.agents.set(entry.id, entry);
    }

    /**
     * Get agent factory by ID
     */
    getFactory(agentId: string): AgentFactory | undefined {
        return this.agents.get(agentId)?.factory;
    }

    /**
     * Get all registered agent IDs
     */
    getAllIds(): string[] {
        return Array.from(this.agents.keys());
    }

    /**
     * Get all registered agents
     */
    getAllEntries(): AgentRegistryEntry[] {
        return Array.from(this.agents.values());
    }

    /**
     * Check if agent is registered
     */
    has(agentId: string): boolean {
        return this.agents.has(agentId);
    }

    /**
     * Create agent instance
     */
    async createAgent(agentId: string): Promise<Agent | null> {
        const factory = this.getFactory(agentId);
        if (!factory) {
            console.error(`[AgentRegistry] Agent ${agentId} not found`);
            return null;
        }

        try {
            return await factory();
        } catch (error) {
            console.error(`[AgentRegistry] Failed to create agent ${agentId}:`, error);
            return null;
        }
    }

    /**
     * Start an agent with EventBus integration
     * 
     * This is the main entry point for running agents.
     * It automatically wraps the agent's sinks with EventBus adapter.
     */
    async startAgent(
        agentId: string,
        userInput: string,
        context: AgentStartContext,
        eventBus: EventBus,
        canUseTool: AgentStartSinks['canUseTool']
    ): Promise<ExecutionHandle | null> {
        const agent = await this.createAgent(agentId);
        if (!agent) {
            return null;
        }

        // Create EventBus adapter for agent callbacks
        const adapter = new MessageAdapter(
            context.sourceTabId,
            agent.id,
            eventBus,
            { parentAgentId: context.parentAgentId }
        );
        const sinks = adapter.createSinks(canUseTool);

        try {
            return await agent.start(userInput, context, sinks);
        } catch (error) {
            console.error(`[AgentRegistry] Failed to start agent ${agentId}:`, error);
            
            // Emit failure event
            eventBus.emit({
                type: 'agent:failed',
                agentId: agent.id,
                tabId: context.sourceTabId,
                timestamp: Date.now(),
                payload: error instanceof Error ? error.message : String(error),
                version: '1.0',
            });
            
            return null;
        }
    }
}

/**
 * Global agent registry instance
 */
export const globalAgentRegistry = new AgentRegistry();

/**
 * Register user-defined agents discovered under .askman/agents.
 * Does not throw on failure; logs and continues.
 */
export async function registerUserAgents(cwd: string, eventBus?: EventBus): Promise<void> {
    const modules = await loadUserAgents({ cwd });
    if (!modules.length) return;

    for (const mod of modules) {
        try {
            if (mod.type === 'prompt') {
                const agent = convertPromptAgent(mod.id, mod.config as PromptAgentConfig);
                globalAgentRegistry.register({
                    id: mod.id,
                    factory: async () => agent,
                    description: agent.description,
                    tags: ['user-defined'],
                });
                continue;
            }

            if (mod.type === 'loop') {
                globalAgentRegistry.register({
                    id: mod.id,
                    description: (mod.config as LoopAgentConfig).description || (mod.config as LoopAgentConfig).name || mod.id,
                    tags: ['user-defined'],
                    factory: async () => ({
                        id: mod.id,
                        description: (mod.config as LoopAgentConfig).description || (mod.config as LoopAgentConfig).name || mod.id,
                        start: (userInput: string, context: AgentStartContext, sinks: AgentStartSinks): ExecutionHandle => {
                            const runAgent = createRunAgentDependency(globalAgentRegistry, context, eventBus);
                            const loopAgent = convertLoopAgent(mod.id, mod.config as LoopAgentConfig, { runAgent });
                            return loopAgent.start(userInput, context, sinks);
                        },
                    }),
                });
                continue;
            }

            if (mod.type === 'sequential') {
                globalAgentRegistry.register({
                    id: mod.id,
                    description: (mod.config as SequentialAgentConfig).description || (mod.config as SequentialAgentConfig).name || mod.id,
                    tags: ['user-defined'],
                    factory: async () => ({
                        id: mod.id,
                        description: (mod.config as SequentialAgentConfig).description || (mod.config as SequentialAgentConfig).name || mod.id,
                        start: (userInput: string, context: AgentStartContext, sinks: AgentStartSinks): ExecutionHandle => {
                            const runAgent = createRunAgentDependency(globalAgentRegistry, context, eventBus);
                            const seqAgent = convertSequentialAgent(mod.id, mod.config as SequentialAgentConfig, { runAgent });
                            return seqAgent.start(userInput, context, sinks);
                        },
                    }),
                });
                continue;
            }
        } catch (error) {
            console.error(`[AgentRegistry] Failed to register user agent ${mod.id}:`, error);
        }
    }
}
