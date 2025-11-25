/**
 * Public SDK types for defining script-based agents.
 * Designed for TS-only, ESM user scripts.
 * Convention: `.askman/agents/AGENT_NAME/index.ts`
 */

export interface PromptAgentContext {
    workspacePath?: string;
}

export type AgentSystemPrompt =
    | string
    | ((context: PromptAgentContext) => string);

export interface AgentToolContext {
    workspacePath?: string;
    /**
     * Invoke another registered agent with the given input.
     */
    runAgent: (agentId: string, input: string) => Promise<string>;
    /**
     * Append a message to the agent output stream.
     */
    log: (message: string) => void;
}

export type AgentToolExecutor = (
    args: unknown,
    context: AgentToolContext
) => unknown | Promise<unknown>;

export interface AgentToolDefinition {
    description?: string;
    parameters?: unknown; // shape is free-form for MVP
    execute: AgentToolExecutor;
}

export interface PromptAgentConfig {
    name: string;
    description?: string;
    systemPrompt: AgentSystemPrompt;
    model?: string;
    /**
     * Built-in tool IDs to allow (e.g., "Read", "Write", "Bash").
     * Free-form custom tools should be provided via `tools`.
     */
    allowedTools?: string[];
    /**
     * Custom tool implementations exposed to the model.
     */
    tools?: Record<string, AgentToolDefinition>;
    /**
     * Optional nested agent definitions; interpretation is up to the loader.
     */
    agents?: Record<string, AgentDefinition>;
}

export interface LoopContext {
    task: string;
    iteration: number;
    workspacePath?: string;
    runAgent: (agentId: string, input: string) => Promise<string>;
    log: (message: string) => void;
}

export interface LoopDecision {
    continue: boolean;
    nextTask?: string;
    reason: string;
}

export interface LoopAgentConfig {
    name: string;
    description?: string;
    maxIterations?: number;
    runSinglePass: (ctx: LoopContext) => Promise<string> | string;
    shouldContinue: (result: string, ctx: LoopContext) => LoopDecision | Promise<LoopDecision>;
    onIterationStart?: (iteration: number) => void;
    onIterationEnd?: (iteration: number, result: string) => void;
    onComplete?: (reason: string) => void;
}

export interface SequentialStep {
    agent: string;
    inputFrom: 'user' | 'previous';
}

export interface SequentialAgentConfig {
    name: string;
    description?: string;
    steps: SequentialStep[];
}

export type AgentDefinition = PromptAgentConfig | LoopAgentConfig | SequentialAgentConfig;
