import { describe, expect, it } from 'vitest';
import { activitySummary, autoBlockReason } from './tools.ts';

describe('sentences for connectors and the rarer tools', () => {
  const call = (name: string, input: Record<string, unknown> = {}) => ({ name, input });

  it('name a connector by itself and count its calls, and never show a raw tool name', () => {
    expect(activitySummary([call('ToolSearch'), call('TodoWrite'), call('mcp__github__get_me'), call('mcp__github__search_repositories')], null)).toBe(
      'Looked up tools, updated the task list, used GitHub 2 times',
    );
    expect(activitySummary([call('mcp__my_docs__search')], null)).toBe('Used My docs');
    expect(activitySummary([call('Skill', { skill: 'pdf' })], null)).toBe('Used the pdf skill');
    expect(activitySummary([call('GenerateVideo'), call('GenerateAudio'), call('ExitPlanMode')], null)).toBe('Made a video, made a sound, presented a plan');
    expect(activitySummary([call('Browser', { action: 'read' }), call('WebFetch'), call('WebSearch')], null)).toBe('Read 2 pages, searched the web');
  });
});

describe('a call Auto mode held back', () => {
  it('says why, without the kind the agent gets and what it is told to do', () => {
    expect(autoBlockReason("Auto mode blocked this action: [Force push]: rewrites main on the remote. Don't reach the same result another way. Take a safer approach.")).toBe('rewrites main on the remote.');
    expect(autoBlockReason('Auto mode suggests a less intrusive way: read the page with curl. Reach the same result that way. This call didn’t run.')).toBe('read the page with curl.');
    expect(autoBlockReason('Error: Exit code 1.')).toBeNull();
  });
});
