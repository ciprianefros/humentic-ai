import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import * as z from 'zod/v4';

const eventSchema = z.object({
    version: z.literal(1),
    hookEvent: z.enum(['postToolUse', 'postToolUseFailure']),
    sessionId: z.string().min(1).max(256),
    timestamp: z.iso.datetime(),
    toolName: z.string().min(1).max(256),
    toolOutcome: z.enum(['success', 'failure'])
}).strict();

const MAX_LOG_BYTES = 5 * 1024 * 1024;

export type AgentEvent = z.infer<typeof eventSchema>;

export async function readRecentAgentEvents(projectDir: string, limit: number): Promise<AgentEvent[]> {
    const logPath = path.join(projectDir, '.humentic', 'copilot-events.jsonl');

    let fileSize: number;
    try {
        fileSize = (await stat(logPath)).size;
    } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
            return [];
        }
        throw error;
    }

    if (fileSize > MAX_LOG_BYTES) {
        throw new Error(`Copilot event log exceeds ${MAX_LOG_BYTES} bytes. Remove ${logPath} to start a fresh log.`);
    }

    const contents = await readFile(logPath, 'utf8');
    const lines = contents.split('\n').filter(Boolean).slice(-limit);

    return lines.map((line, index) => {
        let parsed: unknown;
        try {
            parsed = JSON.parse(line);
        } catch (error) {
            throw new Error(`Invalid JSON in the recent Copilot event log at selected line ${index + 1}.`, { cause: error });
        }

        const result = eventSchema.safeParse(parsed);
        if (!result.success) {
            throw new Error(`Invalid event record in the recent Copilot event log at selected line ${index + 1}.`, {
                cause: result.error
            });
        }
        return result.data;
    });
}
