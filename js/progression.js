// Authentic TDP4 Level System (Level 1 to 60), Colored Rank Stars, Coins, Shop & Loadout Persistence
const TDP4_MAX_LEVEL = 60;
const TDP4_STORAGE_KEY = 'tdp4_v2_profile';

// EXP needed to advance from level -> level + 1
function expForNextLevel(level) {
  const l = Math.max(1, Math.min(TDP4_MAX_LEVEL, Math.floor(level)));
  if (l >= TDP4_MAX_LEVEL) return 0;
  return Math.round(120 + (l - 1) * 55 + Math.pow(l - 1, 1.35) * 18);
}

// Authentic TDP4 Colored Rank Star tiers (Level 1..60)
function getRankStarTier(level) {
  const l = Math.max(1, Math.min(TDP4_MAX_LEVEL, Math.floor(level || 1)));
  if (l >= 60) return { tier: 7, name: 'Легенда',   fill: '#f43f5e', hi: '#fda4af', stroke: '#fde047', text: '#ffffff', glow: 'rgba(244,63,94,0.85)' };
  if (l >= 50) return { tier: 6, name: 'Командор',  fill: '#f97316', hi: '#fdba74', stroke: '#7c2d12', text: '#ffffff', glow: 'rgba(249,115,22,0.75)' };
  if (l >= 40) return { tier: 5, name: 'Еліта',     fill: '#facc15', hi: '#fef08a', stroke: '#854d0e', text: '#1c1917', glow: 'rgba(250,204,21,0.70)' };
  if (l >= 30) return { tier: 4, name: 'Майстер',   fill: '#a855f7', hi: '#e9d5ff', stroke: '#581c87', text: '#ffffff', glow: 'rgba(168,85,247,0.70)' };
  if (l >= 20) return { tier: 3, name: 'Ветеран',   fill: '#38bdf8', hi: '#bae6fd', stroke: '#0c4a6e', text: '#082f49', glow: 'rgba(56,189,248,0.65)' };
  if (l >= 10) return { tier: 2, name: 'Боєць',     fill: '#22c55e', hi: '#bbf7d0', stroke: '#14532d', text: '#052e16', glow: 'rgba(34,197,94,0.65)' };
  return              { tier: 1, name: 'Рекрут',    fill: '#cbd5e1', hi: '#f8fafc', stroke: '#475569', text: '#0f172a', glow: 'rgba(148,163,184,0.45)' };
}

// Crisp 5-pointed colored rank star on Canvas with level number inside
function drawRankStar(ctx, cx, cy, r, level) {
  const tier = getRankStarTier(level);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.shadowColor = tier.glow;
  ctx.shadowBlur = Math.max(3, r * 0.45);

  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const rad = i % 2 === 0 ? r : r * 0.48;
    const ang = -Math.PI / 2 + (i * Math.PI) / 5;
    const px = Math.cos(ang) * rad;
    const py = Math.sin(ang) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();

  const grad = ctx.createLinearGradient(0, -r, 0, r);
  grad.addColorStop(0, tier.hi);
  grad.addColorStop(0.55, tier.fill);
  grad.addColorStop(1, tier.stroke);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.lineWidth = Math.max(1, r * 0.14);
  ctx.strokeStyle = tier.stroke;
  ctx.stroke();

  // Level number centered inside star
  ctx.font = '900 ' + Math.max(6.5, Math.round(r * 0.78)) + 'px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = tier.text;
  ctx.fillText(String(level), 0, 0.7);
  ctx.restore();
}

// Crisp inline SVG rank star for Lobby, Shop, Profile & HUD
function rankStarSVG(level, size = 30) {
  const tier = getRankStarTier(level);
  window._tdp4StarUid = (window._tdp4StarUid || 0) + 1;
  const uid = 'st_' + tier.tier + '_' + level + '_' + window._tdp4StarUid;
  return '<svg class="rank-star-svg" width="' + size + '" height="' + size + '" viewBox="0 0 36 36" aria-label="Рівень ' + level + '">' +
    '<defs><linearGradient id="' + uid + '" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="' + tier.hi + '"/>' +
      '<stop offset="55%" stop-color="' + tier.fill + '"/>' +
      '<stop offset="100%" stop-color="' + tier.stroke + '"/>' +
    '</linearGradient></defs>' +
    '<polygon points="18,2 22.8,11.6 33.4,13.1 25.7,20.6 27.5,31.2 18,26.2 8.5,31.2 10.3,20.6 2.6,13.1 13.2,11.6" ' +
      'fill="url(#' + uid + ')" stroke="' + tier.stroke + '" stroke-width="1.8" stroke-linejoin="round"/>' +
    '<text x="18" y="21.5" text-anchor="middle" font-size="11.5" font-weight="900" font-family="sans-serif" fill="' + tier.text + '">' + level + '</text>' +
  '</svg>';
}

class TDP4Profile {
  constructor() {
    this.data = this._defaultData();
    this.load();
  }

  _defaultData() {
    return {
      level: 1,
      exp: 0,
      coins: 1500,
      owned: ['1'], // Glock 18 starter weapon
      loadout: ['1', null, null, null, null, null],
      totalKills: 0,
      totalWins: 0,
    };
  }

  load() {
    try {
      const raw = localStorage.getItem(TDP4_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return;
      const def = this._defaultData();
      this.data.level = Math.max(1, Math.min(TDP4_MAX_LEVEL, parseInt(parsed.level) || 1));
      this.data.exp = Math.max(0, parseInt(parsed.exp) || 0);
      this.data.coins = Math.max(0, parseInt(parsed.coins) || 0);
      this.data.owned = Array.isArray(parsed.owned) && parsed.owned.length ? Array.from(new Set(['1', ...parsed.owned.map(String)])) : def.owned;
      if (Array.isArray(parsed.loadout) && parsed.loadout.length === 6) {
        this.data.loadout = parsed.loadout.map(id => (id && this.data.owned.includes(String(id)) ? String(id) : null));
        if (!this.data.loadout.some(Boolean)) this.data.loadout[0] = '1';
      }
      this.data.totalKills = parseInt(parsed.totalKills) || 0;
      this.data.totalWins = parseInt(parsed.totalWins) || 0;
    } catch (e) {}
  }

  save() {
    try {
      localStorage.setItem(TDP4_STORAGE_KEY, JSON.stringify(this.data));
    } catch (e) {}
  }

  reset() {
    this.data = this._defaultData();
    this.save();
  }

  get level() { return this.data.level; }
  get exp() { return this.data.exp; }
  get coins() { return this.data.coins; }
  get owned() { return this.data.owned; }
  get loadout() { return this.data.loadout; }

  getExpProgress() {
    if (this.data.level >= TDP4_MAX_LEVEL) return { current: 1, required: 1, pct: 100 };
    const req = expForNextLevel(this.data.level);
    return { current: this.data.exp, required: req, pct: Math.min(100, Math.round((this.data.exp / req) * 100)) };
  }

  // Returns { leveledUp, newLevel, oldLevel }
  addRewards(expGain, coinGain) {
    const oldLevel = this.data.level;
    this.data.coins += Math.max(0, Math.round(coinGain || 0));
    if (this.data.level < TDP4_MAX_LEVEL && expGain > 0) {
      this.data.exp += Math.round(expGain);
      while (this.data.level < TDP4_MAX_LEVEL) {
        const need = expForNextLevel(this.data.level);
        if (this.data.exp >= need) {
          this.data.exp -= need;
          this.data.level++;
        } else {
          break;
        }
      }
      if (this.data.level >= TDP4_MAX_LEVEL) this.data.exp = 0;
    }
    this.save();
    return { leveledUp: this.data.level > oldLevel, oldLevel, newLevel: this.data.level };
  }

  owns(weaponId) {
    return this.data.owned.includes(String(weaponId));
  }

  buyWeapon(weaponId) {
    const id = String(weaponId);
    const w = window.getWeaponById(id);
    if (!w) return { ok: false, reason: 'Невідома зброя' };
    if (this.owns(id)) return { ok: false, reason: 'Вже куплено' };
    if (this.data.level < w.reqLevel) return { ok: false, reason: 'Потрібен ' + w.reqLevel + ' рівень' };
    if (this.data.coins < w.price) return { ok: false, reason: 'Недостатньо монет' };
    this.data.coins -= w.price;
    this.data.owned.push(id);
    // Auto-equip into first empty hotbar slot if available
    const emptyIdx = this.data.loadout.indexOf(null);
    if (emptyIdx !== -1) this.data.loadout[emptyIdx] = id;
    this.save();
    return { ok: true, slotIdx: emptyIdx };
  }

  equipWeapon(weaponId, slotIdx) {
    const id = String(weaponId);
    if (!this.owns(id) || slotIdx < 0 || slotIdx > 5) return false;
    // If already in another slot, swap cleanly
    const prevIdx = this.data.loadout.indexOf(id);
    if (prevIdx !== -1 && prevIdx !== slotIdx) {
      this.data.loadout[prevIdx] = this.data.loadout[slotIdx];
    }
    this.data.loadout[slotIdx] = id;
    this.save();
    return true;
  }

  getLoadoutWeaponObjects() {
    const arr = this.data.loadout.map(id => (id ? window.getWeaponById(id) : null));
    if (!arr.some(Boolean)) arr[0] = window.getWeaponById('1');
    return arr;
  }
}

window.TDP4_MAX_LEVEL = TDP4_MAX_LEVEL;
window.expForNextLevel = expForNextLevel;
window.getRankStarTier = getRankStarTier;
window.drawRankStar = drawRankStar;
window.rankStarSVG = rankStarSVG;
window.TDP4Profile = TDP4Profile;
