/** What a chat waits for, as one line for a notification; and whether "Allow" there would be an informed answer. */
import { PermissionRequest, QuestionRequest } from '@atelier/protocol';

const LINE_MAX = 300;
/** These need more than yes or no: a plan to read, a folder or apps to choose. */
const NEEDS_THE_APP = /^(?:ExitPlanMode|ChangeDirectory|OpenApp|Computer|FullControl)/;

interface Pending {
  kind: string;
  payload: unknown;
}

/** The whole of what would happen, or null when the call has no such one line. */
function whole(request: PermissionRequest): string | null {
  const input = (request.input ?? {}) as Record<string, unknown>;
  const text = (key: string) => (typeof input[key] === 'string' && input[key] ? (input[key] as string) : null);
  const command = text('command');
  if (command) return `Run: ${command}`;
  const url = text('url');
  return url ? `Open ${url}` : null;
}

export function pendingLine(pending: Pending): string {
  if (pending.kind === 'permission') {
    const request = PermissionRequest.safeParse(pending.payload);
    if (!request.success) return 'It needs your permission.';
    const path = (request.data.input as Record<string, unknown> | null)?.file_path;
    const line = whole(request.data) ?? (typeof path === 'string' ? `${request.data.toolName}: ${path}` : request.data.toolName === 'ExitPlanMode' ? 'Its plan is ready for you.' : `It wants to use ${request.data.toolName}.`);
    return line.length > LINE_MAX ? `${line.slice(0, LINE_MAX - 1)}…` : line;
  }
  const question = pending.kind === 'question' ? QuestionRequest.safeParse(pending.payload) : null;
  return question?.success ? (question.data.questions[0]?.question ?? 'It has a question for you.') : 'It has a question for you.';
}

/** Only what the notification shows in full, and nothing dangerous: everything else is answered in the app. */
export function answerableAway(pending: Pending): boolean {
  if (pending.kind !== 'permission') return false;
  const request = PermissionRequest.safeParse(pending.payload);
  if (!request.success || request.data.warning || NEEDS_THE_APP.test(request.data.toolName)) return false;
  const line = whole(request.data);
  return !!line && line.length <= LINE_MAX && !/[\n\r]/.test(line);
}
