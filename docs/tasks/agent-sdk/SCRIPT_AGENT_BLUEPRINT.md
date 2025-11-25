# Script-Based Agent Architecture Blueprint

## 🎯 Vision

Enable developers to create custom AI agents using TypeScript/JavaScript files instead of Markdown configurations. Agents are defined as executable scripts with co-located tool definitions and implementations.

**Developer Experience:**
```
my-project/
├── .askman/
│   └── agents/
│       ├── newproducts/
│       │   └── index.ts          ← definePromptAgent
│       ├── newcomments/
│       │   └── index.ts          ← definePromptAgent
│       └── hotagentarxiv/
│           └── index.ts          ← defineLoopAgent
└── package.json
```

**Conventions**:
- Agent ID = folder name
- Entry file = `index.ts`
- Export = `export default define*Agent(...)`

---

## 📦 Agent Types

### Three Agent Types

| Type | API | Purpose |
|------|-----|------|
| **PromptAgent** | `definePromptAgent()` | Single query + optional sub-agents |
| **LoopAgent** | `defineLoopAgent()` | Iterate until condition is met |
| **SequentialAgent** | `defineSequentialAgent()` | Execute multiple steps in order |

---

## 📐 SDK Interface

```typescript
// @taskagent/sdk

// ============ PromptAgent ============

export interface PromptAgentConfig {
  name: string;
  description?: string;
  systemPrompt: string;
  allowedTools?: string[];
  disallowedTools?: string[];
  model?: string;
  agents?: Record<string, AgentDefinition>;  // sub-agents
}

export function definePromptAgent(config: PromptAgentConfig): PromptAgentConfig;

// ============ LoopAgent ============

export interface LoopAgentConfig {
  name: string;
  description?: string;
  maxIterations?: number;  // default 10
  
  runSinglePass: (ctx: LoopContext) => Promise<string>;
  shouldContinue: (result: string) => LoopDecision | Promise<LoopDecision>;
  
  // optional hooks
  onIterationStart?: (iteration: number) => void;
  onIterationEnd?: (iteration: number, result: string) => void;
  onComplete?: (reason: string) => void;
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

export function defineLoopAgent(config: LoopAgentConfig): LoopAgentConfig;

// ============ SequentialAgent ============

export interface SequentialAgentConfig {
  name: string;
  description?: string;
  steps: Array<{
    agent: string;                    // Agent ID
    inputFrom: 'user' | 'previous';   // input source
  }>;
}

export function defineSequentialAgent(config: SequentialAgentConfig): SequentialAgentConfig;
```

---

## 🔗 Agent Reference Rules

```typescript
ctx.runAgent('newproducts', task)  // inside LoopAgent
steps: [{ agent: 'newproducts' }]  // inside SequentialAgent
```

**Lookup order**:
1. User-defined `.askman/agents/{id}/`
2. Built-in Agent `packages/agents/{id}/`

---

## 📖 User Stories

### Story 1: Developer Creates Custom Agent
**As a** backend developer  
**I want** to create a deployment assistant agent  
**So that** I can automate Kubernetes deployment tasks specific to my project

**Scenario: Create deployment agent**

Given I have TaskAgent installed in my project  
When I create `.askman/agents/deploy/index.ts`:
```typescript
import { definePromptAgent } from '@taskagent/sdk';

export default definePromptAgent({
  name: 'K8s Deploy Assistant',
  systemPrompt: 'You help deploy services to Kubernetes',
  allowedTools: ['Bash', 'Read', 'Write'],
});
```

And I run `taskagent`  
Then I see "K8s Deploy Assistant" in the agent selection menu  
And I can ask "What pods are running?" and get live kubectl results

---

## 🏗️ Architecture Vision

### System Context (C4 Level 1)

```
┌──────────────┐
│   Developer  │
│   (writes    │
│   agents)    │
└──────┬───────┘
       │
       │ creates .askman/agents/*/index.ts
       ▼
┌─────────────────────────────────────────┐
│          User's Project                 │
│  .askman/agents/                        │
│    ├── deploy/index.ts                  │
│    └── reviewer/index.ts                │
│                                         │
│  node_modules/                          │
│    └── @taskagent/sdk  (types only)    │
└─────────────────────────────────────────┘
       │
       │ imported by
       ▼
┌─────────────────────────────────────────┐
│      TaskAgent CLI (Runtime)            │
│                                         │
│  - Discovers agents                     │
│  - Calls Claude Agent SDK               │
│  - Renders TUI                          │
└─────────────────────────────────────────┘
       │
       │ calls
       ▼
┌─────────────────────────────────────────┐
│      External Systems                   │
│  - Claude Code           │
└─────────────────────────────────────────┘
```

---

### Container Architecture (C4 Level 2)

```
┌────────────────────────────────────────────────────────────┐
│                    TaskAgent CLI                           │
│                                                            │
│  ┌─────────────────┐         ┌────────────────────┐      │
│  │  Agent Loader   │────────▶│  Agent Registry    │      │
│  │                 │         │                    │      │
│  │ - Scans dirs    │         │ - Stores agents    │      │
│  │ - Imports .ts   │         │ - Resolves by ID   │      │
│  │ - Validates     │         │ - Creates contexts │      │
│  └─────────────────┘         └────────────────────┘      │
│           │                            │                  │
│           │                            │                  │
│           ▼                            ▼                  │
│  ┌──────────────────────────────────────────────┐        │
│  │           Agent Executor                   │        │
│  └──────────────────────────────────────────────┘        │
│           │                                               │
│           ▼                                               │
│  ┌──────────────────────────────────────────────┐        │
│  │          TUI Orchestrator                    │        │
│  │                                              │        │
│  │  - Displays agent menu                       │        │
│  │  - Routes user prompts                       │        │
│  │  - Streams responses                         │        │
│  └──────────────────────────────────────────────┘        │
│                                                            │
└────────────────────────────────────────────────────────────┘
         │
         ▼
   Claude Agent SDK (built-in tool execution and permission management)
```


## 🔄 Runtime Flow (C4 Level 4)

### Startup Flow
```
1. CLI starts
   ├── AgentLoader.loadBuiltInAgents()
   │   └── Import from packages/agents/*.ts
   ├── AgentLoader.loadUserAgents(cwd)
   │   └── Scan .askman/agents/*/index.ts
   │   └── Dynamic import each file
   │   └── Validate exports
   └── AgentRegistry.register(all agents)

2. TUI renders
   └── Show all registered agents in menu
```

### Execution Flow
```
1. User selects agent "hotagentarxiv"
   └── AgentRegistry.get('hotagentarxiv')

2. User types: "Find trending papers"
   └── agent.start(userInput, context, sinks)
       └── buildPromptAgentStart() builds executor
       └── runClaudeStream() calls SDK

3. SDK handles automatically
   └── Tool calls (Bash, Read, Write, etc.)
   └── Permission prompts (canUseTool callback)
   └── Streaming response

4. Result returns to TUI
   └── sinks.onText() streams output
   └── sinks.onCompleted() finishes
```

---

## 🎨 User Experience Examples

### Example 1: PromptAgent

```typescript
// .askman/agents/newproducts/index.ts
import { definePromptAgent } from '@taskagent/sdk';

export default definePromptAgent({
  name: 'New Products Monitor',
  systemPrompt: 'You monitor Product Hunt and summarize new AI products daily...',
  allowedTools: ['Read', 'Write', 'Bash'],
});
```

### Example 2: LoopAgent

```typescript
// .askman/agents/hotagentarxiv/index.ts
import { defineLoopAgent } from '@taskagent/sdk';

export default defineLoopAgent({
  name: 'Hot Agent Papers',
  description: 'Fetch and summarize trending AI agent papers from arXiv',
  maxIterations: 5,
  
  async runSinglePass(ctx) {
    const papers = await ctx.runAgent('newproducts', ctx.task);
    const comments = await ctx.runAgent('newcomments', papers);
    return comments;
  },
  
  shouldContinue(result) {
    if (result.includes('No more papers')) {
      return { continue: false, reason: 'All papers processed' };
    }
    return { continue: true, nextTask: 'Fetch next batch', reason: 'More papers available' };
  },
});
```

### Example 3: SequentialAgent

```typescript
// .askman/agents/daily-digest/index.ts
import { defineSequentialAgent } from '@taskagent/sdk';

export default defineSequentialAgent({
  name: 'Daily AI Digest',
  steps: [
    { agent: 'newproducts', inputFrom: 'user' },
    { agent: 'newcomments', inputFrom: 'previous' },
  ],
});
```

---

## 🚀 Implementation

### Required
- [ ] Extend `AgentLoader` to scan `.askman/agents/`
- [ ] Create SDK type definitions:
  - [ ] `definePromptAgent()`
  - [ ] `defineLoopAgent()`
  - [ ] `defineSequentialAgent()`
- [ ] Implement runtime converters (UserConfig → RunnableAgent)
- [ ] Add user agents to TUI menu

### Nice to Have
- [ ] Hot reload for user agents
- [ ] `taskagent create-agent` scaffolding command

---

## 📚 Developer Documentation

### Quick Start Guide

```bash
# 1. Create agent directory
mkdir -p .askman/agents/my-agent

# 2. Write agent
cat > .askman/agents/my-agent/index.ts << 'EOF'
import { definePromptAgent } from '@taskagent/sdk';

export default definePromptAgent({
  name: 'My Agent',
  systemPrompt: 'You are a helpful assistant.',
  allowedTools: ['Read', 'Write'],
});
EOF

# 3. Run TaskAgent
taskagent
```

### API Reference
---

## 🎯 Success Metrics

- Agent creation in <5 minutes (quick start)
- <100ms agent loading time
- Clear error messages for malformed agents
- Comprehensive TypeScript types (no `any`)



## 💡 Key Design Decisions

1. **Script over Config:** Developers write code, not YAML/Markdown
2. **Single File:** Agent definition co-located
3. **Claude Agent SDK:** Tool execution and permission management handled by SDK
4. **TypeScript First:** Types drive developer experience

---

**Complexity:** Low (extends existing AgentLoader/Registry)
