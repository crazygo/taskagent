import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { glob } from 'glob';

export type UserAgentType = 'prompt' | 'loop' | 'sequential';

export interface UserAgentModule {
    id: string;
    type: UserAgentType;
    config: unknown;
    filePath: string;
}

let tsxRegistered = false;

async function ensureTsxRegistered(): Promise<void> {
    if (tsxRegistered) return;
    try {
        // Registers the TSX ESM loader so we can import .ts files at runtime.
        await import('tsx/esm');
        tsxRegistered = true;
    } catch (error) {
        console.error('[UserAgentLoader] Failed to register tsx ESM loader:', error);
    }
}

export async function loadUserAgents(options: { cwd: string }): Promise<UserAgentModule[]> {
    const { cwd } = options;
    const matches = await glob('.askman/agents/*/index.ts', { cwd });
    const modules: UserAgentModule[] = [];

    if (matches.length === 0) {
        return modules;
    }

    await ensureTsxRegistered();

    for (const relPath of matches) {
        const filePath = path.resolve(cwd, relPath);
        const id = path.basename(path.dirname(filePath));

        try {
            const mod = await import(pathToFileURL(filePath).href);
            const config = mod?.default;
            const type = detectAgentType(config);
            validateAgentConfig(config, type, { id, filePath });

            modules.push({
                id,
                type,
                config,
                filePath,
            });
        } catch (error) {
            console.error(`[UserAgentLoader] Failed to load ${relPath}:`, error);
        }
    }

    return modules;
}

export function detectAgentType(config: any): UserAgentType {
    if (config && typeof config === 'object') {
        if ('runSinglePass' in config && 'shouldContinue' in config) {
            return 'loop';
        }
        if (Array.isArray(config.steps)) {
            return 'sequential';
        }
    }
    return 'prompt';
}

export function validateAgentConfig(config: any, type: UserAgentType, meta: { id: string; filePath: string }): void {
    const missing = (field: string) => {
        throw new Error(`Agent '${meta.id}' (${meta.filePath}) missing required field: ${field}`);
    };

    if (!config || typeof config !== 'object') {
        throw new Error(`Agent '${meta.id}' (${meta.filePath}) default export must be an object.`);
    }

    if (!config.name || typeof config.name !== 'string') {
        missing('name');
    }

    if (type === 'prompt') {
        if (!('systemPrompt' in config)) missing('systemPrompt');
    } else if (type === 'loop') {
        if (typeof config.runSinglePass !== 'function') missing('runSinglePass');
        if (typeof config.shouldContinue !== 'function') missing('shouldContinue');
    } else if (type === 'sequential') {
        if (!Array.isArray(config.steps) || config.steps.length === 0) {
            missing('steps');
        }
    }
}
