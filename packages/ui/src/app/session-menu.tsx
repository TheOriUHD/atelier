/**
 * The menu of a Code or Cowork session in the sidebar (design/components.md › Sidebar): open it elsewhere, pin, mark
 * unread, rename, fork, file it under a group, archive, delete. Its keys work while it is open: the letter beside an
 * item, and the numbers in the submenus. In someone else's co-op session the filing is the guest's own (only they see
 * it), there is no fork, and the last item leaves the session (or, once co-op ended, removes it).
 */
import { Archive, ArchiveRestore, Check, CopyPlus, EyeOff, FolderTree, LogOut, Pencil, Pin, PinOff, Trash2 } from 'lucide-react';
import { useNavigate } from '@tanstack/react-router';
import type { KeyboardEvent } from 'react';
import { create } from 'zustand';
import type { SessionGroup, SessionSummary, WorkspaceSummary } from '@atelier/protocol';
import { Icon, MenuContent, MenuGroup, MenuItem, MenuLabel, MenuSeparator, MenuSubmenu, toast, type MenuContentProps } from '../components/ui/index.ts';
import { desktop, FILE_MANAGER } from '../lib/platform.ts';
import { describeError, rpc } from '../lib/rpc.ts';
import { environmentOf } from '../features/code/workspaces.ts';
import { SESSION_ROUTE } from './navigation.ts';
import { RemindMenu } from './remind.tsx';
import { SOLO_PARAM } from './solo.ts';
import { useCodeSplit } from './split-nav.ts';

interface Props {
  session: SessionSummary;
  /** The folder the session runs in, when known. */
  workspace: WorkspaceSummary | undefined;
  groups: readonly SessionGroup[];
  onRename(): void;
  onDelete(): void;
  onNewGroup(): void;
  /** "Remind me › Pick a time…". */
  onPickTime?(): void;
  /** Someone else's co-op session: Leave instead of Delete (Remove from sidebar once it ended), and no Fork. */
  onLeave?(): void;
  close(): void;
  /** Where it opens instead of at the ⋯ button (a right-click's pointer). */
  anchor?: MenuContentProps['anchor'];
}

/** Sessions being forked: with the server slow or away, pressing again made one more copy each time. */
const useForking = create<{ ids: ReadonlySet<string> }>(() => ({ ids: new Set() }));
const setForking = (id: string, on: boolean) =>
  useForking.setState(({ ids }) => {
    const next = new Set(ids);
    if (on) next.add(id);
    else next.delete(id);
    return { ids: next };
  });

const NUMBERS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

export function SessionMenuContent({ session, workspace, groups, onRename, onDelete, onNewGroup, onPickTime, onLeave, close, anchor }: Props) {
  const navigate = useNavigate();
  const fail = (e: unknown) => void toast.error(describeError(e).message);
  const update = (patch: { pinned?: boolean; groupId?: string | null; archived?: boolean; unread?: boolean }) =>
    void rpc()
      .call('sessions.update', { id: session.id, ...patch })
      .catch(fail);
  const unread = !!session.finishedUnseen;
  const archived = session.archivedAt != null;
  const guest = !!session.coop && session.coop.role !== 'host';
  const ended = !!session.coop?.ended;
  const last = guest && !ended && onLeave ? onLeave : onDelete;

  const forking = useForking((s) => s.ids.has(session.id));
  const fork = () => {
    if (forking) return;
    setForking(session.id, true);
    void rpc()
      .call('sessions.fork', { id: session.id })
      .then((copy) => navigate({ to: SESSION_ROUTE[copy.mode], params: { sessionId: copy.id } }))
      .catch(fail)
      .finally(() => setForking(session.id, false));
  };
  const markRead = () => void rpc().call('sessions.markSeen', { id: session.id }).catch(fail);

  // Split view: this session next to the active one (Code sessions only; where none is open it simply opens).
  const codeSplit = useCodeSplit();
  const splittable = session.mode === 'code' && !codeSplit.cells.includes(session.id);
  const split = () => {
    if (!codeSplit.addNextTo(session.id)) void navigate({ to: SESSION_ROUTE[session.mode], params: { sessionId: session.id } });
  };

  // Opening elsewhere is the desktop app's: another window, the folder in an editor or in Finder.
  const local = !!desktop && !!workspace && environmentOf(workspace, desktop.device.id) === 'local' && workspace.available;
  const newWindow = () => void desktop?.openWindow(`#/${session.mode}/${session.id}?${SOLO_PARAM}`);
  const editor = (which: 'cursor' | 'vscode') => async () => {
    if (!(await desktop!.files.openIn(which, workspace!.root))) toast.error(`Couldn’t open the folder in ${which === 'cursor' ? 'Cursor' : 'VS Code'}. Is it installed?`);
  };
  const finder = async () => {
    if (!(await desktop!.files.reveal(workspace!.root))) toast.error('That folder isn’t one you opened on this computer.');
  };
  const openers: { label: string; run(): void | Promise<void> }[] = local
    ? [
        { label: 'Cursor', run: editor('cursor') },
        { label: 'VS Code', run: editor('vscode') },
        { label: FILE_MANAGER === 'file manager' ? 'File manager' : FILE_MANAGER, run: finder },
      ]
    : [];

  // Where else it can open: beside the session open now, or in another window (the desktop app's).
  const places: { label: string; run(): void | Promise<void> }[] = [
    ...(splittable ? [{ label: 'Split view', run: split }] : []),
    ...(desktop ? [{ label: 'New window', run: newWindow }] : []),
  ];

  // The first nine groups answer to their number; "Ungrouped" and "New group…" have no key.
  const file = (group: SessionGroup | null) => () => update({ groupId: group?.id ?? null });

  const keyed = (e: KeyboardEvent, actions: Record<string, () => void>) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const action = actions[e.key.toLowerCase()];
    if (!action) return;
    e.preventDefault();
    e.stopPropagation();
    close();
    action();
  };
  const numbered = (actions: (() => void)[]) => Object.fromEntries(actions.slice(0, 9).map((a, i) => [NUMBERS[i]!, a]));

  return (
    <MenuContent
      align="start"
      anchor={anchor}
      className="w-60"
      onClick={(e) => e.preventDefault()}
      onKeyDown={(e) =>
        keyed(e, {
          p: () => update({ pinned: !session.pinnedAt }),
          u: () => (unread ? markRead() : update({ unread: true })),
          r: onRename,
          ...(guest ? {} : { f: fork }),
          a: () => update({ archived: !archived }),
          d: last,
        })
      }
    >
      {(desktop || splittable) && (
        <>
          <MenuSubmenu label="Open in" onKeyDown={(e) => keyed(e, numbered([...places, ...openers].map((p) => () => void p.run())))}>
            {places.map((p, i) => (
              <MenuItem key={p.label} shortcut={NUMBERS[i]} onClick={() => void p.run()}>
                {p.label}
              </MenuItem>
            ))}
            {openers.length > 0 && (
              <>
                <MenuSeparator />
                {/* A label belongs to a group (Base UI throws without one). */}
                <MenuGroup>
                  <MenuLabel>Open in</MenuLabel>
                  {openers.map((o, i) => (
                    <MenuItem key={o.label} shortcut={NUMBERS[places.length + i]} onClick={() => void o.run()}>
                      {o.label}
                    </MenuItem>
                  ))}
                </MenuGroup>
              </>
            )}
          </MenuSubmenu>
          <MenuSeparator />
        </>
      )}
      <MenuItem icon={session.pinnedAt ? PinOff : Pin} shortcut="P" onClick={() => update({ pinned: !session.pinnedAt })}>
        {session.pinnedAt ? 'Unpin' : 'Pin'}
      </MenuItem>
      <MenuItem icon={EyeOff} shortcut="U" onClick={() => (unread ? markRead() : update({ unread: true }))}>
        {unread ? 'Mark as read' : 'Mark as unread'}
      </MenuItem>
      <MenuItem icon={Pencil} shortcut="R" onClick={onRename}>
        Rename
      </MenuItem>
      {!guest && (
        <MenuItem icon={CopyPlus} shortcut="F" disabled={forking} onClick={fork}>
          {forking ? 'Forking…' : 'Fork'}
        </MenuItem>
      )}
      <MenuSeparator />
      <MenuSubmenu label="Move to group" icon={FolderTree} onKeyDown={(e) => keyed(e, numbered(groups.map((g) => file(g))))}>
        {groups.map((g, i) => (
          <MenuItem
            key={g.id}
            onClick={file(g)}
            shortcut={
              <span className="flex items-center gap-2">
                {session.groupId === g.id && <Icon icon={Check} size="sm" className="text-interactive" />}
                {NUMBERS[i]}
              </span>
            }
          >
            {g.name}
          </MenuItem>
        ))}
        {groups.length > 0 && <MenuSeparator />}
        <MenuItem disabled={!session.groupId} onClick={file(null)}>
          Ungrouped
        </MenuItem>
        <MenuItem onClick={onNewGroup}>New group…</MenuItem>
      </MenuSubmenu>
      <MenuSeparator />
      {!guest && onPickTime && <RemindMenu session={session} onPickTime={onPickTime} />}
      <MenuItem icon={archived ? ArchiveRestore : Archive} shortcut="A" onClick={() => update({ archived: !archived })}>
        {archived ? 'Unarchive' : 'Archive'}
      </MenuItem>
      {guest && !ended && onLeave ? (
        <MenuItem icon={LogOut} danger shortcut="D" onClick={onLeave}>
          Leave
        </MenuItem>
      ) : (
        <MenuItem icon={Trash2} danger shortcut="D" onClick={onDelete}>
          {guest ? 'Remove from sidebar' : 'Delete'}
        </MenuItem>
      )}
    </MenuContent>
  );
}
