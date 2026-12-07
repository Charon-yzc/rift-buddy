// Post-game settlement & Local reference rating renderer.
import {applyPresentation} from './presentation-view.mjs';

const root = document.getElementById('postgame-root');
const api = window.postGame;

const e = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const num = (v, d = 0) => Number.isFinite(v) ? v.toLocaleString('zh-CN', { maximumFractionDigits: d }) : '—';
const pct = v => Number.isFinite(v) ? (v * 100).toFixed(0) + '%' : '—';
const time = v => Number.isFinite(v) ? `${Math.floor(v / 60)}:${String(Math.floor(v % 60)).padStart(2, '0')}` : '—';
const validItemId = id => Number.isSafeInteger(id) && id > 0;

const BADGE_NAMES = {
  mvp: 'MVP',
  svp: 'SVP',
  'damage-king': '输出最高',
  'tank-king': '血肉之盾',
  'rich-king': '理财大师',
  'kp-king': '团战先锋',
  'turret-king': '推塔狂魔',
  'vision-king': '视野先锋',
  'kill-king': '击杀之神',
  'assist-king': '助攻王'
};

function renderItems(items = []) {
  const safe = Array.isArray(items) ? items : [];
  const main = Array.from({length: 6}, (_, index) => safe[index]);
  const trinket = safe[6];
  return `<div class="postgame-items">${main.map(id => validItemId(id) ? `<img class="postgame-item-icon" src="../data/images/item/${id}.png" alt="">` : '<span class="postgame-empty-item"></span>').join('')}${validItemId(trinket) ? `<img class="postgame-item-icon trinket" src="../data/images/item/${trinket}.png" alt="">` : '<span class="postgame-empty-item trinket"></span>'}</div>`;
}

function renderScore(p) {
  const score = p.score;
  if (!Number.isFinite(score)) return '';
  const scoreClass = score >= 13.0 ? 'high' : score >= 10.0 ? 'mid' : 'low';
  const breakdown = Object.entries(p.breakdown || {}).map(([label, value]) => e(label) + ' ' + (value >= 0 ? '+' : '') + Number(value).toFixed(2)).join('<br>');
  return `<div class="postgame-score-box" tabindex="0">
    <span class="postgame-score-num hud-numbers ${scoreClass}">${score.toFixed(1)}</span>
    <span class="postgame-score-label">表现参考</span><span class="postgame-score-detail">${breakdown}<br>区间 3–16 分 · 保留一位</span>
  </div>`;
}

function renderPlayerRow(p, streamer, isRemake, playerIndex) {
  const badges = isRemake ? [] : p.badges || [];
  const isSelf = !!p.isSelf;
  const avatarKey = p.championKey || p.championId;
  const rawName = String(p.summonerName || p.championName || '玩家');
  const maskedOther = /^玩家 \d+$/.test(rawName) ? rawName : `玩家 ${playerIndex}`;
  const name = e(streamer ? (isSelf ? '你' : maskedOther) : rawName);
  const displayName = isSelf ? (streamer ? '你' : `你 (${name})`) : name;

  return `<div class="postgame-player-row ${isSelf ? 'is-self' : ''}">
    <div class="postgame-avatar">
      <img class="postgame-avatar-img" src="../data/images/champion/${e(avatarKey)}.png" alt="">
      <span class="postgame-level">${num(p.level)}</span>
    </div>
    <div class="postgame-player-info">
      <div class="postgame-player-name-row">
        <span class="postgame-player-name" title="${streamer ? displayName : name}">${displayName}</span>
        <span class="postgame-player-kda">${num(p.kills)} / <em>${num(p.deaths)}</em> / ${num(p.assists)} · 参团 ${pct(p.killParticipation)}</span>
      </div>
      ${badges.length ? `<div class="postgame-badge-cluster">
        ${badges.map(b => `<span class="postgame-badge ${e(b)}">${e(BADGE_NAMES[b] || b)}</span>`).join('')}
      </div>` : ''}
    </div>
    ${renderItems(p.items)}
    ${isRemake ? '' : renderScore(p)}
  </div>`;
}

function renderTeamCard(team, streamer, isAram, isRemake, indexRef) {
  const teamClass = isRemake ? 'remake-team' : team.isWin ? 'win-team' : 'loss-team';
  const teamName = team.teamId === 100 ? '蓝色方' : '红色方';
  const resultText = isRemake ? '重开' : team.isWin ? '胜方' : '败方';
  const goldK = ((Number(team.totalGold) || 0) / 1000).toFixed(1);
  const totalKills = Number(team.totalKills) || 0;
  const objectives = isAram
    ? `推塔 ${num(team.objectives?.tower)}`
    : `小龙 ${num(team.objectives?.dragon)} · 大龙 ${num(team.objectives?.baron)} · 塔 ${num(team.objectives?.tower)}`;

  return `<div class="postgame-team-card ${teamClass}">
    <div class="postgame-team-bar">
      <span class="team-title">${teamName} ${resultText} · ${totalKills} 击杀 · ${goldK}k 经济</span>
      <span class="team-objectives">${objectives}</span>
    </div>
    <div class="postgame-player-list">
      ${(team.players || []).map(p => renderPlayerRow(p, streamer, isRemake, ++indexRef.count)).join('')}
    </div>
  </div>`;
}

export function render(report) {
  if (!report || !report.teams || report.teams.length < 2) {
    root.innerHTML = `<div class="postgame-loading">
      <div class="postgame-spinner"></div>
      <p>正在获取赛后数据与评分…</p>
    </div>`;
    return;
  }

  const isWin = report.isWin;
  const isAram = report.gameMode === 'ARAM' || report.gameMode === 'KIWI';
  const isRemake = report.isRemake === true;
  const resultTagClass = isRemake ? 'remake' : isWin ? 'win' : 'loss';
  const resultTagText = isRemake ? '重开 REMAKE' : isWin ? '胜利 VICTORY' : '失败 DEFEAT';
  const queueLabel = report.queueName || report.gameMode || '对局';
  const durationText = time(report.gameDuration);
  const streamer = report.streamer === true;

  const teams = isRemake ? report.teams : [...report.teams].sort((a, b) => Number(b.isWin) - Number(a.isWin));
  const indexRef = {count: 0};

  root.innerHTML = `
    <header class="postgame-header hud-bar" data-result="${resultTagClass}">
      <div class="postgame-header-left">
        <img class="postgame-brand-mark" src="../assets/icon.svg" alt="开黑搭子">
        <span class="postgame-result-badge ${resultTagClass}">${resultTagText}</span>
        <span class="postgame-meta">${e(queueLabel)} · ${durationText} · ${streamer ? '隐私展示' : `对局 #${e(report.gameId)}`}</span>
      </div>
      <div class="postgame-header-actions">
        <button type="button" class="postgame-close-btn" data-action="close" aria-label="关闭复盘" title="关闭 (Esc)">×</button>
      </div>
    </header>
    <main class="postgame-content hud-scroll">
      ${teams.map(team => renderTeamCard(team, streamer, isAram, isRemake, indexRef)).join('')}
    </main>
    <footer class="postgame-footer">
      <span class="postgame-footer-hint rb-honest-pill">${isRemake ? '重开不计分 · Esc 关闭' : '本地规则评分 · 非官方评分 · Esc 关闭'}</span>
      <div class="postgame-footer-actions">
        <button type="button" class="postgame-btn quiet" data-action="close">关闭</button>
        <button type="button" class="postgame-btn primary" data-action="review" data-game-id="${e(report.gameId)}">在主程序中完整复盘</button>
      </div>
    </footer>
  `;
}

// Measure against the scrolled content viewport, in the same CSS pixels as the score box.
function positionScoreDetail(box) {
  const viewport = box?.closest('.postgame-content');
  if (!viewport) return;
  const bounds = viewport.getBoundingClientRect();
  const anchor = box.getBoundingClientRect();
  const gap = 8;
  const above = Math.max(0, anchor.top - bounds.top - gap);
  const below = Math.max(0, bounds.bottom - anchor.bottom - gap);
  box.dataset.detailSide = above > below ? 'above' : 'below';
  box.style.setProperty('--detail-height', Math.floor(Math.max(above, below)) + 'px');
  box.style.setProperty('--detail-width', Math.max(0, Math.floor(anchor.right - bounds.left)) + 'px');
}

for (const type of ['pointerover', 'focusin']) {
  root.addEventListener(type, event => positionScoreDetail(event.target.closest?.('.postgame-score-box')));
}
function repositionVisibleScores() {
  root.querySelectorAll('.postgame-score-box:hover, .postgame-score-box:focus-within').forEach(positionScoreDetail);
}
root.addEventListener('scroll', event => {
  if (event.target.matches?.('.postgame-content')) repositionVisibleScores();
}, true);
window.addEventListener('resize', repositionVisibleScores);

// CSP-safe image fallback: capture phase interception, no inline onerror
root.addEventListener('error', event => {
  const target = event.target;
  if (target && target.tagName === 'IMG') {
    if (target.dataset.fallback) {
      const url = target.dataset.fallback;
      delete target.dataset.fallback;
      target.src = url;
      return;
    }
    target.style.visibility = 'hidden';
    target.classList.add('postgame-load-failed');
  }
}, true);

// Global actions
root.addEventListener('click', async event => {
  const btn = event.target.closest('[data-action]');
  if (!btn) return;
  const action = btn.dataset.action;
  try {
    if (action === 'close') {
      if (api?.close) await api.close();
      else window.close();
    } else if (action === 'review') {
      const gameId = btn.dataset.gameId;
      if (api?.openHistory) await api.openHistory(gameId);
      else if (api?.close) await api.close();
      else window.close();
    }
  } catch {}
});

window.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (api?.close) api.close().catch(() => {});
    else window.close();
  }
});

let receivedReportUpdate = false;
let receivedPresentationUpdate = false;

if (api?.onUpdate) {
  api.onUpdate(report => {
    if (report?.presentation) {
      receivedPresentationUpdate = true;
      applyPresentation(report.presentation);
    }
    if (report?.presentationOnly) return;
    receivedReportUpdate = true;
    if (report) render(report);
  });
}

if (api?.onReset) {
  api.onReset(() => {
    receivedReportUpdate = true;
    root.innerHTML = `<div class="postgame-loading">
      <div class="postgame-spinner"></div>
      <p>正在计算对局表现与参考…</p>
    </div>`;
  });
}

if (api?.bootstrap) {
  api.bootstrap().then(report => {
    if (!receivedPresentationUpdate && report?.presentation) applyPresentation(report.presentation);
    if (report && !receivedReportUpdate) render(report);
  }).catch(() => {});
}
