export * from './sdk/types.js';

import type {
    PromptAgentConfig,
    LoopAgentConfig,
    SequentialAgentConfig,
} from './sdk/types.js';

export function definePromptAgent(config: PromptAgentConfig): PromptAgentConfig {
    return config;
}

export function defineLoopAgent(config: LoopAgentConfig): LoopAgentConfig {
    return config;
}

export function defineSequentialAgent(config: SequentialAgentConfig): SequentialAgentConfig {
    return config;
}
