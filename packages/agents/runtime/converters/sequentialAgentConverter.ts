import type { RunnableAgent, AgentStartContext, AgentStartSinks, ExecutionHandle } from '../types.js';
import type { SequentialAgentConfig } from '../../sdk/types.js';

export function convertSequentialAgent(
    id: string,
    config: SequentialAgentConfig,
    deps: { runAgent: (agentId: string, input: string) => Promise<string> }
): RunnableAgent {
    const description = config.description || config.name;

    const start = (userInput: string, _context: AgentStartContext, sinks: AgentStartSinks): ExecutionHandle => {
        const controller = new AbortController();

        const runSequence = async () => {
            let currentInput = userInput;

            for (const step of config.steps) {
                if (controller.signal.aborted) {
                    throw new Error('Cancelled');
                }

                const input = step.inputFrom === 'user' ? userInput : currentInput;
                currentInput = await deps.runAgent(step.agent, input);
            }

            sinks.onCompleted?.(currentInput);
            return true;
        };

        const completion = runSequence().catch((err) => {
            const message = err instanceof Error ? err.message : String(err);
            sinks.onFailed?.(message);
            return false;
        });

        return {
            cancel: () => controller.abort(),
            sessionId: id,
            completion,
        };
    };

    return {
        id,
        description,
        start,
    };
}
