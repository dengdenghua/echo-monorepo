"""Inline fallback/admin HTML pages for the UI app."""

from __future__ import annotations

_INDEX_HTML = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Echo dashboard</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; margin: 0; padding: 20px; background: #0a0e14; color: #d3d7de; }
  h1 { color: #fff; margin: 0 0 8px 0; font-weight: 600; }
  .tagline { color: #6e7278; margin: 0 0 24px 0; font-size: 13px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 16px; }
  .card { background: #111721; border: 1px solid #1f2733; border-radius: 8px; padding: 16px; }
  .card h2 { margin: 0 0 12px 0; font-size: 14px; color: #89b4fa; text-transform: uppercase; letter-spacing: .05em; }
  .metric { display: flex; justify-content: space-between; padding: 4px 0; border-bottom: 1px solid #1a1f2a; font-size: 13px; }
  .metric:last-child { border-bottom: none; }
  .metric span:last-child { color: #a6e3a1; font-family: "SF Mono", Consolas, monospace; }
  .bad { color: #f38ba8 !important; }
  pre { background: #0a0e14; border: 1px solid #1f2733; border-radius: 4px; padding: 10px; overflow-x: auto; font-size: 12px; color: #cdd6f4; max-height: 300px; }
  button { background: #1a2433; color: #89b4fa; border: 1px solid #1f2733; padding: 6px 12px; border-radius: 4px; cursor: pointer; font-size: 12px; }
  button:hover { background: #232d3d; }
  input, select { background: #0a0e14; color: #d3d7de; border: 1px solid #1f2733; padding: 4px 8px; border-radius: 4px; font-size: 12px; }
  .row { display: flex; gap: 8px; margin-bottom: 8px; }
  .row > * { flex: 1; }
  footer { margin-top: 32px; font-size: 11px; color: #4a5058; text-align: center; }
</style>
</head>
<body>
<h1>Echo</h1>
<p class="tagline" id="tagline">loading…</p>

<div class="grid">

  <div class="card">
    <h2>Status</h2>
    <div id="status">loading...</div>
  </div>

  <div class="card">
    <h2>Skills (<span id="skillcount">–</span>)</h2>
    <div id="skills">loading...</div>
  </div>

  <div class="card" style="grid-column: 1 / -1;">
    <h2>Tasks (<span id="taskcount">0</span> · <span id="taskrunning">0</span> running)</h2>
    <div id="tasks" style="font-size:12px; font-family:'SF Mono',Consolas,monospace;">loading...</div>
  </div>

  <div class="card">
    <h2>Journal</h2>
    <div id="journal">loading...</div>
  </div>

  <div class="card">
    <h2>Reflection</h2>
    <div id="reflect">loading...</div>
  </div>

  <div class="card" style="grid-column: 1 / -1;">
    <h2>Run</h2>
    <div class="row">
      <input id="goal" placeholder="goal · e.g. 'list files'" value="list files">
      <select id="planner"><option>static</option><option>llm</option></select>
      <button onclick="runGoal()">Run</button>
    </div>
    <pre id="runout">(press Run)</pre>
  </div>

  <div class="card" style="grid-column: 1 / -1;">
    <h2>Knowledge Graph</h2>
    <div class="row">
      <input id="kgsubj" placeholder="subject (optional)">
      <input id="kgpred" placeholder="predicate (optional)">
      <button onclick="queryKG()">Query</button>
    </div>
    <pre id="kgout">(press Query)</pre>
  </div>

</div>
<footer>Echo · <span id="version">?</span> · <a href="/docs" style="color:#6e7278;">API docs</a></footer>

<script>
function authHeaders() {
  const token = window.localStorage.getItem('echo_auth_token');
  return token ? {'Authorization': `Bearer ${token}`} : {};
}
function hasAuthToken() {
  return !!window.localStorage.getItem('echo_auth_token');
}
function clearAuthToken() {
  window.localStorage.removeItem('echo_auth_token');
  window.localStorage.removeItem('echo_user');
  window.localStorage.removeItem('echo_auth_ts');
  window.sessionStorage.removeItem('echo_auth_token');
  window.sessionStorage.removeItem('echo_user');
}
function showAuthRequired(id) {
  const el = document.getElementById(id);
  if (el) el.innerHTML = '<div style="color:#6e7278;font-size:12px;">login required</div>';
}
async function fetchJSON(url, opts={}) {
  const r = await fetch(url, {
    ...opts,
    headers: {
      ...authHeaders(),
      ...(opts.headers || {}),
    },
  });
  if (r.status === 401) {
    clearAuthToken();
  }
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}
function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function metric(label, value, bad=false) {
  return `<div class="metric"><span>${escapeHtml(label)}</span><span class="${bad?'bad':''}">${escapeHtml(value)}</span></div>`;
}

async function loadStatus() {
  const s = await fetchJSON('/api/status');
  document.getElementById('version').textContent = s.version;
  document.getElementById('tagline').textContent = s.tagline;
  const el = document.getElementById('status');
  el.innerHTML = [
    metric('version', s.version),
    metric('skills', s.skill_count),
    metric('OTel', s.capabilities.opentelemetry ? '✓' : '✗', !s.capabilities.opentelemetry),
    metric('MCP SDK', s.capabilities.mcp ? '✓' : '✗', !s.capabilities.mcp),
    metric('httpx', s.capabilities.httpx ? '✓' : '✗', !s.capabilities.httpx),
    metric('Anthropic', s.capabilities.anthropic ? '✓' : '✗', !s.capabilities.anthropic),
  ].join('');
}
async function loadSkills() {
  const data = await fetchJSON('/api/skills');
  document.getElementById('skillcount').textContent = data.skills.length;
  document.getElementById('skills').innerHTML = data.skills.map(s =>
    metric(s.name, s.cost_profile)
  ).join('');
}
async function loadJournal() {
  if (!hasAuthToken()) { showAuthRequired('journal'); return; }
  let data;
  try {
    data = await fetchJSON('/api/journal');
  } catch (e) {
    showAuthRequired('journal');
    return;
  }
  const el = document.getElementById('journal');
  if (data.total === 0) {
    el.innerHTML = '<div style="color:#6e7278;font-size:12px;">(no events · pass --journal path to start)</div>';
    return;
  }
  el.innerHTML = [
    metric('total events', data.total),
    metric('steps', data.counts.step || 0),
    metric('trajectories', data.counts.trajectory || 0),
    metric('immune checks', data.counts.immune || 0),
    metric('budget commits', data.counts.budget_commit || 0),
  ].join('');
}
async function loadReflect() {
  if (!hasAuthToken()) { showAuthRequired('reflect'); return; }
  let r;
  try {
    r = await fetchJSON('/api/reflect');
  } catch (e) {
    showAuthRequired('reflect');
    return;
  }
  if (r.error) {
    document.getElementById('reflect').innerHTML = `<div style="color:#6e7278;font-size:12px;">${escapeHtml(r.error)}</div>`;
    return;
  }
  document.getElementById('reflect').innerHTML = [
    metric('[1] skill_forge',    `${r.skill_forge.promoted} promoted`),
    metric('[2] rules',           `${r.rule_extractor.rules}`),
    metric('[3] kg triples',      `${r.kg.accepted}`),
    metric('[4] memories',        `${r.memory.memories}`),
    metric('[5] wf proposals',    `${r.workflow.proposals}`),
    metric('[6] recipes',         `${r.recipe.recipes} found`),
  ].join('');
}
async function runGoal() {
  const goal = document.getElementById('goal').value;
  const planner = document.getElementById('planner').value;
  const out = document.getElementById('runout');
  out.textContent = 'running...';
  try {
    const r = await fetchJSON('/api/run', {
      method: 'POST',
      headers: {'Content-Type':'application/json'},
      body: JSON.stringify({goal, planner}),
    });
    out.textContent = JSON.stringify(r, null, 2);
    loadJournal();
    loadReflect();
  } catch (e) { out.textContent = 'ERROR: ' + e; }
}
async function queryKG() {
  const subject = document.getElementById('kgsubj').value || null;
  const predicate = document.getElementById('kgpred').value || null;
  const params = new URLSearchParams();
  if (subject) params.set('subject', subject);
  if (predicate) params.set('predicate', predicate);
  try {
    const r = await fetchJSON('/api/kg?' + params);
    document.getElementById('kgout').textContent =
      `${r.count} triples\\n\\n` +
      r.triples.map(t => `(${t.subject}, ${t.predicate}, ${t.object})`).join('\\n');
  } catch(e) {
    document.getElementById('kgout').textContent = 'ERROR: ' + e;
  }
}

async function loadProgress() {
  try {
    if (!hasAuthToken()) { showAuthRequired('tasks'); return; }
    const r = await fetchJSON('/api/progress');
    document.getElementById('taskcount').textContent = r.count;
    document.getElementById('taskrunning').textContent = r.running;
    const el = document.getElementById('tasks');
    if (!r.tasks.length) { el.textContent = '(no tasks yet)'; return; }
    el.innerHTML = r.tasks.map(t => {
      const progress = Math.max(0, Math.min(100, Number(t.progress_pct) || 0));
      const filled = Math.round(progress / 10);
      const bar = '█'.repeat(filled) + '░'.repeat(10 - filled);
      const statusColor = t.status === 'running' ? '#f9e2af'
                        : t.status === 'completed' ? '#a6e3a1'
                        : t.status === 'failed' ? '#f38ba8' : '#6e7278';
      const cur = t.current_node_id ? ` · at ${escapeHtml(t.current_node_id)}` : '';
      return `<div style="padding:4px 0;border-bottom:1px solid #1a1f2a">
        <span style="color:${statusColor}">[${escapeHtml(t.status)}]</span>
        <span>${escapeHtml(String(t.task_id ?? '').slice(0, 8))}</span>
        <span style="color:#6e7278">${escapeHtml(t.strategy)}</span>
        <span>${bar} ${escapeHtml(t.nodes_completed)}/${escapeHtml(t.total_nodes)}</span>${cur}
      </div>`;
    }).join('');
  } catch(e) {
    document.getElementById('tasks').textContent = 'ERROR: ' + e;
  }
}

loadStatus(); loadSkills(); loadJournal(); loadReflect(); loadProgress();
setInterval(() => { loadJournal(); loadReflect(); loadProgress(); }, 5000);
</script>
</body>
</html>"""
