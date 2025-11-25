import { definePromptAgent } from '@askman-dev/task-sdk';

export default definePromptAgent({
    name: 'My Prompt Agent',
    description: 'Example prompt agent that responds concisely.',
    systemPrompt: 'You are a concise helper. Answer briefly.',
});
