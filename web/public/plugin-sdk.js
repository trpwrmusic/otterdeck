/*
 * Otterdeck plugin SDK. A plugin page loads it with <script src="/plugin-sdk.js"></script> and gets window.otter:
 *
 *   otter.id                          the plugin's id (from the address)
 *   await otter.store.get(key, fb)    JSON stored for this plugin (fb when nothing is stored yet)
 *   await otter.store.set(key, value)
 *   await otter.server(path, opts)    calls the plugin's server.mjs: GET by default, { method, body } for more
 *   await otter.api(method, path, b)  Otterdeck's own API (same rights as Otterdeck's window)
 *   await otter.claude({ projectId | folder, prompt, lead })   starts Claude in a project (a new folder is
 *                                     added as project) and shows the tab
 *                                     → { projectId, tabId }
 *   otter.openTab(projectId, tabId)   shows a project and one of its tabs
 *   otter.toast(text, sub)            a short message in Otterdeck's window
 *
 * In a project's side panel ("panel" in plugin.json) also:
 *   otter.project                     the project's id
 *   otter.focus                       what the search asked to show (the result's "focus"), or null
 *   await otter.projectInfo()         { id, name, group, path, folder } of that project
 *
 * Otterdeck's colours and fonts arrive as the same CSS variables (--text, --surface, --muted …)
 * and follow along when Otterdeck changes them.
 */
(() => {
  const id = location.pathname.split('/')[2] || '';
  const parentDoc = (() => {
    try {
      return window.parent !== window ? window.parent.document : null;
    } catch {
      return null;
    }
  })();

  async function call(method, path, body) {
    const res = await fetch(path, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let data = null;
    try {
      data = await res.json();
    } catch {}
    if (!res.ok) {
      const err = new Error((data && data.error) || `Fehler ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  const post = (msg) => window.parent !== window && window.parent.postMessage(msg, location.origin);

  // ---------- Otterdeck's look ----------
  function copyTheme() {
    if (!parentDoc) return;
    const src = getComputedStyle(parentDoc.documentElement);
    const dst = document.documentElement.style;
    for (let i = 0; i < src.length; i++) {
      const name = src[i];
      if (name.startsWith('--')) dst.setProperty(name, src.getPropertyValue(name));
    }
    dst.colorScheme = src.colorScheme || 'dark';
  }
  copyTheme();
  if (parentDoc) new MutationObserver(copyTheme).observe(parentDoc.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });

  // Otterdeck's shortcuts (Strg+K, Strg+Tab …) work while the plugin has the focus, too.
  window.addEventListener(
    'keydown',
    (e) => {
      if (!(e.ctrlKey || e.metaKey || e.altKey)) return;
      if (!e.altKey && /^[acvxyz]$/i.test(e.key)) return; // copy, paste, undo … stay in the plugin
      post({ otter: 'key', key: e.key, code: e.code, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, altKey: e.altKey });
    },
    true,
  );

  const query = new URLSearchParams(location.search);
  const otter = {
    id,
    inOtterdeck: !!parentDoc,
    project: query.get('project'),
    focus: query.get('focus'),
    async projectInfo() {
      if (!otter.project) return null;
      const state = await call('GET', '/api/state');
      const p = state.projects.find((x) => x.id === otter.project);
      if (!p) return null;
      const folder = String(p.path).replace(/[\\/]+$/, '').split(/[\\/]/).pop();
      return { id: p.id, name: p.displayName || p.name || folder, group: p.group ?? null, path: p.path, folder };
    },
    api: call,
    store: {
      async get(key, fallback = null) {
        const { value } = await call('GET', `/api/plugins/${id}/store/${encodeURIComponent(key)}`);
        return value ?? fallback;
      },
      set: (key, value) => call('PUT', `/api/plugins/${id}/store/${encodeURIComponent(key)}`, { value }),
    },
    server(path, opts = {}) {
      const p = String(path).replace(/^\/+/, '');
      return call(opts.method || (opts.body === undefined ? 'GET' : 'POST'), `/api/plugins/${id}/x/${p}`, opts.body);
    },
    async claude({ projectId, folder, prompt, lead } = {}) {
      if (!projectId && !folder) throw new Error('Kein Projekt angegeben.');
      const norm = (s) => String(s).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
      const state = await call('GET', '/api/state');
      let project = projectId ? state.projects.find((p) => p.id === projectId) : state.projects.find((p) => norm(p.path) === norm(folder));
      if (!project && projectId) throw new Error('Das Projekt gibt es nicht mehr.');
      if (!project) project = { id: (await call('POST', '/api/projects', { path: folder })).id };
      const text = lead ? `${lead}\n\n${prompt ?? ''}` : prompt;
      const tab = await call('POST', '/api/tabs', { projectId: project.id, kind: 'claude', prompt: text || undefined });
      post({ otter: 'open-tab', projectId: project.id, tabId: tab?.id ?? null });
      return { projectId: project.id, tabId: tab?.id ?? null };
    },
    /** Shows a project, and in it a tab (tabId null: its start page). */
    openTab: (projectId, tabId = null) => post({ otter: 'open-tab', projectId: String(projectId), tabId: tabId == null ? null : String(tabId) }),
    toast: (text, sub) => post({ otter: 'toast', text: String(text), sub: sub === undefined ? undefined : String(sub) }),
  };
  window.otter = otter;
})();
