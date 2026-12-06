/**
 * Draftline - application shell.
 *
 * Three views share one loaded dataset: the draft room (board + explainable
 * recommendations), scouting (opponent briefs and Markdown export) and the
 * champion lab (the aggregate table the recommendations are built from).
 */
import { loadData } from './data.js';
import {
  ROLE_LABEL, DRAFT_ORDER,
  createSeries, currentGame, currentStep, applyChampion, undo, completeGame,
  picksOf, bansOf, openRoles, seriesScore, isSeriesOver, seriesWinnerSide, stepLabel,
  consumedChampions, fearlessLedger,
} from './engine.js';
import { recommend } from './recommend.js';
import { kpis, tendencies, championPoolByRole, draftPlan, scoutingMarkdown } from './scouting.js';

const STORAGE_KEY = 'draftline.series.v1';

const state = {
  /** @type {import('./data.js').Data} */
  data: null,
  /** @type {any} */
  series: null,
  ourSide: 'blue',
  scoutTeamId: null,
  league: 'ALL',
  role: '',
  query: '',
  lab: { sort: 'presence', dir: -1, query: '', role: '', league: 'ALL', window: 'all' },
  replay: { query: '', league: '' },
};

const $ = (selector, scope = document) => scope.querySelector(selector);
const $$ = (selector, scope = document) => [...scope.querySelectorAll(selector)];

const pct = (value) => (value === null || value === undefined ? '-' : `${Math.round(value * 100)}%`);
const num = (value) => (value === null || value === undefined ? '-' : Number(value).toLocaleString('en-US'));

function toast(message) {
  const node = $('#toast');
  node.textContent = message;
  node.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => node.classList.remove('show'), 2200);
}

/* ------------------------------------------------------------------ */
/* series state                                                        */
/* ------------------------------------------------------------------ */

function defaultSeries() {
  return createSeries({ format: 'BO3', fearless: 'picks', teamA: null, teamB: null });
}

function loadSeries() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultSeries();
    const saved = JSON.parse(raw);
    if (!saved?.games?.length) return defaultSeries();
    return saved;
  } catch {
    return defaultSeries();
  }
}

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.series));
  } catch {
    /* private mode - the session simply does not survive a reload */
  }
}

const teamOf = (side) => state.series.teams[side] || null;
const ourTeam = () => teamOf(state.ourSide);
const enemyTeam = () => teamOf(state.ourSide === 'blue' ? 'red' : 'blue');

/* ------------------------------------------------------------------ */
/* draft room                                                          */
/* ------------------------------------------------------------------ */

function renderSeriesBar() {
  $('#format-select').value = state.series.format;
  $('#fearless-select').value = state.series.fearless;
  const score = seriesScore(state.series);
  $('#blue-score').textContent = score.blue;
  $('#red-score').textContent = score.red;
  $('#blue-team-label').textContent = teamOf('blue')?.name || 'Blue side';
  $('#red-team-label').textContent = teamOf('red')?.name || 'Red side';

  const ourSelect = $('#our-team');
  const enemySelect = $('#opponent-team');
  const options = state.data.teams
    .map((team) => `<option value="${team.id}">${escapeHtml(team.name)}</option>`)
    .join('');
  if (!ourSelect.dataset.filled) {
    ourSelect.innerHTML = `<option value="">— none —</option>${options}`;
    enemySelect.innerHTML = `<option value="">— none —</option>${options}`;
    ourSelect.dataset.filled = '1';
  }
  ourSelect.value = ourTeam()?.id || '';
  enemySelect.value = enemyTeam()?.id || '';
}

function renderBoard() {
  const series = state.series;
  const game = currentGame(series);
  const step = currentStep(series);
  const blue = teamOf('blue');
  const red = teamOf('red');
  const board = $('#board');

  const pickRows = ['blue', 'red'].map((side) => {
    const picks = picksOf(game, side);
    const slots = [];
    for (let index = 0; index < 5; index += 1) {
      const pick = picks[index];
      if (pick) {
        slots.push(`
          <div class="pick-card ${side}">
            ${champImg(pick.champion, 'pick')}
            <span class="role-tag">${pick.role ? ROLE_LABEL[pick.role] : '—'}</span>
            <div class="pick-name">${escapeHtml(pick.champion)}</div>
          </div>`);
      } else {
        const isNext = step && step.side === side && step.action === 'pick' && picks.length === index;
        slots.push(`<div class="pick-card empty ${isNext ? 'next' : ''}"><span class="placeholder">${isNext ? 'on the clock' : `pick ${index + 1}`}</span></div>`);
      }
    }
    return { side, slots, team: side === 'blue' ? blue : red };
  });

  const banRow = (side) => {
    const bans = bansOf(game, side);
    const cells = [];
    for (let index = 0; index < 5; index += 1) {
      const ban = bans[index];
      if (ban) {
        cells.push(`<div class="ban-slot" title="${escapeHtml(ban.champion)}">
          ${champImg(ban.champion, 'ban')}<span class="x">✕</span>
          <span class="art-title">${escapeHtml(ban.champion)}</span></div>`);
      } else {
        const isNext = step && step.side === side && step.action === 'ban' && bans.length === index;
        cells.push(`<div class="ban-slot empty ${isNext ? 'next' : ''}"></div>`);
      }
    }
    return `<div class="bans">${cells.join('')}</div>`;
  };

  const record = (team) => {
    const profile = team ? state.data.teamProfiles[team.id] : null;
    return profile ? `<span class="record">${profile.wins}-${profile.games - profile.wins} · ${pct(profile.winRate)}</span>` : '';
  };

  const ledger = fearlessLedger(series);
  const ledgerChips = (side) => ledger[side]
    .map((entry) => `<span class="chip ${side}" title="game ${entry.game} ${entry.action}">${escapeHtml(entry.champion)}</span>`)
    .join('');

  const complete = !step;
  const over = isSeriesOver(series);
  const winner = game.winner;

  board.innerHTML = `
    <div class="turn-strip">
      <div>
        <div class="now">${escapeHtml(stepLabel(step))}</div>
        <div class="hint">${step
          ? `${step.side === 'blue' ? (blue?.name || 'Blue') : (red?.name || 'Red')} ${step.action === 'ban' ? 'bans' : 'picks'} · game ${game.number} of ${state.series.format === 'BO1' ? 1 : state.series.format === 'BO3' ? 3 : 5}`
          : over ? 'Series complete' : 'Board full - record the winner'}</div>
      </div>
      ${complete && !winner ? `
        <div style="display:flex;gap:8px">
          <button class="btn small" data-winner="blue">Blue won</button>
          <button class="btn small" data-winner="red">Red won</button>
        </div>` : ''}
      ${winner ? `<div class="tiny muted">Game ${game.number} won by ${winner === 'blue' ? 'blue side' : 'red side'}${isSeriesOver(series) ? ` · series won by ${escapeHtml((seriesWinnerSide(series) === 'blue' ? blue?.name : red?.name) || 'blue side')}` : ''}</div>` : ''}
      <div class="grow"></div>
      <button class="btn small ghost" id="undo-btn" ${series.games.length === 1 && !game.steps.length ? 'disabled' : ''}>Undo</button>
    </div>

    <div class="team-row">
      <div class="team-name"><span class="side-tag blue">Blue</span>${escapeHtml(blue?.name || 'Blue side')}${record(blue)}</div>
      ${banRow('blue')}
    </div>
    <div class="picks">${pickRows[0].slots.join('')}</div>

    <div class="team-row" style="margin-top:6px">
      <div class="team-name"><span class="side-tag red">Red</span>${escapeHtml(red?.name || 'Red side')}${record(red)}</div>
      ${banRow('red')}
    </div>
    <div class="picks">${pickRows[1].slots.join('')}</div>

    ${state.series.fearless === 'off' ? '' : `
      <div class="turn-strip" style="background:transparent;border-style:dashed">
        <div class="tiny muted" style="min-width:96px">Fearless ledger</div>
        <div class="ledger">${ledgerChips('blue') || '<span class="tiny muted">blue: nothing burned yet</span>'}</div>
        <div class="ledger">${ledgerChips('red') || '<span class="tiny muted">red: nothing burned yet</span>'}</div>
      </div>`}
  `;

  $$('[data-winner]', board).forEach((button) => {
    button.addEventListener('click', () => {
      state.series = completeGame(state.series, button.dataset.winner);
      persist();
      renderAll();
      toast(`Game recorded. ${isSeriesOver(state.series) ? 'Series complete.' : 'Next game board ready.'}`);
    });
  });
  $('#undo-btn').addEventListener('click', () => {
    state.series = undo(state.series);
    persist();
    renderAll();
  });
}

function champImg(champion) {
  const meta = state.data.championMeta.get(champion);
  const src = meta?.art || '';
  return `<img src="${src}" alt="${escapeHtml(champion)}" loading="lazy" onerror="this.style.visibility='hidden'" />`;
}

function renderRecommendations() {
  const step = currentStep(state.series);
  const container = $('#recs');
  const foot = $('#rec-foot');

  if (!step) {
    container.innerHTML = '<div class="empty-state">Board is full. Record the winner to open the next game.</div>';
    foot.textContent = '';
    return;
  }

  const result = recommend(state.series, state.data, {
    league: state.league,
    ourTeamId: ourTeam()?.id || null,
    opponentTeamId: enemyTeam()?.id || null,
    role: state.role || undefined,
    query: state.query || undefined,
    limit: 14,
  });

  container.innerHTML = result.candidates.map((candidate, index) => `
    <div class="rec" data-champion="${escapeHtml(candidate.champion)}">
      <div class="rank">${index + 1}</div>
      ${champImg(candidate.champion)}
      <div>
        <div class="who"><b>${escapeHtml(candidate.champion)}</b>
          <span class="score">${candidate.score.toFixed(3)}</span>
          <span class="rolechip">${candidate.roles.map((role) => ROLE_LABEL[role]).join(' / ')}</span>
        </div>
        <div class="reasons">${candidate.reasons.slice(0, 2).map(escapeHtml).join(' · ')}</div>
        <div class="bars">${candidate.parts.map((part) => `
          <i title="${escapeHtml(part.label)}: ${part.value.toFixed(2)} × ${part.weight}"><b style="width:${Math.round(part.value * 100)}%"></b></i>`).join('')}
        </div>
      </div>
    </div>`).join('');

  container.onclick = (event) => {
    const row = event.target.closest('.rec');
    if (row) placeChampion(row.dataset.champion);
  };

  foot.innerHTML = `${step.action === 'ban' ? 'Ban' : 'Pick'} suggestions for <b>${escapeHtml(step.side)}</b> side · open roles: ${result.open.map((role) => ROLE_LABEL[role]).join(', ') || 'full'} · ${num(result.allCount)} champions considered · ${state.league === 'ALL' ? 'all leagues' : state.league}`;
}

function renderPicker() {
  const step = currentStep(state.series);
  const consumed = step ? consumedChampions(state.series) : new Map();
  const open = step ? openRoles(currentGame(state.series), step.side) : [];

  const scored = new Map();
  if (step) {
    const ranked = recommend(state.series, state.data, {
      league: state.league,
      ourTeamId: ourTeam()?.id || null,
      opponentTeamId: enemyTeam()?.id || null,
      limit: 400,
    });
    ranked.candidates.forEach((candidate) => scored.set(candidate.champion, candidate.score));
  }

  const query = state.query.toLowerCase();
  const champions = state.data.championList
    .filter((champ) => !state.role || champ.positions.includes(state.role))
    .filter((champ) => !query || champ.name.toLowerCase().includes(query))
    .sort((a, b) => (scored.get(b.name) ?? 0) - (scored.get(a.name) ?? 0) || a.name.localeCompare(b.name));

  $('#picker').innerHTML = champions.map((champ) => {
    const used = consumed.has(champ.name);
    const offRole = step && champ.positions.length && !champ.positions.some((role) => open.includes(role));
    const tooltip = used ? consumed.get(champ.name).reason : champ.positions.map((role) => ROLE_LABEL[role]).join(' / ');
    return `
      <button class="champ ${used ? 'used' : ''} ${offRole ? 'offrole' : ''}" data-champion="${escapeHtml(champ.name)}" title="${escapeHtml(champ.name)} - ${escapeHtml(tooltip)}">
        ${champImg(champ.name)}
        <span class="rl">${champ.positions[0] ? ROLE_LABEL[champ.positions[0]].slice(0, 3) : '—'}</span>
        <span class="nm">${escapeHtml(champ.name)}</span>
        ${offRole ? '<span class="warn">!</span>' : ''}
      </button>`;
  }).join('') || '<div class="empty-state">No champion matches this filter.</div>';

  $('#picker').onclick = (event) => {
    const button = event.target.closest('.champ');
    if (!button || button.classList.contains('used')) return;
    placeChampion(button.dataset.champion);
  };
}

function chooseRole(champion, side) {
  const game = currentGame(state.series);
  const open = openRoles(game, side);
  const meta = state.data.championMeta.get(champion);
  const positions = meta?.positions || [];
  const match = positions.find((role) => open.includes(role));
  return match || open[0] || positions[0] || null;
}

function placeChampion(champion) {
  const step = currentStep(state.series);
  if (!step) {
    toast('The board is full - record the winner first.');
    return;
  }
  try {
    state.series = applyChampion(state.series, champion, { role: step.action === 'pick' ? chooseRole(champion, step.side) : null });
    persist();
    renderAll();
  } catch (error) {
    toast(error.message);
  }
}

/* ------------------------------------------------------------------ */
/* scouting                                                            */
/* ------------------------------------------------------------------ */

function renderScouting() {
  const list = $('#team-list');
  const teams = state.data.teams;
  if (!state.scoutTeamId && teams.length) state.scoutTeamId = teams[0].id;

  list.innerHTML = teams.map((team) => `
    <button class="team-item ${team.id === state.scoutTeamId ? 'active' : ''}" data-team="${team.id}">
      <div>
        <div class="nm">${escapeHtml(team.name)}</div>
        <div class="sub">${(team.leagues || []).join(' · ') || 'pro play'}</div>
      </div>
      <div class="wl">${team.wins}-${team.games - team.wins}</div>
    </button>`).join('');

  list.onclick = (event) => {
    const item = event.target.closest('.team-item');
    if (!item) return;
    state.scoutTeamId = item.dataset.team;
    renderScouting();
  };

  const profile = state.data.teamProfiles[state.scoutTeamId];
  const body = $('#scout-body');
  if (!profile) {
    body.innerHTML = '<div class="empty-state">Pick a team to build a scouting brief.</div>';
    return;
  }

  const plan = draftPlan(profile, ourTeam() ? state.data.teamProfiles[ourTeam().id] : null, state.data.stats);
  const groups = championPoolByRole(profile);

  $('#scout-title').textContent = profile.name;
  body.innerHTML = `
    <div class="kpi-grid">
      ${kpis(profile).map((kpi) => `
        <div class="kpi">
          <div class="label">${escapeHtml(kpi.label)}</div>
          <div class="value">${escapeHtml(String(kpi.value))}</div>
          <div class="detail">${escapeHtml(String(kpi.detail))}</div>
        </div>`).join('')}
    </div>

    <div class="two-col" style="margin-top:16px">
      <div>
        <h3 style="font-size:12px;letter-spacing:.09em;text-transform:uppercase;color:var(--muted-2);margin:0 0 8px">Tendencies</h3>
        <ul class="notes">${tendencies(profile).map((note) => `<li>${escapeHtml(note)}</li>`).join('')}</ul>
      </div>
      <div>
        <h3 style="font-size:12px;letter-spacing:.09em;text-transform:uppercase;color:var(--muted-2);margin:0 0 8px">Draft plan</h3>
        <div class="tiny muted" style="margin-bottom:6px">Bans worth spending</div>
        <div class="pool-row">${plan.bans.map((row) => poolChip(row.champion, row.picks, `title="${Math.round(row.share * 100)}% of their picks"`)).join('') || '<span class="tiny muted">-</span>'}</div>
        <div class="tiny muted" style="margin:10px 0 6px">Your comfort picks</div>
        <div class="pool-row">${plan.picks.map((row) => poolChip(row.champion, row.picks, `title="${row.banned ? 'they ban it' : ''}"`)).join('') || '<span class="tiny muted">set your team in the draft room</span>'}</div>
        <ul class="notes" style="margin-top:10px">${plan.notes.map((note) => `<li>${escapeHtml(note)}</li>`).join('')}</ul>
      </div>
    </div>

    <h3 style="font-size:12px;letter-spacing:.09em;text-transform:uppercase;color:var(--muted-2);margin:18px 0 8px">Champion pool by role</h3>
    ${groups.map((group) => `
      <div class="pool-row">
        <span class="role">${ROLE_LABEL[group.role]}</span>
        ${group.champions.map((row) => poolChip(row.champion, row.picks)).join('')}
      </div>`).join('')}
  `;

  $('#scout-markdown').value = scoutingMarkdown(profile, {
    stats: state.data.stats,
    ourProfile: ourTeam() ? state.data.teamProfiles[ourTeam().id] : null,
  });
}

function poolChip(champion, count, extra = '') {
  return `<span class="pool-chip" ${extra}>${champImg(champion, 'ban')}${escapeHtml(champion)}<span class="n">${count}</span></span>`;
}

/* ------------------------------------------------------------------ */
/* champion lab                                                        */
/* ------------------------------------------------------------------ */

function labRows() {
  const { league, window, query, role } = state.lab;
  const rows = [];
  for (const champ of state.data.championList) {
    const stat = state.data.stats[champ.name];
    if (!stat) continue;
    if (role && !champ.positions.includes(role)) continue;
    if (query && !champ.name.toLowerCase().includes(query.toLowerCase())) continue;

    let picks = stat.picks;
    let bans = stat.bans;
    let wins = stat.wins;
    if (window === 'recent' && stat.recent) {
      picks = stat.recent.picks;
      wins = stat.recent.wins;
    }
    if (league !== 'ALL') {
      const split = stat.byLeague?.[league];
      if (!split || !split.picks) continue;
      picks = split.picks;
      bans = split.bans;
      wins = split.wins;
    }
    rows.push({
      name: champ.name,
      art: champ.art,
      roles: champ.positions,
      picks,
      bans,
      wins,
      presence: (picks + bans) / Math.max(1, state.data.manifest.coverage.games),
      winRate: picks ? wins / picks : null,
      blueWr: stat.sides?.blue?.picks ? stat.sides.blue.wins / stat.sides.blue.picks : null,
      redWr: stat.sides?.red?.picks ? stat.sides.red.wins / stat.sides.red.picks : null,
      firstPick: stat.firstPick?.count || 0,
      firstPickWr: stat.firstPick?.count ? stat.firstPick.wins / stat.firstPick.count : null,
    });
  }
  const key = state.lab.sort;
  const dir = state.lab.dir;
  rows.sort((a, b) => {
    const left = a[key];
    const right = b[key];
    if (typeof left === 'string') return dir * left.localeCompare(right);
    return dir * ((left ?? -1) - (right ?? -1));
  });
  return rows;
}

function renderLab() {
  const rows = labRows();
  const tbody = $('#lab-table tbody');
  tbody.innerHTML = rows.map((row) => `
    <tr>
      <td><div class="cname">${champImg(row.name, 'ban')}${escapeHtml(row.name)}</div></td>
      <td class="tiny muted">${row.roles.map((role) => ROLE_LABEL[role]).join(' / ')}</td>
      <td>${num(row.picks)}</td>
      <td>${num(row.bans)}</td>
      <td class="bar-cell">
        <div class="tiny">${pct(row.presence)}</div>
        <div class="bar"><b style="width:${Math.min(100, Math.round(row.presence * 100))}%"></b></div>
      </td>
      <td>${pct(row.winRate)}</td>
      <td>${pct(row.blueWr)}</td>
      <td>${pct(row.redWr)}</td>
      <td>${row.firstPick}${row.firstPickWr === null ? '' : ` <span class="tiny muted">(${pct(row.firstPickWr)})</span>`}</td>
    </tr>`).join('') || '<tr><td colspan="9" class="empty-state">No champion matches these filters.</td></tr>';

  $('#lab-count').textContent = `${rows.length} champions · ${state.lab.league === 'ALL' ? 'all leagues' : state.lab.league} · ${state.lab.window === 'recent' ? 'last 120 days' : 'full sample'}`;
}

/* ------------------------------------------------------------------ */
/* replay library                                                      */
/* ------------------------------------------------------------------ */

function renderReplay() {
  const { query, league } = state.replay;
  const drafts = state.data.drafts
    .filter((draft) => !league || draft.event === league)
    .filter((draft) => {
      if (!query) return true;
      const haystack = `${draft.teams.blue} ${draft.teams.red} ${draft.event} ${draft.picks.map((p) => p.champion).join(' ')}`.toLowerCase();
      return haystack.includes(query.toLowerCase());
    })
    .slice(0, 200);

  $('#replay-count').textContent = `${drafts.length} drafts shown`;
  $('#replay-list').innerHTML = drafts.map((draft, index) => `
    <div class="replay-item" data-index="${index}">
      <div class="date">${(draft.date || '').slice(0, 10)}</div>
      <div>
        <div class="teams">${escapeHtml(draft.teams.blue || 'Blue')} <span class="muted">vs</span> ${escapeHtml(draft.teams.red || 'Red')}</div>
        <div class="meta">${escapeHtml(draft.event || '')} · game ${draft.game} · patch ${escapeHtml(draft.patch || '-')}</div>
      </div>
      <div class="win">${draft.winner === 'blue' ? 'blue win' : 'red win'}</div>
    </div>`).join('');

  $('#replay-list').onclick = (event) => {
    const item = event.target.closest('.replay-item');
    if (!item) return;
    loadReplay(drafts[Number(item.dataset.index)]);
  };

  const leagues = [...new Set(state.data.drafts.map((draft) => draft.event).filter(Boolean))].sort();
  const select = $('#replay-league');
  if (select.options.length <= 1) {
    select.innerHTML = '<option value="">All events</option>' + leagues.map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join('');
  }
}

function loadReplay(draft) {
  let series = createSeries({ format: 'BO3', fearless: 'off', teamA: null, teamB: null });
  series.teams = {
    blue: { id: `replay-blue-${draft.seriesId}`, name: draft.teams.blue },
    red: { id: `replay-red-${draft.seriesId}`, name: draft.teams.red },
  };

  const bans = [...draft.bans].sort((a, b) => a.order - b.order);
  const picks = [...draft.picks].sort((a, b) => a.order - b.order);
  let banIndex = 0;
  let pickIndex = 0;
  for (let stepIndex = 0; stepIndex < DRAFT_ORDER.length; stepIndex += 1) {
    const slot = DRAFT_ORDER[stepIndex];
    const next = slot.action === 'ban' ? bans[banIndex] : picks[pickIndex];
    if (!next) break;
    const role = slot.action === 'pick' ? (next.role || null) : null;
    try {
      series = applyChampion(series, next.champion, { role });
    } catch {
      break;
    }
    if (slot.action === 'ban') banIndex += 1;
    else pickIndex += 1;
  }

  state.series = series;
  persist();
  switchView('draft');
  renderAll();
  toast(`Loaded ${draft.teams.blue} vs ${draft.teams.red} (game ${draft.game}).`);
}

/* ------------------------------------------------------------------ */
/* boot                                                                */
/* ------------------------------------------------------------------ */

function switchView(name) {
  $$('#nav button').forEach((button) => button.classList.toggle('active', button.dataset.view === name));
  $$('.view').forEach((view) => view.classList.toggle('active', view.id === `view-${name}`));
  if (name === 'scouting') renderScouting();
  if (name === 'lab') renderLab();
  if (name === 'replay') renderReplay();
}

function renderAll() {
  renderSeriesBar();
  renderBoard();
  renderRecommendations();
  renderPicker();
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function bindEvents() {
  $('#nav').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-view]');
    if (button) switchView(button.dataset.view);
  });

  $('#format-select').addEventListener('change', (event) => {
    state.series.format = event.target.value;
    persist();
    renderAll();
  });
  $('#fearless-select').addEventListener('change', (event) => {
    state.series.fearless = event.target.value;
    persist();
    renderAll();
  });

  $('#our-team').addEventListener('change', (event) => {
    const team = state.data.teamProfiles[event.target.value];
    state.series.teams[state.ourSide] = team ? { id: team.id, name: team.name } : null;
    persist();
    renderAll();
  });
  $('#opponent-team').addEventListener('change', (event) => {
    const opposite = state.ourSide === 'blue' ? 'red' : 'blue';
    const team = state.data.teamProfiles[event.target.value];
    state.series.teams[opposite] = team ? { id: team.id, name: team.name } : null;
    persist();
    renderAll();
  });

  $('#swap-sides').addEventListener('click', () => {
    const { blue, red } = state.series.teams;
    state.series.teams = { blue: red, red: blue };
    state.ourSide = state.ourSide === 'blue' ? 'red' : 'blue';
    persist();
    renderAll();
  });

  $('#new-series').addEventListener('click', () => {
    state.series = createSeries({
      format: state.series.format,
      fearless: state.series.fearless,
      teamA: teamOf('blue'),
      teamB: teamOf('red'),
    });
    persist();
    renderAll();
    toast('New series started.');
  });

  $('#champ-search').addEventListener('input', (event) => {
    state.query = event.target.value;
    renderPicker();
    renderRecommendations();
  });

  $('#role-filter').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-role]');
    if (!button) return;
    state.role = button.dataset.role;
    $$('#role-filter button').forEach((item) => item.classList.toggle('active', item === button));
    renderPicker();
    renderRecommendations();
  });

  $('.rec-head .rec-filters').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-league]');
    if (!button) return;
    state.league = button.dataset.league;
    $$('.rec-head .rec-filters button').forEach((item) => item.classList.toggle('active', item === button));
    renderRecommendations();
    renderPicker();
  });

  $('#load-into-draft').addEventListener('click', () => {
    const team = state.data.teamProfiles[state.scoutTeamId];
    if (!team) return;
    const opposite = state.ourSide === 'blue' ? 'red' : 'blue';
    state.series.teams[opposite] = { id: team.id, name: team.name };
    persist();
    switchView('draft');
    renderAll();
    toast(`${team.name} set as the opponent.`);
  });

  $('#copy-report').addEventListener('click', async () => {
    const text = $('#scout-markdown').value;
    try {
      await navigator.clipboard.writeText(text);
      toast('Scouting report copied.');
    } catch {
      $('#scout-markdown').select();
      toast('Press Ctrl/Cmd+C to copy the report.');
    }
  });

  $('#lab-search').addEventListener('input', (event) => {
    state.lab.query = event.target.value;
    renderLab();
  });
  $('#lab-role').addEventListener('change', (event) => {
    state.lab.role = event.target.value;
    renderLab();
  });
  $('#lab-league').addEventListener('change', (event) => {
    state.lab.league = event.target.value;
    renderLab();
  });
  $('#lab-window').addEventListener('change', (event) => {
    state.lab.window = event.target.value;
    renderLab();
  });
  $('#lab-table thead').addEventListener('click', (event) => {
    const th = event.target.closest('th[data-sort]');
    if (!th) return;
    const key = th.dataset.sort;
    state.lab.dir = state.lab.sort === key ? -state.lab.dir : -1;
    state.lab.sort = key;
    renderLab();
  });

  $('#replay-search').addEventListener('input', (event) => {
    state.replay.query = event.target.value;
    renderReplay();
  });
  $('#replay-league').addEventListener('change', (event) => {
    state.replay.league = event.target.value;
    renderReplay();
  });
}

async function boot() {
  try {
    state.data = await loadData('data/');
  } catch (error) {
    $('#data-chip').textContent = 'data failed to load';
    $('#board').innerHTML = `<div class="empty-state">${escapeHtml(error.message)}<br />Run <code>npm run build:data</code> and serve the folder over HTTP.</div>`;
    return;
  }
  const { manifest, patch } = state.data;
  $('#data-chip').textContent = `${patch} · ${manifest.coverage.games.toLocaleString('en-US')} pro games · ${manifest.counts.teams} teams · ${manifest.coverage.leagues.join(' / ')}`;
  state.series = loadSeries();
  bindEvents();
  renderAll();
  switchView('draft');
}

boot().catch((error) => toast(`Startup failed: ${error.message}`));
