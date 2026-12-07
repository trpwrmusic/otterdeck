import type { RemoteSession } from '../shared/types.ts';

// Another machine's Claude and Antigravity sessions, read from its /api/state (machines.ts).

const rank = (s: RemoteSession) => (s.status === 'waiting' ? 3 : s.status === 'working' ? 2 : s.status === 'done' && s.unseen ? 1 : 0);

export function sessionsOf(st: any): RemoteSession[] {
  const projects = new Map<string, any>((st?.projects ?? []).map((p: any) => [p.id, p]));
  const list: RemoteSession[] = [];
  for (const t of st?.tabs ?? []) {
    if (t?.kind !== 'claude' && t?.kind !== 'agy') continue;
    if (t.status === 'exited') continue;
    const p = projects.get(t.projectId);
    list.push({
      id: String(t.id),
      projectId: String(t.projectId ?? ''),
      project: String(p?.displayName ?? p?.name ?? ''),
      title: String(t.title || (t.kind === 'agy' ? 'Antigravity' : 'Claude')),
      kind: t.kind,
      status: String(t.status ?? ''),
      detail: (t.status === 'waiting' ? t.question : t.status === 'working' ? t.activity : null) ?? null,
      unseen: !!t.unseen,
    });
  }
  // Who needs you first, then who works, then the rest in the other side's order.
  return list.map((s, i) => ({ s, i })).sort((a, b) => rank(b.s) - rank(a.s) || a.i - b.i).map((x) => x.s);
}
