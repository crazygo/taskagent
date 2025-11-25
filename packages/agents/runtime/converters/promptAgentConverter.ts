import { buildPromptAgentStart } from '../runPromptAgentStart.js';
import type { RunnableAgent, AgentContext, AgentStartContext, AgentStartSinks, ExecutionHandle } from '../types.js';
import type { PromptAgentConfig } from '../../sdk/types.js';

function resolveSystemPrompt(config: PromptAgentConfig, context: { workspacePath?: string }): string | { type: 'preset'; preset: 'claude_code'; append?: string } {
    const promptValue = typeof config.systemPrompt === 'function'
        ? config.systemPrompt({ workspacePath: context.workspacePath })
        : config.systemPrompt;

    // Allow users to return either a raw string or the preset object
    if (typeof promptValue === 'string') {
        return promptValue;
    }

    return promptValue as any;
}

export function convertPromptAgent(id: string, config: PromptAgentConfig): RunnableAgent {
    const getPrompt = (userInput: string) => userInput;
    const getSystemPrompt = (context: { workspacePath?: string }) => resolveSystemPrompt(config, context);
    const getTools = () => config.allowedTools ?? [];
    const getModel = () => config.model;

    return {
        id,
        description: config.description || config.name,
        getPrompt: (input: string, _ctx: AgentContext | AgentStartContext) => getPrompt(input),
        getTools,
        getModel,
        getAgentDefinitions: () => config.agents,
        start: (userInput: string, context: AgentStartContext, sinks: AgentStartSinks): ExecutionHandle => {
            // Rebuild system prompt with workspace context at call time
            const systemPrompt = getSystemPrompt({ workspacePath: context.workspacePath });
            const starter = buildPromptAgentStart({
                getPrompt: (input: string, ctx: { sourceTabId: string; workspacePath?: string }) => getPrompt(input),
                getSystemPrompt: () => systemPrompt,
                getAgentDefinitions: () => config.agents,
                getModel,
            });
            return starter(userInput, context, sinks);
        },
    };
}
