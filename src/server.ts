import { appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { acceptedContent, inputRequired, inputResponse, McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { readRecentAgentEvents } from './agent-events.js';

const decisionInput = z.object({
    question: z.string().trim().min(1).max(1_000)
        .describe('A meaningful product or implementation choice, phrased in plain language.'),
    context: z.string().trim().max(2_000).optional()
        .describe('Brief plain-language context that helps the user make an informed choice.'),
    options: z.array(z.string().trim().min(1).max(300)).min(2).max(3)
        .refine(options => new Set(options).size === options.length, 'Options must be unique.')
        .describe('Two or three distinct options, including their key tradeoffs in plain language.')
});

const predictionInput = z.object({
    question: z.string().trim().min(1).max(1_000)
        .describe('A plain-language question about a likely consequence, risk, or behavior.'),
    options: z.array(z.string().trim().min(1).max(300)).min(2).max(4)
        .refine(options => new Set(options).size === options.length, 'Options must be unique.')
        .describe('Two to four plausible answers for the user to predict.'),
    expectedAnswer: z.string().trim().min(1).max(300)
        .describe('The answer the agent expects, which must be one of the options.'),
    explanation: z.string().trim().min(1).max(2_000)
        .describe('Why the expected answer is correct, grounded in the task context or actual artifact.'),
    basis: z.string().trim().min(1).max(1_000)
        .describe('The concrete source or reasoning basis for the explanation; label assumptions honestly.')
}).refine(input => input.options.includes(input.expectedAnswer), {
    message: 'The expected answer must be one of the options.',
    path: ['expectedAnswer']
});

const guidedSessionModes = ['Teach me', 'Collaborate', 'Keep interruptions low'] as const;
const guidedSessionAnswer = z.object({
    goal: z.string().trim().min(1).max(1_000),
    mode: z.enum(guidedSessionModes)
});

type DecisionRecord = {
    id: string;
    timestamp: string;
    question: string;
    options: string[];
    choice: string;
    rationale: string;
};

type PredictionRecord = {
    id: string;
    timestamp: string;
    question: string;
    options: string[];
    prediction: string;
    expectedAnswer: string;
    isCorrect: boolean;
    rationale: string;
    explanation: string;
    basis: string;
};

async function saveRecord(projectDir: string, filename: string, record: object): Promise<string> {
    const dataDir = path.join(projectDir, '.humentic');
    await mkdir(dataDir, { recursive: true, mode: 0o700 });
    const filePath = path.join(dataDir, filename);
    await appendFile(filePath, `${JSON.stringify(record)}\n`, { encoding: 'utf8', mode: 0o600 });
    return filePath;
}

export function createServer(projectDir = process.env.CLAUDE_PROJECT_DIR ?? process.cwd()): McpServer {
    const server = new McpServer({ name: 'humentic-ai', version: '0.2.0' });

    server.registerPrompt(
        'guided_session',
        {
            title: 'Start a guided Humentic session',
            description: 'User-invoked workflow for a coding task that includes meaningful choices and a learning debrief.'
        },
        () => ({
            messages: [{
                role: 'user',
                content: {
                    type: 'text',
                    text:
                        'Start a Humentic guided coding session. Before making changes, call ' +
                        '`start_guided_session` to ask me for my goal and involvement mode. If I decline or cancel, ' +
                        'do not continue as if a guided session started. After the tool returns, follow its session ' +
                        'instructions. Use `ask_user_for_decision` for meaningful product or technical choices, not ' +
                        'routine details. At the end, explain what changed and why, teach one relevant concept, and ' +
                        'list only checks you actually ran and their results. Label results as agent-reported unless ' +
                        'independently verified. Do not save the goal, mode, or debrief.'
                }
            }]
        })
    );

    server.registerTool(
        'start_guided_session',
        {
            description:
                'Begin a user-requested guided coding session. Ask the user for their goal and a session-only ' +
                'involvement mode, then return instructions for the agent. Humentic does not persist the goal, mode, or debrief.',
            inputSchema: z.object({})
        },
        async (_input, ctx) => {
            const response = inputResponse(ctx.mcpReq.inputResponses, 'guidedSession');
            if (response.kind === 'elicit' && response.action !== 'accept') {
                return {
                    isError: true,
                    content: [{
                        type: 'text',
                        text: `The guided session was not started (action: ${response.action}). No session details were saved; do not proceed as if it started.`
                    }]
                };
            }
            if (response.kind !== 'missing' && response.kind !== 'elicit') {
                return {
                    isError: true,
                    content: [{ type: 'text', text: 'The client returned an unexpected response; no session details were saved.' }]
                };
            }

            const answer = acceptedContent(ctx.mcpReq.inputResponses, 'guidedSession', guidedSessionAnswer);
            if (answer !== undefined) {
                const modeInstructions: Record<(typeof guidedSessionModes)[number], string> = {
                    'Teach me': 'Explain one relevant concept tied to this task; do not add unrelated trivia.',
                    'Collaborate': 'Discuss tradeoffs and ask before committing to meaningful product or technical choices.',
                    'Keep interruptions low': 'Proceed with reversible routine details; interrupt only for meaningful choices or blockers.'
                };
                return {
                    content: [{
                        type: 'text',
                        text:
                            `Guided session started.\nGoal: ${answer.goal}\nMode: ${answer.mode}\n\n` +
                            `Session guidance: ${modeInstructions[answer.mode]}\n` +
                            'Briefly restate the goal and a concise plan before implementation. Use `ask_user_for_decision` ' +
                            'for meaningful choices. At the end, explain what changed and why, teach one relevant concept, ' +
                            'and list the checks you actually ran with their results. Humentic cannot independently ' +
                            'verify agent-reported checks. The goal, mode, and debrief are not saved by Humentic; they ' +
                            'remain in the host conversation.'
                    }]
                };
            }

            if (response.kind === 'elicit') {
                return {
                    isError: true,
                    content: [{ type: 'text', text: 'The submitted guided-session details were invalid; no session was started or saved.' }]
                };
            }

            return inputRequired({
                inputRequests: {
                    guidedSession: inputRequired.elicit({
                        message: 'What are you working on, and how would you like the agent to involve and teach you?',
                        requestedSchema: {
                            type: 'object',
                            properties: {
                                goal: {
                                    type: 'string',
                                    title: 'What are you trying to build or understand?',
                                    description: 'Describe the task in your own words. Humentic does not save this goal.',
                                    minLength: 1,
                                    maxLength: 1_000
                                },
                                mode: {
                                    type: 'string',
                                    title: 'How involved should the agent be?',
                                    description:
                                        'Teach me: explain one relevant concept. Collaborate: discuss meaningful tradeoffs. ' +
                                        'Keep interruptions low: ask only about meaningful choices or blockers.',
                                    enum: [...guidedSessionModes]
                                }
                            },
                            required: ['goal', 'mode']
                        }
                    })
                }
            });
        }
    );

    server.registerTool(
        'ask_user_for_decision',
        {
            description:
                'Pause and ask the user to choose between 2-3 meaningful alternatives before proceeding. ' +
                'Explain the real tradeoffs in plain language, do not choose on the user\'s behalf, and ' +
                'continue using their selected option. The user\'s accepted choice is saved locally.',
            inputSchema: decisionInput
        },
        async ({ question, context, options }, ctx) => {
            const message = context ? `${question}\n\nContext: ${context}` : question;
            const response = inputResponse(ctx.mcpReq.inputResponses, 'decision');
            if (response.kind === 'elicit' && response.action !== 'accept') {
                return {
                    isError: true,
                    content: [{
                        type: 'text',
                        text: `The decision prompt was not accepted (action: ${response.action}). No choice was recorded; do not assume an option.`
                    }]
                };
            }
            if (response.kind !== 'missing' && response.kind !== 'elicit') {
                return {
                    isError: true,
                    content: [{ type: 'text', text: 'The client returned an unexpected response; no choice was recorded.' }]
                };
            }

            const answerSchema = z.object({
                choice: z.string().refine(choice => options.includes(choice)),
                rationale: z.string().max(1_000).optional()
            });
            const answer = acceptedContent(ctx.mcpReq.inputResponses, 'decision', answerSchema);
            if (answer !== undefined) {
                const record: DecisionRecord = {
                    id: randomUUID(),
                    timestamp: new Date().toISOString(),
                    question,
                    options,
                    choice: answer.choice,
                    rationale: answer.rationale ?? ''
                };
                const filePath = await saveRecord(projectDir, 'decisions.jsonl', record);

                return {
                    content: [{
                        type: 'text',
                        text: `Recorded your choice: ${answer.choice}\nDecision ID: ${record.id}\nSaved locally to ${filePath}. Continue using the selected option.`
                    }]
                };
            }

            if (response.kind === 'elicit') {
                return {
                    isError: true,
                    content: [{ type: 'text', text: 'The submitted choice was invalid; nothing was recorded.' }]
                };
            }

            return inputRequired({
                inputRequests: {
                    decision: inputRequired.elicit({
                        message,
                        requestedSchema: {
                            type: 'object',
                            properties: {
                                choice: {
                                    type: 'string',
                                    title: 'Choose an option',
                                    enum: options
                                },
                                rationale: {
                                    type: 'string',
                                    title: 'Why? (optional)',
                                    maxLength: 1_000
                                }
                            },
                            required: ['choice']
                        }
                    })
                }
            });
        }
    );

    server.registerTool(
        'ask_user_to_predict',
        {
            description:
                'Before explaining a likely consequence or revealing the answer, ask the user to predict it. ' +
                'After the user answers, reveal the expected answer, explanation, and basis; then invite the ' +
                'user to make a product decision with ask_user_for_decision if appropriate. Keep explanations ' +
                'grounded in the task or artifact, label assumptions, and remember Humentic cannot independently verify them.',
            inputSchema: predictionInput
        },
        async ({ question, options, expectedAnswer, explanation, basis }, ctx) => {
            const response = inputResponse(ctx.mcpReq.inputResponses, 'prediction');
            if (response.kind === 'elicit' && response.action !== 'accept') {
                return {
                    isError: true,
                    content: [{
                        type: 'text',
                        text: `The prediction prompt was not accepted (action: ${response.action}). No prediction was recorded.`
                    }]
                };
            }
            if (response.kind !== 'missing' && response.kind !== 'elicit') {
                return {
                    isError: true,
                    content: [{ type: 'text', text: 'The client returned an unexpected response; no prediction was recorded.' }]
                };
            }

            const answerSchema = z.object({
                prediction: z.string().refine(prediction => options.includes(prediction)),
                rationale: z.string().max(1_000).optional()
            });
            const answer = acceptedContent(ctx.mcpReq.inputResponses, 'prediction', answerSchema);
            if (answer !== undefined) {
                const record: PredictionRecord = {
                    id: randomUUID(),
                    timestamp: new Date().toISOString(),
                    question,
                    options,
                    prediction: answer.prediction,
                    expectedAnswer,
                    isCorrect: answer.prediction === expectedAnswer,
                    rationale: answer.rationale ?? '',
                    explanation,
                    basis
                };
                const filePath = await saveRecord(projectDir, 'predictions.jsonl', record);
                const feedback = record.isCorrect
                    ? 'Your prediction matched the expected answer.'
                    : `The expected answer was: ${expectedAnswer}`;

                return {
                    content: [{
                        type: 'text',
                        text: `${feedback}\n\nExplanation: ${explanation}\n\nBasis supplied by the agent: ${basis}\n\nVerification note: Humentic has not independently verified the expected answer or its basis.\nPrediction ID: ${record.id}\nSaved locally to ${filePath}.`
                    }]
                };
            }

            if (response.kind === 'elicit') {
                return {
                    isError: true,
                    content: [{ type: 'text', text: 'The submitted prediction was invalid; nothing was recorded.' }]
                };
            }

            return inputRequired({
                inputRequests: {
                    prediction: inputRequired.elicit({
                        message: question,
                        requestedSchema: {
                            type: 'object',
                            properties: {
                                prediction: {
                                    type: 'string',
                                    title: 'Your prediction',
                                    enum: options
                                },
                                rationale: {
                                    type: 'string',
                                    title: 'What led you to that prediction? (optional)',
                                    maxLength: 1_000
                                }
                            },
                            required: ['prediction']
                        }
                    })
                }
            });
        }
    );

    server.registerTool(
        'get_recent_agent_activity',
        {
            description:
                'Read recent metadata-only Copilot tool events recorded by the local Humentic hooks. ' +
                'The log contains session IDs, timestamps, tool names, and whether each tool call succeeded or failed; ' +
                'it does not contain prompts, tool arguments, file contents, commands, or tool results. ' +
                'Tool success is not proof that tests passed or that a code change is correct.',
            inputSchema: z.object({
                limit: z.number().int().min(1).max(100).default(20)
                    .describe('Maximum number of most recent hook events to return.')
            })
        },
        async ({ limit }) => {
            const events = await readRecentAgentEvents(projectDir, limit);
            const text = events.length === 0
                ? 'No Copilot tool activity has been recorded yet. Start a trusted interactive Copilot session and use a tool in the workspace.'
                : `Recent Copilot tool activity (metadata only):\n${JSON.stringify(events, null, 2)}\n\nA successful tool call does not prove a test passed or a change is correct.`;

            return { content: [{ type: 'text', text }] };
        }
    );

    return server;
}
