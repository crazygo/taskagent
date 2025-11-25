import { defineSequentialAgent } from '@askman-dev/task-sdk';

export default defineSequentialAgent({
    name: 'My Sequential Agent',
    description: 'Runs two agents in sequence: default then default.',
    steps: [
        { agent: 'default', inputFrom: 'user' },
        { agent: 'default', inputFrom: 'previous' },
    ],
});
