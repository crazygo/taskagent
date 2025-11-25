import type { AgentStartContext, AgentStartSinks, ExecutionHandle, RunnableAgent } from './types.js';
import type { AgentRegistry } from '../registry/AgentRegistry.js';
import type { EventBus } from '@core/event-bus';

/**
 * Execute an agent synchronously and collect streamed text into a final string.
 * Resolves with the completed text, or rejects on failure.
 */
export async function executeAgentSync(
    agentId: string,
    input: string,
    registry: AgentRegistry,
    context: AgentStartContext,
    eventBus?: EventBus
): Promise<string> {
    const agent = await registry.createAgent(agentId);
    if (!agent) {
        throw new Error(`Agent '${agentId}' not found`);
    }

    let output = '';
    let failed: string | undefined;

    const sinks: AgentStartSinks = {
        onText: (chunk: string) => {
            output += chunk;
        },
        onCompleted: (full: string) => {
            output = full || output;
        },
        onFailed: (err: string) => {
            failed = err;
        },
        // Auto-allow tools for sub-agents; hook into event bus if needed later.
        canUseTool: async () => ({ allowed: true }),
        onEvent: eventBus ? (e) => eventBus.emit('agent:event', e) : undefined,
        onReasoning: eventBus ? (chunk) => eventBus.emit('agent:reasoning', chunk) : undefined,
        onSessionId: undefined,
    };

    const handle: ExecutionHandle = agent.start(input, context, sinks);

    const ok = await handle.completion;
    if (failed) {
        throw new Error(failed);
    }
    if (!ok) {
        throw new Error('Agent execution failed');
    }
    return output;
}

/**
 * Factory that returns a runAgent function suitable for converters (loop/sequential).
 */
export function createRunAgentDependency(
    registry: AgentRegistry,
    context: AgentStartContext,
    eventBus?: EventBus
): (agentId: string, input: string) => Promise<string> {
    return (agentId: string, input: string) =>
        executeAgentSync(agentId, input, registry, context, eventBus);
}
