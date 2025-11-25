import type { RunnableAgent, AgentStartContext, AgentStartSinks, ExecutionHandle } from '../types.js';
import type { LoopAgentConfig, LoopContext } from '../../sdk/types.js';

export function convertLoopAgent(
    id: string,
    config: LoopAgentConfig,
    deps: { runAgent: (agentId: string, input: string) => Promise<string> }
): RunnableAgent {
    const description = config.description || config.name;
    const maxIterations = config.maxIterations ?? 10;

    const start = (userInput: string, context: AgentStartContext, sinks: AgentStartSinks): ExecutionHandle => {
        const controller = new AbortController();

        const runLoop = async () => {
            let currentTask = userInput;

            for (let iteration = 1; iteration <= maxIterations; iteration++) {
                if (controller.signal.aborted) {
                    throw new Error('Cancelled');
                }

                config.onIterationStart?.(iteration);

                const loopCtx: LoopContext = {
                    task: currentTask,
                    iteration,
                    workspacePath: context.workspacePath,
                    runAgent: deps.runAgent,
                    log: (msg: string) => sinks.onText?.(msg + '\n'),
                };

                const result = await config.runSinglePass(loopCtx);
                config.onIterationEnd?.(iteration, result);

                const decision = await config.shouldContinue(result, loopCtx);

                if (!decision.continue) {
                    config.onComplete?.(decision.reason);
                    sinks.onCompleted?.(result);
                    return true;
                }

                if (decision.nextTask) {
                    currentTask = decision.nextTask;
                }
            }

            sinks.onCompleted?.('Max iterations reached');
            return true;
        };

        const completion = runLoop().catch((err) => {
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
