import { defineLoopAgent } from '@askman-dev/task-sdk';

export default defineLoopAgent({
    name: 'My Loop Agent',
    description: 'Runs up to 3 iterations and echoes progress.',
    maxIterations: 3,
    runSinglePass: async ({ task, iteration, log }) => {
        log(`Loop iteration ${iteration}: ${task}`);
        return `iteration ${iteration}: ${task}`;
    },
    shouldContinue: (_result, ctx) => {
        const continueRun = ctx.iteration < 3;
        return continueRun
            ? { continue: true, nextTask: `${ctx.task} (iter ${ctx.iteration + 1})`, reason: 'continue' }
            : { continue: false, reason: 'done' };
    },
});
