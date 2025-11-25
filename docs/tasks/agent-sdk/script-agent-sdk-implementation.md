# Script Agent SDK Implementation Plan

## Overview

Implement the Script-Based Agent SDK to allow users to define custom agents via TypeScript files in `.askman/agents/`.

**Reference**: [SCRIPT_AGENT_BLUEPRINT.md](../SCRIPT_AGENT_BLUEPRINT.md)

---

## Task Breakdown

### Task 1: Create SDK Type Definitions

**Goal**: Define the public API types that users will import from `@taskagent/sdk`.

**Files to Change**:
| File | Action | Description |
|------|--------|-------------|
| `packages/agents/sdk.ts` | Create | Export `definePromptAgent`, `defineLoopAgent`, `defineSequentialAgent` |
| `packages/agents/sdk/types.ts` | Create | Interface definitions for all agent configs |
| `packages/agents/index.ts` | Modify | Re-export SDK types |

**Changes Detail**:

```typescript
// packages/agents/sdk/types.ts

export interface PromptAgentConfig {
  name: string;
  description?: string;
  systemPrompt: string;
  allowedTools?: string[];
  disallowedTools?: string[];
  model?: string;
  agents?: Record<string, AgentDefinition>;
}

export interface LoopAgentConfig {
  name: string;
  description?: string;
  maxIterations?: number;
  runSinglePass: (ctx: LoopContext) => Promise<string>;
  shouldContinue: (result: string) => LoopDecision | Promise<LoopDecision>;
  onIterationStart?: (iteration: number) => void;
  onIterationEnd?: (iteration: number, result: string) => void;
  onComplete?: (reason: string) => void;
}

export interface SequentialAgentConfig {
  name: string;
  description?: string;
  steps: Array<{
    agent: string;
    inputFrom: 'user' | 'previous';
  }>;
}

export interface LoopContext {
  task: string;
  iteration: number;
  workspacePath?: string;
  runAgent(agentId: string, input: string): Promise<string>;
  log(message: string): void;
}

export interface LoopDecision {
  continue: boolean;
  nextTask?: string;
  reason: string;
}
```

```typescript
// packages/agents/sdk.ts

export * from './sdk/types.js';

export function definePromptAgent(config: PromptAgentConfig): PromptAgentConfig {
  return config;
}

export function defineLoopAgent(config: LoopAgentConfig): LoopAgentConfig {
  return config;
}

export function defineSequentialAgent(config: SequentialAgentConfig): SequentialAgentConfig {
  return config;
}
```

**Global Impact**:
- No breaking changes
- New exports added to `packages/agents`
- Users can start writing agent definitions (though not yet loadable)

---

### Task 2: Extend AgentLoader to Scan User Agents

**Goal**: Enable `AgentLoader` to discover and import user-defined agents from `.askman/agents/*/index.ts`.

**Files to Change**:
| File | Action | Description |
|------|--------|-------------|
| `packages/agents/runtime/agentLoader.ts` | Modify | Add `loadUserAgents(cwd)` function |
| `packages/agents/runtime/userAgentLoader.ts` | Create | Dedicated loader for user agents |

**Changes Detail**:

```typescript
// packages/agents/runtime/userAgentLoader.ts

import { glob } from 'glob';
import path from 'path';

export interface UserAgentModule {
  id: string;           // derived from folder name
  type: 'prompt' | 'loop' | 'sequential';
  config: unknown;      // PromptAgentConfig | LoopAgentConfig | SequentialAgentConfig
}

export async function loadUserAgents(cwd: string): Promise<UserAgentModule[]> {
  const agentDirs = await glob('.askman/agents/*/index.ts', { cwd });
  const modules: UserAgentModule[] = [];

  for (const agentPath of agentDirs) {
    const absolutePath = path.join(cwd, agentPath);
    const id = path.basename(path.dirname(agentPath));

    try {
      const module = await import(absolutePath);
      const config = module.default;
      
      if (!config) {
        console.warn(`[UserAgentLoader] No default export in ${agentPath}`);
        continue;
      }

      const type = detectAgentType(config);
      modules.push({ id, type, config });
    } catch (error) {
      console.error(`[UserAgentLoader] Failed to load ${agentPath}:`, error);
    }
  }

  return modules;
}

function detectAgentType(config: any): 'prompt' | 'loop' | 'sequential' {
  if ('runSinglePass' in config && 'shouldContinue' in config) {
    return 'loop';
  }
  if ('steps' in config && Array.isArray(config.steps)) {
    return 'sequential';
  }
  return 'prompt';
}
```

**Global Impact**:
- `AgentLoader` gains new capability
- No changes to existing agent loading
- Requires Task 3 to convert loaded configs to `RunnableAgent`

---

### Task 3: Implement Runtime Converters

**Goal**: Convert user-defined configs (`PromptAgentConfig`, `LoopAgentConfig`, `SequentialAgentConfig`) into `RunnableAgent` instances.

**Files to Change**:
| File | Action | Description |
|------|--------|-------------|
| `packages/agents/runtime/converters/promptAgentConverter.ts` | Create | Convert PromptAgentConfig → RunnableAgent |
| `packages/agents/runtime/converters/loopAgentConverter.ts` | Create | Convert LoopAgentConfig → RunnableAgent |
| `packages/agents/runtime/converters/sequentialAgentConverter.ts` | Create | Convert SequentialAgentConfig → RunnableAgent |
| `packages/agents/runtime/converters/index.ts` | Create | Export all converters |

**Changes Detail**:

```typescript
// packages/agents/runtime/converters/promptAgentConverter.ts

import { buildPromptAgentStart } from '../runPromptAgentStart.js';
import type { RunnableAgent } from '../types.js';
import type { PromptAgentConfig } from '../../sdk/types.js';

export function convertPromptAgent(id: string, config: PromptAgentConfig): RunnableAgent {
  const start = buildPromptAgentStart({
    getPrompt: (userInput) => userInput,
    getSystemPrompt: () => config.systemPrompt,
    getAgentDefinitions: () => config.agents,
  });

  return {
    id,
    description: config.description || config.name,
    getPrompt: (input) => input,
    getTools: () => config.allowedTools ?? [],
    getModel: () => config.model,
    start,
  };
}
```

```typescript
// packages/agents/runtime/converters/loopAgentConverter.ts

import type { RunnableAgent, AgentStartContext, AgentStartSinks, ExecutionHandle } from '../types.js';
import type { LoopAgentConfig, LoopContext } from '../../sdk/types.js';

export function convertLoopAgent(
  id: string,
  config: LoopAgentConfig,
  deps: { runAgent: (agentId: string, input: string) => Promise<string> }
): RunnableAgent {
  
  const maxIterations = config.maxIterations ?? 10;

  const start = (userInput: string, context: AgentStartContext, sinks: AgentStartSinks): ExecutionHandle => {
    
    const runLoop = async () => {
      let currentTask = userInput;
      
      for (let iteration = 1; iteration <= maxIterations; iteration++) {
        config.onIterationStart?.(iteration);
        
        const ctx: LoopContext = {
          task: currentTask,
          iteration,
          workspacePath: context.workspacePath,
          runAgent: deps.runAgent,
          log: (msg) => sinks.onText?.(msg + '\n'),
        };
        
        const result = await config.runSinglePass(ctx);
        config.onIterationEnd?.(iteration, result);
        
        const decision = await config.shouldContinue(result);
        
        if (!decision.continue) {
          config.onComplete?.(decision.reason);
          sinks.onCompleted?.(result);
          return;
        }
        
        if (decision.nextTask) {
          currentTask = decision.nextTask;
        }
      }
      
      sinks.onCompleted?.('Max iterations reached');
    };

    runLoop().catch((err) => sinks.onFailed?.(err.message));

    return {
      cancel: () => {},
      sessionId: id,
      completion: Promise.resolve(true),
    };
  };

  return {
    id,
    description: config.description || config.name,
    start,
  };
}
```

```typescript
// packages/agents/runtime/converters/sequentialAgentConverter.ts

import type { RunnableAgent, AgentStartContext, AgentStartSinks, ExecutionHandle } from '../types.js';
import type { SequentialAgentConfig } from '../../sdk/types.js';

export function convertSequentialAgent(
  id: string,
  config: SequentialAgentConfig,
  deps: { runAgent: (agentId: string, input: string) => Promise<string> }
): RunnableAgent {

  const start = (userInput: string, context: AgentStartContext, sinks: AgentStartSinks): ExecutionHandle => {
    
    const runSequence = async () => {
      let currentInput = userInput;
      
      for (const step of config.steps) {
        const input = step.inputFrom === 'user' ? userInput : currentInput;
        currentInput = await deps.runAgent(step.agent, input);
      }
      
      sinks.onCompleted?.(currentInput);
    };

    runSequence().catch((err) => sinks.onFailed?.(err.message));

    return {
      cancel: () => {},
      sessionId: id,
      completion: Promise.resolve(true),
    };
  };

  return {
    id,
    description: config.description || config.name,
    start,
  };
}
```

**Global Impact**:
- New converter modules in `packages/agents/runtime/converters/`
- Depends on existing `buildPromptAgentStart`
- Loop and Sequential converters need `runAgent` dependency injection

---

### Task 4: Integrate User Agents into AgentRegistry

**Goal**: Register user-defined agents alongside built-in agents so they appear in TUI and can be invoked.

**Files to Change**:
| File | Action | Description |
|------|--------|-------------|
| `packages/agents/registry/AgentRegistry.ts` | Modify | Add method to register user agents |
| `packages/cli/bootstrap.ts` (or similar) | Modify | Call user agent loading during startup |

**Changes Detail**:

```typescript
// In AgentRegistry.ts - add method

async registerUserAgents(cwd: string): Promise<void> {
  const userModules = await loadUserAgents(cwd);
  
  for (const mod of userModules) {
    const runAgent = async (agentId: string, input: string) => {
      const agent = this.get(agentId);
      if (!agent) throw new Error(`Agent '${agentId}' not found`);
      // Execute and collect result...
      return result;
    };
    
    let runnableAgent: RunnableAgent;
    
    switch (mod.type) {
      case 'prompt':
        runnableAgent = convertPromptAgent(mod.id, mod.config as PromptAgentConfig);
        break;
      case 'loop':
        runnableAgent = convertLoopAgent(mod.id, mod.config as LoopAgentConfig, { runAgent });
        break;
      case 'sequential':
        runnableAgent = convertSequentialAgent(mod.id, mod.config as SequentialAgentConfig, { runAgent });
        break;
    }
    
    this.register(mod.id, runnableAgent);
    addLog(`[AgentRegistry] Registered user agent: ${mod.id}`);
  }
}
```

```typescript
// In bootstrap/startup code

// After loading built-in agents
await agentRegistry.registerUserAgents(process.cwd());
```

**Global Impact**:
- User agents become available in `AgentRegistry`
- TUI will automatically show user agents (if it lists from registry)
- User agents can reference built-in agents via `runAgent()`

---

### Task 5: Add User Agents to TUI Menu

**Goal**: Ensure user-defined agents appear in the agent selection menu.

**Files to Change**:
| File | Action | Description |
|------|--------|-------------|
| `packages/cli/components/AgentMenu.tsx` (or similar) | Modify | Include user agents in menu list |
| `packages/tabs/configs/` | Possibly modify | May need to handle dynamic tabs |

**Changes Detail**:

Depends on current TUI implementation. If TUI already reads from `AgentRegistry`, no changes needed.

If TUI has hardcoded tabs/agents, need to:
1. Query `AgentRegistry.getAllAgents()` 
2. Dynamically render menu items

**Global Impact**:
- User agents visible in TUI
- Users can select and interact with custom agents

---

### Task 6: Documentation and Examples

**Goal**: Provide clear documentation and example agents.

**Files to Change**:
| File | Action | Description |
|------|--------|-------------|
| `docs/guides/creating-agents.md` | Create | Step-by-step guide |
| `examples/.askman/agents/newproducts/index.ts` | Create | Example PromptAgent |
| `examples/.askman/agents/hotagentarxiv/index.ts` | Create | Example LoopAgent |
| `README.md` | Modify | Add section about custom agents |

**Global Impact**:
- Improved developer experience
- Faster onboarding for new users

---

## Dependency Graph

```
Task 1: SDK Types
    │
    ▼
Task 2: AgentLoader ────────┐
    │                       │
    ▼                       ▼
Task 3: Converters ◄────────┘
    │
    ▼
Task 4: Registry Integration
    │
    ▼
Task 5: TUI Menu
    │
    ▼
Task 6: Documentation
```

---

## Implementation Order

| Order | Task | Estimated Effort | Blocking |
|-------|------|------------------|----------|
| 1 | Task 1: SDK Types | 1 hour | None |
| 2 | Task 2: AgentLoader | 2 hours | Task 1 |
| 3 | Task 3: Converters | 3 hours | Task 1, Task 2 |
| 4 | Task 4: Registry | 2 hours | Task 2, Task 3 |
| 5 | Task 5: TUI Menu | 1 hour | Task 4 |
| 6 | Task 6: Documentation | 1 hour | Task 5 |

**Total Estimated Effort**: ~10 hours

---

## Testing Strategy

### Unit Tests
- `sdk.test.ts`: Verify type definitions compile correctly
- `userAgentLoader.test.ts`: Test agent discovery and import
- `converters.test.ts`: Test each converter produces valid RunnableAgent

### Integration Tests
- Load sample agents from `examples/.askman/agents/`
- Verify agents appear in registry
- Verify agents execute correctly

### E2E Tests
- `yarn start:test` with user agents
- Verify TUI shows user agents
- Verify agent execution works end-to-end

---

## Rollback Plan

If issues arise:
1. User agents are isolated in `.askman/agents/` - no core code affected
2. Converters are new modules - can be disabled without affecting built-in agents
3. Registry changes are additive - existing functionality preserved

---

## Success Criteria

- [ ] User can create `.askman/agents/myagent/index.ts`
- [ ] Agent appears in TUI menu after `taskagent` start
- [ ] PromptAgent executes correctly with Claude SDK
- [ ] LoopAgent iterates and calls other agents
- [ ] SequentialAgent executes steps in order
- [ ] Clear error messages for malformed agents
- [ ] <100ms additional startup time for user agent loading
