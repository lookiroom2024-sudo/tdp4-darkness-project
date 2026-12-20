// TDP4: Team Battle — Main Game Loop, Modes (CTF/TDM/DM/Gauntlet), Smart Bots & Touch Controls

const BOT_NAMES = [
  'Вовк_UA', 'Сталкер', 'Привид', 'Беркут', 'Титан', 'Снайпер', 'Молот', 'Тінь',
  'Кобра', 'Шторм', 'КіборгX', 'Фантом'
];

class Unit {
  constructor(opts) {
    this.id = opts.id;
    this.name = opts.name;
    this.isPlayer = !!opts.isPlayer;
    this.team = opts.team; // 1 = Red, 2 = Blue
    this.race = opts.race || 'race1';
    this.skin = opts.skin || 1;
    this.level = opts.level || 1;
    this.x = 0;
    this.y = 0;
    this.prevX = 0;
    this.prevY = 0;
    this.vx = 0;
    this.vy = 0;
    this.facing = 1;
    this.aimAngle = 0;
    this.prevAimAngle = 0;
    this.stance = 'stay';
    this.animFrame = 0;
    this.onGround = false;
    this.coyoteTimer = 0;
    this.jumpCd = 0;
    this.crouching = false;
    this.crawling = false;
    this.hp = 100;
    this.maxHp = 100;
    this.alive = true;
    this.respawnTimer = 0;
    this.spawnProt = 0;
    this.kills = 0;
    this.deaths = 0;
    this.combo = 0;
    this.lastKillTime = 0;
    this.grenades = 3;
    this.carryingFlag = null; // 1 or 2

    // Weapons inventory (6-slot loadout from player profile or bot tier; Gauntlet cycles 8 iconic weapons)
    this.loadout = opts.loadout || [getWeaponById('1'), null, null, null, null, null];
    const firstSlot = this.loadout.findIndex(Boolean);
    this.weaponIdx = firstSlot >= 0 ? firstSlot : 0;
    this.gauntletMode = !!opts.gauntletMode;
    this.gauntletTier = 0;
    this.ammo = this.loadout.map(w => (w ? w.maxAmmo : 0));
    if (this.gauntletMode) {
      this.ammo = TDP4_GAUNTLET_IDS.map(id => getWeaponById(id).maxAmmo);
      this.weaponIdx = 0;
    }
    this.fireCd = 0;
    this.reloading = false;
    this.reloadTimer = 0;
    this.reloadTotal = 1500;
    this.muzzleTimer = 0;

    // Bot AI state
    this.aiGoalX = 0;
    this.aiGoalY = 0;
    this.aiThinkTimer = 0;
    this.aiJumpCd = 0;
    this.aiStrafeDir = 1;
    this.aiStuckTimer = 0;
    this.aiLastX = 0;
    this.aiCrawlTimer = 0;
    this.aiCrouchTimer = 0;
    this.aiDetourDir = 0;
    this.aiDetourTimer = 0;
    this.aiRole = opts.aiRole || 'attacker';
    this.aiGrenadeCd = 2000 + Math.random() * 2500;
    this.aiStrafeTimer = 0;
    this.aiWaypointTimer = 0;
  }

  get halfW() { return TDP4_PHYS.PLAYER_W * 0.5; }
  get halfH() {
    if (this.crawling) return 9;
    if (this.crouching) return 13;
    return TDP4_PHYS.PLAYER_H * 0.5; // 17
  }
  get weaponId() { return this.getWeapon().id; }
  getWeapon() {
    if (this.gauntletMode) {
      return getWeaponById(TDP4_GAUNTLET_IDS[this.gauntletTier % TDP4_GAUNTLET_IDS.length]);
    }
    return this.loadout[this.weaponIdx] || this.loadout.find(Boolean) || getWeaponById('1');
  }

  getHeadPos() {
    if (this.crawling) return { x: this.x + this.facing * 12, y: this.y + 1 };
    if (this.crouching) return { x: this.x, y: this.y - 10 };
    return { x: this.x, y: this.y - 15 };
  }
}

class TDP4Game {
  constructor() {
    this.canvas = document.getElementById('gameCanvas');
    this.renderer = new TDP4Renderer(this.canvas);
    this.audio = new TDP4Audio();

    this.mapsData = null;
    this._hudEls = null;
    this._hudCache = {};
    this.charsData = null;
    this.combatData = null;

    // Lobby config
    this.cfg = {
      race: 'race1',
      skin: 1,
      map: 'corridor',
      mode: 'ctf',
      team: 1,
      botsPerTeam: 3,
    };

    // Match state
    this.running = false;
    this.matchEnded = false;
    this.map = null;
    this.phys = null;
    this.units = [];
    this.player = null;
    this.flags = [];
    this.items = [];
    this.projectiles = [];
    this.tracers = [];
    this.particles = [];
    this.explosions = [];
    this.dmgNums = [];
    this.scoreRed = 0;
    this.scoreBlue = 0;
    this.matchTimeLeft = 300;
    this.simTimeMs = 0; // 5:00
    this.bannerTimer = 0;
    this.killFeed = [];

    // Input state
    this.keys = {};
    this.mouse = { x: 640, y: 360, down: false, active: false };
    this.touch = {
      moveId: null, moveX: 0, moveY: 0,
      aimId: null, aimX: 0, aimY: 0, aimActive: false, firing: false,
      canvasTouchId: null, canvasX: 0, canvasY: 0,
      canvasStartX: 0, canvasStartY: 0, canvasActive: false,
      scoutX: 0, scoutY: 0, lastTouchAimMs: 0,
      jumpPressed: false, crouchToggle: false, proneToggle: false
    };

    // Timing & FPS telemetry
    this.lastTime = 0;
    this.acc = 0;
    this.fpsFrames = 0;
    this.fpsLast = performance.now();
    this.fps = 60;
    this.frameTimes = [];

    this.profile = new TDP4Profile();
    this.shopTab = 'PISTOL';
    this.shopPausedMatch = false;
    this.levelUpTimer = 0;
    this.matchRewards = { exp: 0, coins: 0, leveledUp: false, newLevel: 1 };

    this.initUI();
    this.initInputs();
    this.preload();
  }

  async preload() {
    const status = document.getElementById('loadStatus');
    const btnPlay = document.getElementById('btnPlay');
    btnPlay.disabled = true;
    try {
      const [mapsRes, charsRes, combatRes, weaponsRes] = await Promise.all([
        fetch('assets/maps/maps_data.json').then(r => r.json()),
        fetch('assets/chars/chars_data.json').then(r => r.json()),
        fetch('assets/combat/combat_data.json').then(r => r.json()),
        fetch('assets/combat/weapons_all.json').then(r => r.json()),
      ]);
      this.mapsData = mapsRes;
      this.charsData = charsRes;
      this.combatData = combatRes;
      this.weaponsAtlasData = weaponsRes;
      await Promise.all([
        this.renderer.loadAssets(charsRes, combatRes, weaponsRes),
        this.audio.init(),
      ]);
      this.updateSkinButtons();
      this.refreshProfileUI();
      this.rebuildWeaponSlotsBar();
      this.drawPreview();
      // Show Download APK button ONLY in regular web browser (hidden inside Android WebView)
      const isWebView = navigator.userAgent.toLowerCase().includes('; wv)') || !!window.AndroidBridge || location.protocol === 'file:';
      if (!isWebView) {
        const apkBar = document.getElementById('webApkBar');
        if (apkBar) apkBar.classList.remove('hidden');
      }
      status.textContent = 'Готово до бою! (70 зброй • Рівні 1–60)';
      btnPlay.disabled = false;
      this.exposeDebug();
    } catch (e) {
      console.error('Preload error:', e);
      status.textContent = 'Помилка завантаження: ' + e.message;
    }
  }

  initUI() {
    // Race buttons
    document.querySelectorAll('#raceSelector .pill').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#raceSelector .pill').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        this.cfg.race = btn.dataset.race;
        this.cfg.skin = 1;
        this.updateSkinButtons();
        this.drawPreview();
      });
    });

    // Map cards
    document.querySelectorAll('#mapSelector .map-card').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#mapSelector .map-card').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        this.cfg.map = btn.dataset.map;
      });
    });

    // Mode buttons
    document.querySelectorAll('#modeSelector .mode-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#modeSelector .mode-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        this.cfg.mode = btn.dataset.mode;
      });
    });

    // Team buttons
    document.querySelectorAll('#teamSelector .pill').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#teamSelector .pill').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        this.cfg.team = parseInt(btn.dataset.team, 10);
      });
    });

    // Bots selector
    document.querySelectorAll('#botsSelector .pill').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#botsSelector .pill').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        this.cfg.botsPerTeam = parseInt(btn.dataset.bots, 10);
      });
    });

    // Mute buttons
    const toggleMute = () => {
      const m = !this.audio.muted;
      this.audio.setMuted(m);
      document.getElementById('btnLobbyMute').textContent = m ? '🔇' : '🔊';
      document.getElementById('btnHudMute').textContent = m ? '🔇' : '🔊';
    };
    document.getElementById('btnLobbyMute').addEventListener('click', toggleMute);
    document.getElementById('btnHudMute').addEventListener('click', toggleMute);

    // Play / Menu / Rematch
    document.getElementById('btnPlay').addEventListener('click', () => {
      this.audio.unlock();
      this.startMatch();
    });
    document.getElementById('btnHudMenu').addEventListener('click', () => this.openLobby());
    document.getElementById('btnBackLobby').addEventListener('click', () => this.openLobby());
    document.getElementById('btnRematch').addEventListener('click', () => {
      document.getElementById('matchEndOverlay').classList.remove('active');
      this.startMatch();
    });

    // Shop buttons (Lobby, Match End, Backpack, Close)
    document.getElementById('btnOpenShop').addEventListener('click', () => this.openShop(false));
    document.getElementById('btnEndShop').addEventListener('click', () => {
      document.getElementById('matchEndOverlay').classList.remove('active');
      this.openShop(false);
    });
    document.getElementById('btnCloseShop').addEventListener('click', () => this.closeShop());
  }

  refreshProfileUI() {
    const lvl = this.profile.level;
    const tier = getRankStarTier(lvl);
    const prog = this.profile.getExpProgress();
    const coinsStr = this.profile.coins.toLocaleString('uk-UA');

    const lobbyStar = document.getElementById('lobbyStarSlot');
    if (lobbyStar) lobbyStar.innerHTML = rankStarSVG(lvl, 32);
    const lobbyRankTitle = document.getElementById('lobbyRankTitle');
    if (lobbyRankTitle) lobbyRankTitle.textContent = tier.name + ' • Рів. ' + lvl;
    const lobbyExpText = document.getElementById('lobbyExpText');
    if (lobbyExpText) lobbyExpText.textContent = lvl >= TDP4_MAX_LEVEL ? 'MAX РІВЕНЬ' : (prog.current + ' / ' + prog.required + ' EXP');
    const lobbyExpBar = document.getElementById('lobbyExpBar');
    if (lobbyExpBar) lobbyExpBar.style.width = prog.pct + '%';
    const lobbyCoins = document.getElementById('lobbyCoins');
    if (lobbyCoins) lobbyCoins.textContent = coinsStr;

    const shopStar = document.getElementById('shopStarSlot');
    if (shopStar) shopStar.innerHTML = rankStarSVG(lvl, 26);
    const shopLvl = document.getElementById('shopLvlLabel');
    if (shopLvl) shopLvl.textContent = 'Рів. ' + lvl + ' (' + tier.name + ')';
    const shopCoins = document.getElementById('shopCoins');
    if (shopCoins) shopCoins.textContent = coinsStr;

    const hudStar = document.getElementById('hudStarSlot');
    if (hudStar) hudStar.innerHTML = rankStarSVG(lvl, 26);
    const hudCoins = document.getElementById('hudCoins');
    if (hudCoins) hudCoins.textContent = '🪙 ' + coinsStr;

    if (this.player) this.player.level = lvl;
  }

  openShop(fromInMatch = false) {
    this.shopPausedMatch = fromInMatch && this.running;
    if (this.shopPausedMatch) this.running = false;
    this.refreshProfileUI();
    this.renderShop();
    document.getElementById('shopOverlay').classList.add('active');
  }

  closeShop() {
    document.getElementById('shopOverlay').classList.remove('active');
    this.refreshProfileUI();
    // Sync player's live loadout if returning to an active match
    if (this.player && !this.player.gauntletMode) {
      const nextLoadout = this.profile.getLoadoutWeaponObjects();
      this.player.loadout = nextLoadout;
      this.player.ammo = nextLoadout.map(w => (w ? w.maxAmmo : 0));
      if (!this.player.loadout[this.player.weaponIdx]) {
        const first = this.player.loadout.findIndex(Boolean);
        this.player.weaponIdx = first >= 0 ? first : 0;
      }
      this.rebuildWeaponSlotsBar();
      this.updateWeaponSlotsUI();
    }
    if (this.shopPausedMatch) {
      this.shopPausedMatch = false;
      this.running = true;
      this.lastTime = performance.now();
      this.loopId = (this.loopId || 0) + 1;
    requestAnimationFrame((t) => this.loop(t, this.loopId));
    }
  }

  renderShop() {
    const tabsEl = document.getElementById('shopTabs');
    tabsEl.innerHTML = '';
    TDP4_SHOP_TABS.forEach(tab => {
      const cnt = TDP4_ALL_WEAPONS.filter(w => w.shopTab === tab.id).length;
      const btn = document.createElement('button');
      btn.className = 'shop-tab' + (this.shopTab === tab.id ? ' active' : '');
      btn.dataset.tab = tab.id;
      btn.textContent = tab.label + ' (' + cnt + ')';
      btn.addEventListener('click', () => {
        this.shopTab = tab.id;
        this.renderShop();
      });
      tabsEl.appendChild(btn);
    });

    const gridEl = document.getElementById('shopGrid');
    gridEl.innerHTML = '';
    const list = TDP4_ALL_WEAPONS.filter(w => w.shopTab === this.shopTab).sort((a, b) => a.reqLevel - b.reqLevel || a.price - b.price);

    for (const w of list) {
      const owned = this.profile.owns(w.id);
      const eqSlot = this.profile.loadout.indexOf(w.id);
      const lvlLocked = this.profile.level < w.reqLevel;
      const canAfford = this.profile.coins >= w.price;

      const card = document.createElement('div');
      card.className = 'wpn-card' + (owned ? ' owned' : '') + (eqSlot !== -1 ? ' equipped' : '');

      const avgDmg = Math.round((w.minDmg + w.maxDmg) * 0.5) * (w.pellets || 1);
      const dmgPct = Math.min(100, Math.round(avgDmg / 1.3));
      const rofPct = Math.min(100, Math.round((1300 / Math.max(55, w.fireRateMs)) * 6));
      const accPct = Math.min(100, w.accuracy);
      const ammoPct = Math.min(100, Math.round((w.maxAmmo / 100) * 100));

      card.innerHTML =
        '<div class="wpn-card-top">' +
          '<span class="wpn-card-name" title="' + w.name + '">' + w.name + '</span>' +
          '<span class="wpn-lvl-tag' + (!owned && lvlLocked ? ' locked' : '') + '">Рів. ' + w.reqLevel + '</span>' +
        '</div>' +
        '<div class="wpn-canvas-wrap"><canvas class="shop-wpn-cv" width="160" height="48"></canvas></div>' +
        '<div class="wpn-stats">' +
          '<div class="ws-row"><span class="ws-lbl">Шкода</span><div class="ws-bar"><div class="ws-fill" style="width:' + dmgPct + '%"></div></div><span class="ws-val">' + avgDmg + '</span></div>' +
          '<div class="ws-row"><span class="ws-lbl">Точність</span><div class="ws-bar"><div class="ws-fill" style="width:' + accPct + '%"></div></div><span class="ws-val">' + w.accuracy + '%</span></div>' +
          '<div class="ws-row"><span class="ws-lbl">Темп</span><div class="ws-bar"><div class="ws-fill" style="width:' + rofPct + '%"></div></div><span class="ws-val">' + Math.round(60000 / w.fireRateMs) + '</span></div>' +
          '<div class="ws-row"><span class="ws-lbl">Магазин</span><div class="ws-bar"><div class="ws-fill" style="width:' + ammoPct + '%"></div></div><span class="ws-val">' + w.maxAmmo + ' • ' + (w.reloadMs / 1000).toFixed(1) + 'с</span></div>' +
        '</div>' +
        '<div class="wpn-actions"></div>';

      const cv = card.querySelector('canvas.shop-wpn-cv');
      this.renderer.drawWeaponIcon(cv, w.id);

      const act = card.querySelector('.wpn-actions');
      if (!owned) {
        const buyBtn = document.createElement('button');
        buyBtn.className = 'btn-buy';
        buyBtn.dataset.buyId = w.id;
        if (lvlLocked) {
          buyBtn.disabled = true;
          buyBtn.textContent = '🔒 Потрібен ' + w.reqLevel + ' рівень';
        } else if (!canAfford) {
          buyBtn.disabled = true;
          buyBtn.textContent = '🪙 ' + w.price.toLocaleString('uk-UA') + ' (мало монет)';
        } else {
          buyBtn.textContent = 'КУПИТИ • 🪙 ' + w.price.toLocaleString('uk-UA');
          buyBtn.addEventListener('click', () => {
            const res = this.profile.buyWeapon(w.id);
            if (res.ok) {
              this.audio.play('snd_item_picked.mp3', 0.7);
              this.refreshProfileUI();
              this.renderShop();
            }
          });
        }
        act.appendChild(buyBtn);
      } else {
        const eqRow = document.createElement('div');
        eqRow.className = 'equip-row';
        for (let s = 0; s < 6; s++) {
          const sb = document.createElement('button');
          sb.className = 'btn-eq-slot' + (eqSlot === s ? ' active' : '');
          sb.textContent = String(s + 1);
          sb.title = 'Екіпірувати в слот ' + (s + 1);
          sb.addEventListener('click', () => {
            this.profile.equipWeapon(w.id, s);
            this.renderShop();
          });
          eqRow.appendChild(sb);
        }
        act.appendChild(eqRow);
      }
      gridEl.appendChild(card);
    }

    // Bottom equipped loadout preview
    const lbEl = document.getElementById('shopLoadoutSlots');
    lbEl.innerHTML = '';
    this.profile.loadout.forEach((wid, idx) => {
      const w = wid ? getWeaponById(wid) : null;
      const item = document.createElement('div');
      item.className = 'slb-item';
      item.innerHTML = '<span class="slb-num">' + (idx + 1) + '</span><span class="slb-name">' + (w ? w.shortName : '— порожньо —') + '</span>';
      lbEl.appendChild(item);
    });
  }

  rebuildWeaponSlotsBar() {
    const slotsEl = document.getElementById('weaponSlots');
    if (!slotsEl) return;
    slotsEl.innerHTML = '';
    const isGauntlet = this.mode === 'gauntlet';
    const list = isGauntlet
      ? TDP4_GAUNTLET_IDS.slice(0, 6).map(id => getWeaponById(id))
      : (this.player ? this.player.loadout : this.profile.getLoadoutWeaponObjects());

    for (let idx = 0; idx < 6; idx++) {
      const w = list[idx];
      const b = document.createElement('button');
      b.className = 'w-slot' + (w ? '' : ' empty-slot');
      b.dataset.idx = idx;
      b.innerHTML =
        '<div class="w-top"><span class="w-num">' + (idx + 1) + '</span>' + (w ? w.shortName : '—') + '</div>' +
        '<canvas class="w-icon" width="120" height="56"></canvas>';
      if (w) {
        this.renderer.drawWeaponIcon(b.querySelector('canvas.w-icon'), w.id);
        b.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.switchWeapon(this.player, idx);
        });
      }
      slotsEl.appendChild(b);
    }
  }

  updateSkinButtons() {
    const row = document.getElementById('skinSelector');
    row.innerHTML = '';
    if (!this.charsData) return;
    const skins = this.charsData.races[this.cfg.race].skins || [1];
    skins.forEach(sk => {
      const b = document.createElement('button');
      b.className = 'skin-btn' + (sk === this.cfg.skin ? ' active' : '');
      b.textContent = sk;
      b.addEventListener('click', () => {
        this.cfg.skin = sk;
        row.querySelectorAll('.skin-btn').forEach(x => x.classList.remove('active'));
        b.classList.add('active');
        this.drawPreview();
      });
      row.appendChild(b);
    });
  }

  drawPreview() {
    const raceNames = { race1: 'ЛЮДИНА', race2: 'КІБОРГ', race3: 'МУТАНТ' };
    document.getElementById('heroRaceStats').textContent = (raceNames[this.cfg.race] || 'ЛЮДИНА') + ' • Скін #' + this.cfg.skin;
    this.renderer.drawLobbyPreview(document.getElementById('heroPreviewCanvas'), this.cfg.race, this.cfg.skin);
  }

  initInputs() {
    // Keyboard
    window.addEventListener('keydown', (e) => {
      if (!this.running) return;
      const k = e.code;
      this.keys[k] = true;
      if (k === 'KeyR') this.startReload(this.player);
      if (k === 'KeyE') this.throwHandGrenade(this.player);
      if (k >= 'Digit1' && k <= 'Digit6') {
        this.switchWeapon(this.player, parseInt(k.slice(5), 10) - 1);
      }
      if (k === 'Space' || k === 'KeyW' || k === 'ArrowUp') {
        this.jumpHeld = true;
        this.tryJump(this.player);
      }
      // G (and E) throw a hand grenade
      if (k === 'KeyG' || (e.key && e.key.toLowerCase() === 'g') || e.key === 'п' || e.key === 'П') {
        if (!e.repeat) this.throwHandGrenade(this.player);
      }
    });
    window.addEventListener('keyup', (e) => {
      this.keys[e.code] = false;
      if (e.code === 'Space' || e.code === 'KeyW' || e.code === 'ArrowUp') this.releaseJump(this.player);
    });

    // Desktop Mouse on canvas
    this.canvas.addEventListener('mousemove', (e) => {
      const rc = this.canvas.getBoundingClientRect();
      this.mouse.x = e.clientX - rc.left;
      this.mouse.y = e.clientY - rc.top;
      this.mouse.active = true;
    });
    this.canvas.addEventListener('mousedown', (e) => {
      if (e.button === 0 && this.running) {
        this.audio.unlock();
        this.mouse.down = true;
        this.mouse.active = true;
      }
    });
    window.addEventListener('mouseup', () => { this.mouse.down = false; });

    // Direct Touch-Screen Map Look & Aim on open canvas (multi-touch independent of joystick & buttons)
    const updateCanvasTouch = (clientX, clientY, isStart) => {
      const rc = this.canvas.getBoundingClientRect();
      const sx = clientX - rc.left;
      const sy = clientY - rc.top;
      this.touch.canvasX = sx;
      this.touch.canvasY = sy;
      if (isStart) {
        this.touch.canvasStartX = sx;
        this.touch.canvasStartY = sy;
      }
      this.mouse.x = sx;
      this.mouse.y = sy;
      this.mouse.active = true;
      this.touch.lastTouchAimMs = performance.now();

      // Smooth map-scouting offset based on touched screen position + finger drag
      const vw = Math.max(1, this.renderer.viewW || rc.width || window.innerWidth);
      const vh = Math.max(1, this.renderer.viewH || rc.height || window.innerHeight);
      const nx = Math.max(-1, Math.min(1, (sx - vw * 0.5) / (vw * 0.40)));
      const ny = Math.max(-1, Math.min(1, (sy - vh * 0.5) / (vh * 0.40)));
      const dragX = Math.max(-1, Math.min(1, (sx - this.touch.canvasStartX) / (vw * 0.35)));
      const dragY = Math.max(-1, Math.min(1, (sy - this.touch.canvasStartY) / (vh * 0.35)));
      this.touch.scoutX = Math.max(-340, Math.min(340, nx * 290 + dragX * 90));
      this.touch.scoutY = Math.max(-110, Math.min(110, ny * 95 + dragY * 35));
      this.updatePlayerAim();
    };

    this.canvas.addEventListener('touchstart', (e) => {
      if (!this.running || e.target !== this.canvas) return;
      e.preventDefault();
      this.audio.unlock();
      if (this.touch.canvasTouchId !== null) return;
      const t = e.changedTouches && e.changedTouches[0];
      if (!t) return;
      this.touch.canvasTouchId = t.identifier;
      this.touch.canvasActive = true;
      updateCanvasTouch(t.clientX, t.clientY, true);
    }, { passive: false });

    this.canvas.addEventListener('touchmove', (e) => {
      if (!this.running || this.touch.canvasTouchId === null) return;
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        if (t.identifier === this.touch.canvasTouchId) {
          e.preventDefault();
          updateCanvasTouch(t.clientX, t.clientY, false);
          break;
        }
      }
    }, { passive: false });

    const endCanvasTouch = (e) => {
      if (this.touch.canvasTouchId === null) return;
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === this.touch.canvasTouchId) {
          this.touch.canvasTouchId = null;
          this.touch.canvasActive = false;
          this.touch.scoutX = 0;
          this.touch.scoutY = 0;
          // Keep fighter aimed in the touched direction, release cursor lock so camera eases back cleanly
          this.mouse.active = false;
          this.touch.lastTouchAimMs = performance.now();
          break;
        }
      }
    };
    this.canvas.addEventListener('touchend', endCanvasTouch, { passive: true });
    this.canvas.addEventListener('touchcancel', endCanvasTouch, { passive: true });

    // Multi-touch Left Move Joystick
    const moveZone = document.getElementById('moveZone');
    const moveBase = document.getElementById('moveBase');
    const moveKnob = document.getElementById('moveKnob');
    const maxR = 46;

    let moveUpTriggered = false;
    const updateMoveStick = (clientX, clientY) => {
      const rect = moveBase.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      let dx = clientX - cx;
      let dy = clientY - cy;
      const dist = Math.hypot(dx, dy);
      if (dist > maxR) { dx = dx / dist * maxR; dy = dy / dist * maxR; }
      this.touch.moveX = dx / maxR;
      this.touch.moveY = dy / maxR;
      moveKnob.style.transform = 'translate(' + dx.toFixed(1) + 'px,' + dy.toFixed(1) + 'px)';
      // Dragging UP on 4-dir joystick triggers Jump cleanly (edge-triggered)
      if (this.touch.moveY < -0.78) {
        if (!moveUpTriggered) {
          moveUpTriggered = true;
          this.tryJump(this.player);
        }
      } else if (this.touch.moveY > -0.5) {
        moveUpTriggered = false;
      }
    };

    moveZone.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.audio.unlock();
      if (this.touch.moveId !== null) return;
      this.touch.moveId = e.pointerId;
      try { moveZone.setPointerCapture(e.pointerId); } catch (_) {}
      updateMoveStick(e.clientX, e.clientY);
    });
    moveZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.touch.moveId) return;
      updateMoveStick(e.clientX, e.clientY);
    });
    const endMove = (e) => {
      if (e.pointerId !== this.touch.moveId) return;
      this.touch.moveId = null;
      this.touch.moveX = 0;
      this.touch.moveY = 0;
      moveUpTriggered = false;
      moveKnob.style.transform = 'translate(0px,0px)';
    };
    moveZone.addEventListener('pointerup', endMove);
    moveZone.addEventListener('pointercancel', endMove);

    // Bottom-Right Glowing Gold FIRE Button: Tap/Hold to Fire + Drag-to-Aim 360° while Firing!
    const aimZone = document.getElementById('aimZone');
    const aimBase = document.getElementById('aimBase');
    const aimKnob = document.getElementById('aimKnob');
    const fireMaxR = 32;
    let fireStartX = 0, fireStartY = 0;

    const updateFireDrag = (clientX, clientY) => {
      let dx = clientX - fireStartX;
      let dy = clientY - fireStartY;
      const dist = Math.hypot(dx, dy);
      if (dist > fireMaxR) { dx = dx / dist * fireMaxR; dy = dy / dist * fireMaxR; }
      if (dist > 10) {
        this.touch.aimX = dx / fireMaxR;
        this.touch.aimY = dy / fireMaxR;
        this.touch.aimActive = true;
      }
      this.mouse.active = false;
      aimKnob.style.transform = 'translate(' + (dx * 0.45).toFixed(1) + 'px,' + (dy * 0.45).toFixed(1) + 'px)';
    };

    aimZone.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.audio.unlock();
      if (this.touch.aimId !== null) return;
      this.touch.aimId = e.pointerId;
      fireStartX = e.clientX;
      fireStartY = e.clientY;
      this.touch.firing = true; // Instant Tap/Hold-to-Fire in current aim direction!
      this.touch.aimActive = false;
      this.mouse.active = false;
      aimBase.classList.add('firing');
      try { aimZone.setPointerCapture(e.pointerId); } catch (_) {}
    });
    aimZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.touch.aimId) return;
      updateFireDrag(e.clientX, e.clientY);
    });
    const endAim = (e) => {
      if (e.pointerId !== this.touch.aimId) return;
      this.touch.aimId = null;
      this.touch.firing = false;
      this.touch.aimActive = false;
      aimBase.classList.remove('firing');
      aimKnob.style.transform = 'translate(0px,0px)';
    };
    aimZone.addEventListener('pointerup', endAim);
    aimZone.addEventListener('pointercancel', endAim);

    // Ergonomic Action Buttons
    const btnJump = document.getElementById('btnJump');
    btnJump.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.audio.unlock();
      this.jumpHeld = true;
      this.tryJump(this.player);
    });
    const endJumpBtn = () => { this.jumpHeld = false; this.releaseJump(this.player); };
    btnJump.addEventListener('pointerup', endJumpBtn);
    btnJump.addEventListener('pointercancel', endJumpBtn);
    btnJump.addEventListener('pointerleave', endJumpBtn);

    const btnGrenade = document.getElementById('btnGrenade');
    btnGrenade.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.audio.unlock();
      this.throwHandGrenade(this.player);
    });

    const btnReload = document.getElementById('btnReload');
    btnReload.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.audio.unlock();
      this.startReload(this.player);
    });

    const btnBackpack = document.getElementById('btnBackpack');
    if (btnBackpack) {
      btnBackpack.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.audio.unlock();
        this.openShop(true);
      });
    }

    // v2.4: Right-side "Лежати" (Prone) toggle button
    const btnProne = document.getElementById('btnProne');
    if (btnProne) {
      const proneDown = (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.audio.unlock();
        this.setProneToggle(!this.touch.proneToggle);
      };
      btnProne.addEventListener('pointerdown', proneDown);
      btnProne.addEventListener('touchstart', (e) => { e.stopPropagation(); }, { passive: true });
    }

    const btnCrouch = document.getElementById('btnCrouch');
    if (btnCrouch) {
      btnCrouch.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.touch.crouchToggle = !this.touch.crouchToggle;
        btnCrouch.classList.toggle('active', this.touch.crouchToggle);
      });
    }
  }

  openLobby() {
    this.running = false;
    this.audio.stopMusic();
    document.getElementById('hud').classList.add('hidden');
    document.getElementById('matchEndOverlay').classList.remove('active');
    document.getElementById('lobbyOverlay').classList.add('active');
    this.drawPreview();
  }

  async startMatch() {
    this.map = this.mapsData[this.cfg.map];
    this.mode = this.cfg.mode;
    this.phys = new PhysicsWorld(this.map);
    await this.renderer.loadMapArt(this.map.art);

    this.units = [];
    this.projectiles = [];
    this.tracers = [];
    this.particles = [];
    this.explosions = [];
    this.dmgNums = [];
    this.killFeed = [];
    const kfEl = document.getElementById('killFeed');
    if (kfEl) kfEl.innerHTML = '';
    this.tracers = [];
    this.jumpHeld = false;
    this.touch.canvasTouchId = null;
    this.touch.canvasActive = false;
    this.touch.scoutX = 0;
    this.touch.scoutY = 0;
    this.scoreRed = 0;
    this.scoreBlue = 0;
    this.matchTimeLeft = 300;
    this.matchEnded = false;
    this.matchRewards = { exp: 0, coins: 0, leveledUp: false, newLevel: this.profile.level };

    // Setup CTF Flags
    this.flags = [];
    if (this.mode === 'ctf' && this.map.flags) {
      const f1 = this.map.flags.flag1;
      const f2 = this.map.flags.flag2;
      // Plant flagpoles on the platform/floor: pole bottom (flag.y + 12) touches the FLA surface below the base point
      const plantY = (f) => { const g = this.visualGroundY(f.x, f.y); return g === null ? f.y : g - 12; };
      if (f1) {
        const y1 = plantY(f1);
        this.flags.push({
          team: 1, homeX: f1.x, homeY: y1, x: f1.x, y: y1, prevX: f1.x, prevY: y1, vx: 0, vy: 0,
          baseZone: f1.baseZone || { x: f1.x, y: f1.y, halfW: 49, halfH: 49 },
          state: 'home', carrierId: null, dropTimer: 0
        });
      }
      if (f2) {
        const y2 = plantY(f2);
        this.flags.push({
          team: 2, homeX: f2.x, homeY: y2, x: f2.x, y: y2, prevX: f2.x, prevY: y2, vx: 0, vy: 0,
          baseZone: f2.baseZone || { x: f2.x, y: f2.y, halfW: 49, halfH: 49 },
          state: 'home', carrierId: null, dropTimer: 0
        });
      }
    }

    // Setup Map Item Pickups (alternating Medkit & Grenade)
    // Seat every pickup on the solid FLA surface directly below its manifest point (bottom edge touches it)
    this.items = (this.map.itemPoints || []).map((pt, i) => {
      const kind = i % 2 === 0 ? 'medkit' : 'grenade';
      const g = this.visualGroundY(pt.x, pt.y, true);
      let groundY = g === null ? pt.y + 8 : g;
      // Visible tops that the artwork edge detector misses (textured walls, railings, sloped roofs)
      const visualFix = {
        corridor: { 3: 278, 4: 378, 6: 286, 7: 352, 8: 306, 9: 347 },
        corridor2: { 1: 575, 3: 391, 7: 391, 10: 574 }
      }[this.cfg.map] || {};
      if (visualFix[pt.id]) groundY = Math.max(groundY, visualFix[pt.id]);
      const bottomExtent = kind === 'medkit' ? 9 : 8.8; // half sprite height + stroke
      return {
        id: pt.id || i,
        x: pt.x,
        y: groundY - bottomExtent,
        groundY,
        kind,
        active: true,
        respawnTimer: 0
      };
    });

    // Create Local Player with saved Level, Colored Rank Star & Loadout
    this.player = new Unit({
      id: 'player',
      name: 'Ви (Боєць)',
      isPlayer: true,
      team: this.cfg.team,
      race: this.cfg.race,
      skin: this.cfg.skin,
      level: this.profile.level,
      loadout: this.profile.getLoadoutWeaponObjects(),
      gauntletMode: this.mode === 'gauntlet',
    });
    this.units.push(this.player);
    this.spawnUnit(this.player);

    // Create Bots (3v3 or 4v4) with realistic varied TDP4 Levels (1..60) & colored stars!
    const perTeam = this.cfg.botsPerTeam;
    const races = ['race1', 'race2', 'race3'];
    const botLevels = [5, 14, 24, 35, 46, 54, 60, 18];
    const botWpnIds = ['1', '13', '31', '32', '26', '42', '51', '61'];
    let nameIdx = 0;
    for (let t = 1; t <= 2; t++) {
      const count = (t === this.cfg.team) ? (perTeam - 1) : perTeam;
      for (let i = 0; i < count; i++) {
        const race = races[(nameIdx + i) % races.length];
        const availSkins = this.charsData.races[race].skins;
        const skin = availSkins[(t === 1 ? i + 1 : i + 3) % availSkins.length];
        const bLvl = botLevels[nameIdx % botLevels.length];
        const bWpn = getWeaponById(botWpnIds[nameIdx % botWpnIds.length]);
        const aiRole = (i % 3 === 2) ? 'escort' : 'attacker';
        const bot = new Unit({
          id: 'bot_' + t + '_' + i,
          name: BOT_NAMES[nameIdx++ % BOT_NAMES.length],
          isPlayer: false,
          team: t,
          race,
          skin,
          level: bLvl,
          aiRole,
          loadout: [bWpn, getWeaponById('1'), null, null, null, null],
          gauntletMode: this.mode === 'gauntlet',
        });
        this.units.push(bot);
        this.spawnUnit(bot);
      }
    }

    // Center camera immediately on player
    this.renderer.camX = this.player.x;
    this.renderer.camY = this.player.y;

    // Update UI
    document.getElementById('lobbyOverlay').classList.remove('active');
    document.getElementById('matchEndOverlay').classList.remove('active');
    document.getElementById('hud').classList.remove('hidden');
    document.getElementById('respawnOverlay').classList.add('hidden');
    const modeLabels = { ctf: 'CTF', tdm: 'TDM', dm: 'DM', gauntlet: 'GAUNTLET' };
    document.getElementById('hudMode').textContent = modeLabels[this.mode] + ' • ' + this.map.title.toUpperCase();
    this.refreshProfileUI();
    this.rebuildWeaponSlotsBar();
    this.updateWeaponSlotsUI();
    this.updateHud();

    this.audio.play('snd_contest_started.mp3', 0.7);
    this.audio.playMusic(this.map.music);

    this.running = true;
    this.lastTime = performance.now();
    this.acc = 0;
    this.loopId = (this.loopId || 0) + 1;
    requestAnimationFrame((t) => this.loop(t, this.loopId));
  }

  spawnUnit(u) {
    const rawSpawns = this.map.spawnPoints && this.map.spawnPoints.length ? this.map.spawnPoints : [{ x: 400, y: 260 }];
    const safeSpawns = rawSpawns.filter(sp => sp.y >= 180);
    const spawns = safeSpawns.length ? safeSpawns : rawSpawns;
    const midX = this.map.width * 0.5;
    let pool = spawns;
    if (this.mode === 'ctf' || this.mode === 'tdm') {
      // Team bases: Red on the Red (left) side x < 1200, Blue on the Blue (right) side x > 2500
      let teamSpawns = spawns.filter(s => u.team === 1 ? s.x < this.map.width * 0.38 : s.x > this.map.width * 0.62);
      if (!teamSpawns.length) teamSpawns = spawns.filter(s => u.team === 1 ? s.x < midX : s.x >= midX);
      if (teamSpawns.length) pool = teamSpawns;
    }
    // Pick spawn furthest from enemies
    let best = pool[Math.floor(Math.random() * pool.length)];
    let bestScore = -Infinity;
    for (let i = 0; i < Math.min(8, pool.length); i++) {
      const cand = pool[Math.floor(Math.random() * pool.length)];
      let minDist = 9999;
      for (const other of this.units) {
        if (other !== u && other.alive && this.isEnemy(u, other)) {
          minDist = Math.min(minDist, Math.hypot(other.x - cand.x, other.y - cand.y));
        }
      }
      if (minDist > bestScore) { bestScore = minDist; best = cand; }
    }

    u.vx = 0;
    u.vy = 0;
    u.hp = u.maxHp;
    u.alive = true;
    u.crouching = false;
    u.crawling = false;
    u.stance = 'stay';
    u.animFrame = 0;
    u.onGround = false;
    u.spawnProt = 1800;
    u.grenades = 3;
    u.reloading = false;
    u.coyoteTimer = 0;
    u.jumpCd = 0;
    u.ammo = u.gauntletMode
      ? TDP4_GAUNTLET_IDS.map(id => getWeaponById(id).maxAmmo)
      : u.loadout.map(w => (w ? w.maxAmmo : 0));
    u.carryingFlag = null;
    u.facing = u.team === 1 ? 1 : -1;
    u.aimAngle = u.facing > 0 ? 0 : Math.PI;
    // Plant feet dead-on the floor surface below spawn point (never float in mid-air!)
    u.x = best.x;
    u.jumping = false;
    u.jumpCutDone = false;
    // Find the solid floor at/below the spawn marker (scan upward a little, then fall back to scanning from above)
    let gY = this.phys.findGroundY(best.x, best.y - 24, true);
    if (gY === null) gY = this.phys.findGroundY(best.x, 150, true);
    u.y = gY !== null ? (gY - u.halfH) : (best.y - u.halfH);
    const sRes = this.phys.resolveBody(u, u.halfW, u.halfH, 0, true);
    u.onGround = sRes.grounded || gY !== null;
    u.vy = 0;
    u.vx = 0;
    // Sync interpolation state so respawn never streaks across screen
    u.prevX = u.x;
    u.prevY = u.y;
    u.prevAimAngle = u.aimAngle;
    u.aiThinkTimer = 0;
    u.aiStuckTimer = 0;
    u.aiDetourTimer = 0;
  }

  isEnemy(a, b) {
    if (a === b) return false;
    if (this.mode === 'dm' || this.mode === 'gauntlet') return true;
    return a.team !== b.team;
  }


  // Ground height under (x, fromY): FLA collision surface, lowered to the visible artwork surface
  // when the drawn floor/crate top (perspective) lies below the collision line, so pickups/flags never float.
  visualGroundY(x, fromY, ignoreCeiling = false) {
    const fla = this.phys.findGroundY(x, fromY, ignoreCeiling);
    if (fla === null) return null;
    const vis = this.artworkSurfaceY(x, fla);
    if (vis !== null && vis > fla + 2 && vis - fla <= 26) return vis;
    return fla;
  }

  artworkSurfaceY(x, flaY) {
    const data = this.renderer.mapPixels;
    if (!data) return null;
    const W = this.map.width, H = this.map.height;
    const col = (yy) => {
      yy = Math.max(0, Math.min(H - 1, Math.round(yy)));
      let r = 0, g = 0, b = 0, n = 0;
      for (let xx = Math.max(0, x - 7); xx <= Math.min(W - 1, x + 7); xx++) {
        const i = (yy * W + xx) * 4;
        r += data[i]; g += data[i + 1]; b += data[i + 2]; n++;
      }
      return [r / n, g / n, b / n];
    };
    const dist = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
    const ref = col(flaY - 4);
    const g0 = Math.round(flaY);
    for (let yy = g0 - 1; yy <= g0 + 30 && yy < H - 3; yy++) {
      if (dist(col(yy), ref) > 55 && dist(col(yy + 2), ref) > 45) return yy;
    }
    return null;
  }

  switchWeapon(u, idx) {
    if (!u || !u.alive) return;
    if (this.mode === 'gauntlet') return; // Locked in Gauntlet
    if (idx < 0 || idx >= 6 || !u.loadout[idx] || idx === u.weaponIdx) return;
    u.weaponIdx = idx;
    u.reloading = false;
    u.fireCd = 180;
    if (u.isPlayer) this.updateWeaponSlotsUI();
  }

  updateWeaponSlotsUI() {
    const slots = document.querySelectorAll('#weaponSlots .w-slot');
    slots.forEach((el, idx) => {
      el.classList.toggle('active', this.player && this.player.weaponIdx === idx);
    });
  }

  // Recompute player aim from the SCREEN-space mouse position using the CURRENT camera (zero drift)
  updatePlayerAim() {
    const u = this.player;
    if (!u || !u.alive || !this.mouse.active || this.touch.aimActive) return;
    const R = this.renderer;
    const wx = (this.mouse.x - R.viewW * 0.5) / R.scale + R.camX;
    const wy = (this.mouse.y - R.viewH * 0.5) / R.scale + R.camY;
    this.mouse.worldX = wx;
    this.mouse.worldY = wy;
    const sh = R.getShoulderLocal(u);
    const px = u.prevX !== undefined ? u.prevX : u.x;
    u.aimAngle = Math.atan2(wy - (u.y + sh.y), wx - (u.x + sh.x));
    u.facing = Math.cos(u.aimAngle) >= 0 ? 1 : -1;
  }

  releaseJump(u) {
    this.jumpHeld = false;
    if (u && u.jumping && u.vy < 0 && !u.jumpCutDone) {
      u.vy *= TDP4_PHYS.JUMP_CUT;
      u.jumpCutDone = true;
    }
  }

  setProneToggle(on) {
    this.touch.proneToggle = !!on;
    const btnProne = document.getElementById('btnProne');
    if (btnProne) btnProne.classList.toggle('active', !!on);
  }

  tryJump(u) {
    if (!u || !u.alive) return;
    // v2.4: Jump cancels prone (button toggle + joystick-down hold) unless a low ceiling blocks standing
    if (u.isPlayer && (this.touch.proneToggle || this.proneStickLatched)) {
      const feetY0 = u.y + u.halfH;
      if (this.phys.hasHeadroom(u.x, feetY0, 17, u.halfW)) {
        this.setProneToggle(false);
        this.proneStickLatched = false;
        this.proneStickReleased = true; // joystick must return up before it can re-prone
      }
    }
    if ((u.onGround || u.coyoteTimer > 0) && u.jumpCd <= 0) {
      const feetY = u.y + u.halfH;
      // Block jumping if directly under a low ceiling/partition without standing headroom
      if (!this.phys.hasHeadroom(u.x, feetY, 17, u.halfW)) return;
      const prevHalfH = u.halfH;
      u.crawling = false;
      u.crouching = false;
      u.y += (prevHalfH - u.halfH);
      u.vy = TDP4_PHYS.JUMP_VY;
      u.jumping = true;
      u.jumpCutDone = false;
      u.onGround = false;
      u.coyoteTimer = 0;
      u.jumpCd = u.isPlayer ? 220 : 1150;
    }
  }

  startReload(u) {
    if (!u || !u.alive || u.reloading) return;
    const w = u.getWeapon();
    if (u.ammo[u.weaponIdx] >= w.maxAmmo) return;
    u.reloading = true;
    u.reloadTotal = w.reloadMs;
    u.reloadTimer = w.reloadMs;
    if (u.isPlayer) {
      this.audio.play(w.sfxReload, 0.55);
    }
  }

  throwHandGrenade(u) {
    if (!u || !u.alive || u.grenades <= 0) return;
    u.grenades--;
    if (u.isPlayer) this.updatePlayerAim();
    const ang = u.aimAngle;
    const speed = 400; // px/s along aim (snappy throw that flies where you aim)
    const upBoost = -90; // slight upward arc
    // Launch from chest/hand
    const origX = u.x, origY = u.y - (u.crawling ? 2 : 13);
    const hx = origX + Math.cos(ang) * 18, hy = origY + Math.sin(ang) * 12;
    const sp = this.phys.safeSpawnPoint(origX, origY, hx, hy, 4);
    this.projectiles.push({
      kind: 'hand_grenade',
      owner: u,
      x: sp.x,
      y: sp.y,
      prevX: sp.x,
      prevY: sp.y,
      spawnX: sp.x,
      vx: Math.cos(ang) * speed + u.vx * 0.3,
      vy: Math.sin(ang) * speed + upBoost,
      gravity: true,
      fuse: 1500, // 1.5 s fuse!
      splashRadius: 95,
      minDmg: 75,
      maxDmg: 95,
      sprite: 'proj/grenade0001',
      rot: 0,
      bounces: 0,
    });
    const dist = this.player ? Math.hypot(u.x - this.player.x, u.y - this.player.y) : 0;
    this.audio.play('snd_grenade_throw.mp3', 0.65, dist);
  }

  fireWeapon(u) {
    if (!u || !u.alive || u.reloading || u.fireCd > 0) return;
    const w = u.getWeapon();
    if (u.ammo[u.weaponIdx] <= 0) {
      this.startReload(u);
      return;
    }

    u.ammo[u.weaponIdx]--;
    u.fireCd = w.fireRateMs;
    u.muzzleTimer = 0.085;

    const bLen = (w.drawLen || 40) - 8;
    const sh = this.renderer.getShoulderLocal(u);
    const muzzleX = u.x + sh.x + Math.cos(u.aimAngle) * bLen;
    const muzzleY = u.y + sh.y + Math.sin(u.aimAngle) * bLen;

    // Audio with distance attenuation & stereo pan
    const distToP = this.player ? Math.hypot(u.x - this.player.x, u.y - this.player.y) : 0;
    const pan = this.player ? Math.max(-0.85, Math.min(0.85, (u.x - this.player.x) / 500)) : 0;
    this.audio.play(w.sfxShot, u.isPlayer ? 0.65 : 0.45, distToP, pan);

    if (w.kind === 'hitscan' || w.kind === 'laser' || w.kind === 'flame') {
      const range = w.kind === 'flame' ? 190 : 950;
      const pellets = w.pellets || 1;
      const spreadR = computeTDP4SpreadRadius(w, 260, u.stance);
      const isLaser = w.kind === 'laser';

      for (let pel = 0; pel < pellets; pel++) {
        const spreadAng = Math.atan2((Math.random() - 0.5) * 2 * spreadR, 260);
        const ang = u.aimAngle + spreadAng;
        const endX = muzzleX + Math.cos(ang) * range;
        const endY = muzzleY + Math.sin(ang) * range;

        const wallHit = this.phys.raycast(muzzleX, muzzleY, endX, endY, false);
        let bestT = wallHit ? wallHit.t : 1.0;
        let hitX = wallHit ? wallHit.x : endX;
        let hitY = wallHit ? wallHit.y : endY;
        let hitUnit = null;
        let isHeadshot = false;

        for (const other of this.units) {
          if (!other.alive || !this.isEnemy(u, other)) continue;
          const head = other.getHeadPos();
          const hh = PhysicsWorld.rayCircle(muzzleX, muzzleY, endX, endY, head.x, head.y, TDP4_PHYS.HEAD_RADIUS);
          if (hh && hh.t < bestT) {
            bestT = hh.t; hitX = hh.x; hitY = hh.y; hitUnit = other; isHeadshot = true;
          }
          const bh = PhysicsWorld.rayAABB(muzzleX, muzzleY, endX, endY,
            other.x - other.halfW, other.y - other.halfH,
            other.x + other.halfW, other.y + other.halfH);
          if (bh && bh.t < bestT) {
            bestT = bh.t; hitX = bh.x; hitY = bh.y; hitUnit = other; isHeadshot = false;
          }
        }

        this.tracers.push({
          x1: muzzleX, y1: muzzleY, x2: hitX, y2: hitY,
          color: w.tracerColor,
          width: isLaser ? 3.2 : (w.kind === 'flame' ? 4.5 : 1.8),
          life: isLaser ? 95 : 65, maxLife: isLaser ? 95 : 65
        });

        if (hitUnit) {
          let dmg = w.minDmg + Math.random() * (w.maxDmg - w.minDmg);
          if (isHeadshot) dmg *= 1.6;
          this.applyDamage(hitUnit, Math.round(dmg), u, isHeadshot, hitX, hitY);
        } else if (wallHit && pel === 0) {
          for (let i = 0; i < 4; i++) {
            this.particles.push({
              x: hitX, y: hitY,
              vx: wallHit.nx * (40 + Math.random() * 60) + (Math.random() - 0.5) * 60,
              vy: wallHit.ny * (40 + Math.random() * 60) - Math.random() * 50,
              size: 1.8, color: isLaser ? w.tracerColor : '#fde047', life: 160, maxLife: 160
            });
          }
        }
      }
    } else {
      // Rocket or Grenade Launcher with safe wall-clamped spawn point
      const sp = this.phys.safeSpawnPoint(u.x + sh.x, u.y + sh.y, muzzleX, muzzleY, 4);
      this.projectiles.push({
        kind: w.kind,
        owner: u,
        x: sp.x,
        y: sp.y,
        prevX: sp.x,
        prevY: sp.y,
        vx: Math.cos(u.aimAngle) * w.projSpeed,
        vy: Math.sin(u.aimAngle) * w.projSpeed,
        gravity: w.gravity,
        fuse: w.kind === 'rocket' ? 4000 : 2200,
        splashRadius: w.splashRadius,
        minDmg: w.minDmg,
        maxDmg: w.maxDmg,
        sprite: w.projSprite,
        rot: u.aimAngle,
        bounces: 0,
      });
    }

    if (u.ammo[u.weaponIdx] <= 0) {
      this.startReload(u);
    }
  }

  applyDamage(victim, dmg, attacker, isHeadshot, hitX, hitY) {
    if (!victim.alive || victim.spawnProt > 0) return;
    victim.hp -= dmg;

    // Blood/hit particles
    for (let i = 0; i < 5; i++) {
      this.particles.push({
        x: hitX, y: hitY,
        vx: (Math.random() - 0.5) * 110,
        vy: -Math.random() * 80,
        size: 2.2, color: victim.race === 'race2' ? '#60a5fa' : '#dc2626',
        life: 240, maxLife: 240
      });
    }
    this.dmgNums.push({
      x: victim.x + (Math.random() - 0.5) * 10,
      y: victim.y - victim.halfH - 8,
      text: (isHeadshot ? '★' : '') + dmg,
      headshot: isHeadshot,
      life: 550, maxLife: 550
    });

    const dist = this.player ? Math.hypot(victim.x - this.player.x, victim.y - this.player.y) : 0;
    this.audio.play('snd_flesh_hit.mp3', 0.4, dist);

    if (victim.hp <= 0) {
      this.killUnit(victim, attacker, isHeadshot);
    }
  }

  killUnit(victim, attacker, isHeadshot) {
    victim.alive = false;
    victim.hp = 0;
    victim.deaths++;
    victim.respawnTimer = TDP4_PHYS.RESPAWN_MS;

    // Drop flag if carrying one!
    if (victim.carryingFlag) {
      const fl = this.flags.find(f => f.team === victim.carryingFlag);
      if (fl) {
        fl.carrierId = null;
        fl.state = 'dropped';
        fl.x = victim.x;
        fl.y = victim.y - 6;
        fl.vx = victim.vx * 0.4;
        fl.vy = -80;
        fl.dropTimer = 25000;
        this.audio.play('snd_flag_lost.mp3', 0.7);
      }
      victim.carryingFlag = null;
    }

    const suicide = !attacker || attacker === victim;
    if (!suicide) {
      attacker.kills++;
      const now = performance.now();
      if (now - attacker.lastKillTime < 4500) attacker.combo++;
      else attacker.combo = 1;
      attacker.lastKillTime = now;

      if (attacker.isPlayer) {
        let expGain = 25 + (isHeadshot ? 10 : 0);
        let coinGain = 35 + (isHeadshot ? 15 : 0);
        if (attacker.combo >= 2) {
          expGain += 15;
          coinGain += 20;
          const c = Math.min(10, attacker.combo);
          this.audio.play('snd_combo_' + c + '.mp3', 0.75);
        }
        this.profile.data.totalKills++;
        this.awardPlayer(expGain, coinGain);
      }

      if (this.mode === 'tdm') {
        if (attacker.team === 1) this.scoreRed++;
        else this.scoreBlue++;
        if (this.scoreRed >= 25 || this.scoreBlue >= 25) this.endMatch();
      } else if (this.mode === 'dm') {
        if (attacker.kills >= 20) this.endMatch();
      } else if (this.mode === 'gauntlet') {
        attacker.gauntletTier++;
        if (attacker.gauntletTier >= TDP4_GAUNTLET_IDS.length) {
          this.endMatch(attacker);
        } else {
          attacker.weaponIdx = attacker.gauntletTier;
          const gw = attacker.getWeapon();
          attacker.ammo[attacker.weaponIdx] = gw.maxAmmo;
          if (attacker.isPlayer) {
            this.rebuildWeaponSlotsBar();
            this.updateWeaponSlotsUI();
            this.showBanner('ГОНКА: ' + gw.name + '!');
            this.audio.play('snd_level_up.mp3', 0.7);
          }
        }
      }
    } else if (this.mode === 'gauntlet' && victim.gauntletTier > 0) {
      victim.gauntletTier--;
      victim.weaponIdx = victim.gauntletTier;
      if (victim.isPlayer) this.updateWeaponSlotsUI();
    }

    if (victim.isPlayer) {
      this.audio.play('snd_dead.mp3', 0.7);
      document.getElementById('respawnOverlay').classList.remove('hidden');
    } else {
      const dist = this.player ? Math.hypot(victim.x - this.player.x, victim.y - this.player.y) : 0;
      if (dist < 700) this.audio.playDeath(victim.race);
    }

    // Kill feed entry
    const kfText = suicide
      ? (victim.name + ' ☠️')
      : (attacker.name + (isHeadshot ? ' 🎯 ' : ' 🔫 ') + victim.name);
    this.addKillFeed(kfText);
  }

  addKillFeed(text) {
    this.killFeed.unshift({ text, t: performance.now() });
    if (this.killFeed.length > 4) this.killFeed.pop();
    const el = document.getElementById('killFeed');
    el.innerHTML = this.killFeed.map(k => '<div class="kf-item">' + k.text + '</div>').join('');
  }

  showBanner(text) {
    const el = document.getElementById('eventBanner');
    el.textContent = text;
    el.classList.remove('hidden');
    this.bannerTimer = 2600;
  }

  awardPlayer(expGain, coinGain) {
    const res = this.profile.addRewards(expGain, coinGain);
    this.matchRewards.exp += expGain;
    this.matchRewards.coins += coinGain;
    if (res.leveledUp) {
      this.matchRewards.leveledUp = true;
      this.matchRewards.newLevel = res.newLevel;
      const tier = getRankStarTier(res.newLevel);
      const lb = document.getElementById('levelUpBanner');
      if (lb) {
        lb.innerHTML = rankStarSVG(res.newLevel, 26) + ' <span>НОВИЙ РІВЕНЬ ' + res.newLevel + ' • ' + tier.name.toUpperCase() + '!</span>';
        lb.classList.remove('hidden');
        this.levelUpTimer = 3400;
      }
      this.audio.play('snd_level_up.mp3', 0.8);
    }
    this.refreshProfileUI();
  }

  explode(pr) {
    this.explosions.push({ x: pr.x, y: pr.y, radius: pr.splashRadius, life: 420, maxLife: 420 });
    const distP = this.player ? Math.hypot(pr.x - this.player.x, pr.y - this.player.y) : 0;
    this.audio.play(pr.kind === 'hand_grenade' ? 'snd_grenade_blow.mp3' : 'snd_explosion.mp3', 0.8, distP);
    if (distP < 360) this.renderer.addShake(Math.max(3, 12 * (1 - distP / 360)));

    for (const u of this.units) {
      if (!u.alive) continue;
      // Friendly fire disabled except self-damage
      if (u !== pr.owner && !this.isEnemy(pr.owner, u)) continue;
      const d = Math.hypot(u.x - pr.x, u.y - pr.y);
      if (d < pr.splashRadius) {
        const falloff = 1 - (d / pr.splashRadius) * 0.72;
        const dmg = Math.round((pr.minDmg + Math.random() * (pr.maxDmg - pr.minDmg)) * falloff);
        const selfScale = u === pr.owner ? 0.55 : 1.0;
        this.applyDamage(u, Math.round(dmg * selfScale), pr.owner, false, u.x, u.y);
      }
    }
  }

  loop(now, loopId) {
    if (!this.running) return;
    // Only the newest loop chain may run (prevents doubled speed if a second rAF chain is ever started)
    if (loopId !== undefined && loopId !== this.loopId) return;
    const rawDt = Math.min(0.1, (now - this.lastTime) / 1000);
    this.lastTime = now;
    this.frameTimes.push(rawDt * 1000);
    if (this.frameTimes.length > 120) this.frameTimes.shift();

    // Fixed 1/30 s physics accumulator
    this.acc += rawDt;
    const dt = TDP4_PHYS.DT;
    let steps = 0;
    while (this.acc >= dt && steps < 4) {
      this.stepPhysics(dt);
      this.acc -= dt;
      steps++;
    }

    this.updatePlayerAim();
    this.renderer.render(this, this.acc / dt);
    this.updateHud();

    // FPS counter
    this.fpsFrames++;
    if (now - this.fpsLast >= 500) {
      this.fps = Math.round(this.fpsFrames * 1000 / (now - this.fpsLast));
      this.fpsFrames = 0;
      this.fpsLast = now;
    }

    requestAnimationFrame((t) => this.loop(t, loopId));
  }

  stepPhysics(dt) {
    const dtMs = dt * 1000;
    this.simTimeMs = (this.simTimeMs || 0) + dtMs;

    // Snapshot previous positions BEFORE this fixed 1/30 s physics step for silky 120Hz interpolation
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      u.prevX = u.x;
      u.prevY = u.y;
      u.prevAimAngle = u.aimAngle;
    }
    for (let i = 0; i < this.projectiles.length; i++) {
      const pr = this.projectiles[i];
      pr.prevX = pr.x;
      pr.prevY = pr.y;
    }
    for (let i = 0; i < this.flags.length; i++) {
      const fl = this.flags[i];
      fl.prevX = fl.x;
      fl.prevY = fl.y;
    }

    // Match timer
    if (!this.matchEnded) {
      this.matchTimeLeft = Math.max(0, this.matchTimeLeft - dt);
      if (this.matchTimeLeft <= 0) this.endMatch();
    }

    if (this.bannerTimer > 0) {
      this.bannerTimer -= dtMs;
      if (this.bannerTimer <= 0) document.getElementById('eventBanner').classList.add('hidden');
    }
    if (this.levelUpTimer > 0) {
      this.levelUpTimer -= dtMs;
      if (this.levelUpTimer <= 0) document.getElementById('levelUpBanner').classList.add('hidden');
    }

    // Update units
    for (const u of this.units) {
      if (!u.alive) {
        u.respawnTimer -= dtMs;
        if (u.isPlayer) {
          document.getElementById('respawnTimer').textContent = 'Відродження через ' + Math.max(0, u.respawnTimer / 1000).toFixed(1) + ' с...';
        }
        if (u.respawnTimer <= 0) {
          this.spawnUnit(u);
          if (u.isPlayer) document.getElementById('respawnOverlay').classList.add('hidden');
        }
        continue;
      }

      if (u.spawnProt > 0) u.spawnProt = Math.max(0, u.spawnProt - dtMs);
      if (u.fireCd > 0) u.fireCd = Math.max(0, u.fireCd - dtMs);
      if (u.muzzleTimer > 0) u.muzzleTimer = Math.max(0, u.muzzleTimer - dt);
      if (u.jumpCd > 0) u.jumpCd = Math.max(0, u.jumpCd - dtMs);
      if (u.reloading) {
        u.reloadTimer -= dtMs;
        if (u.reloadTimer <= 0) {
          u.reloading = false;
          u.ammo[u.weaponIdx] = u.getWeapon().maxAmmo;
        }
      }

      let moveDir = 0;
      let wantFire = false;
      let wantCrawl = false;
      let wantCrouch = false;

      if (u.isPlayer) {
        // Combine keyboard + crisp left touch joystick (12% deadzone)
        if (this.keys['KeyA'] || this.keys['ArrowLeft']) moveDir -= 1;
        if (this.keys['KeyD'] || this.keys['ArrowRight']) moveDir += 1;
        if (Math.abs(this.touch.moveX) > 0.12) moveDir = this.touch.moveX;

        const keyDown = !!(this.keys['KeyS'] || this.keys['ArrowDown']);
        const keyCrawl = !!(this.keys['KeyC'] || this.keys['ControlLeft']);
        // v2.4: pulling the left joystick clearly DOWN = prone/crawl (matches the lying-soldier icon at the bottom)
        const stickDown = this.touch.moveY > 0.50;
        if (!stickDown && this.touch.moveY < 0.35) { this.proneStickReleased = false; this.proneStickLatched = false; }
        if (stickDown && !this.proneStickReleased) this.proneStickLatched = true;
        const stickProne = this.proneStickLatched && !this.proneStickReleased && this.touch.moveY > 0.35;
        wantCrawl = keyCrawl || !!this.touch.proneToggle || stickProne;
        wantCrouch = !wantCrawl && (keyDown || this.touch.crouchToggle);

        // Aiming: right twin-stick > desktop mouse > left joystick auto-facing!
        if (this.touch.aimActive) {
          u.aimAngle = Math.atan2(this.touch.aimY, this.touch.aimX);
        } else if (this.mouse.active) {
          this.updatePlayerAim();
        } else if (performance.now() - (this.touch.lastTouchAimMs || 0) < 2500) {
          // Preserve direct touch-aimed direction briefly after finger lift so Fire shoots straight there
        } else if (Math.abs(this.touch.moveX) > 0.15) {
          // Left joystick auto-facing & aiming when right stick is not held
          const dir = this.touch.moveX > 0 ? 1 : -1;
          const tiltY = this.touch.moveY < -0.22 ? Math.max(-0.45, this.touch.moveY * 0.55) : 0;
          u.aimAngle = Math.atan2(tiltY, dir);
        } else if (Math.abs(moveDir) > 0.15) {
          u.aimAngle = moveDir > 0 ? 0 : Math.PI;
        }
        wantFire = this.touch.firing || this.mouse.down;
      } else {
        const ai = this.stepBotAI(u, dt);
        moveDir = ai.moveDir;
        wantFire = ai.fire;
        wantCrawl = !!ai.crawl;
        wantCrouch = !!ai.crouch;
      }

      // Smart Low-Ceiling Clearance: keep crawling/crouching if insufficient headroom above!
      const prevHalfH = u.halfH;
      const feetY = u.y + prevHalfH;
      let nextCrawl = wantCrawl;
      let nextCrouch = !nextCrawl && wantCrouch;
      if (!nextCrawl && !this.phys.hasHeadroom(u.x, feetY, 13, u.halfW)) {
        nextCrawl = true;
        nextCrouch = false;
      } else if (!nextCrawl && !nextCrouch && !this.phys.hasHeadroom(u.x, feetY, 17, u.halfW)) {
        nextCrouch = true;
      }
      u.crawling = nextCrawl;
      u.crouching = nextCrouch;
      // Keep feet glued to the floor when changing stance height on ground
      if (u.onGround && u.halfH !== prevHalfH) {
        u.y += (prevHalfH - u.halfH);
      }

      u.facing = Math.cos(u.aimAngle) >= 0 ? 1 : -1;

      // Movement speeds (NO penalty when carrying flag!)
      const maxSpd = u.crawling ? TDP4_PHYS.CRAWL_SPEED : (u.crouching ? TDP4_PHYS.CROUCH_SPEED : TDP4_PHYS.WALK_SPEED);      const md = Math.max(-1, Math.min(1, moveDir));
      const targetVx = md * maxSpd;
      const hasInput = Math.abs(md) > 0.05;
      if (u.onGround) {
        const reversing = hasInput && Math.sign(targetVx) !== Math.sign(u.vx) && Math.abs(u.vx) > 1;
        const t = (!hasInput || reversing) ? TDP4_PHYS.GROUND_DECEL_TIME : TDP4_PHYS.GROUND_ACCEL_TIME;
        const rate = (hasInput ? maxSpd : Math.max(Math.abs(u.vx), TDP4_PHYS.CRAWL_SPEED)) / t;
        const dv = rate * dt;
        if (u.vx < targetVx) u.vx = Math.min(targetVx, u.vx + dv);
        else u.vx = Math.max(targetVx, u.vx - dv);
      } else if (hasInput) {
        const rate = maxSpd / TDP4_PHYS.AIR_ACCEL_TIME;
        const dv = rate * dt;
        if (u.vx < targetVx) u.vx = Math.min(targetVx, u.vx + dv);
        else u.vx = Math.max(targetVx, u.vx - dv);
      } else {
        // Clean air control: no runaway drift without horizontal input
        u.vx *= TDP4_PHYS.AIR_DRAG;
      }
      if (Math.abs(u.vx) < 1.5 && !hasInput) u.vx = 0;

      // Variable jump height: releasing jump early while rising cuts the jump
      if (u.isPlayer && u.jumping && !this.jumpHeld && u.vy < 0 && !u.jumpCutDone) {
        u.vy *= TDP4_PHYS.JUMP_CUT;
        u.jumpCutDone = true;
      }

      // Gravity (stronger base + faster fall) & integrate
      const g = TDP4_PHYS.PLAYER_GRAVITY * (u.vy > 0 ? TDP4_PHYS.FALL_MULT : 1);
      u.vy += g * dt;
      if (u.vy > 1100) u.vy = 1100;
      const xBefore = u.x;
      const wantDx = u.vx * dt;
      u.x += wantDx;
      u.y += u.vy * dt;

      const wasOnGround = u.onGround;
      const isIdle = Math.abs(moveDir) < 0.05 && Math.abs(u.vx) < 10 && wasOnGround;
      const res = this.phys.resolveBody(u, u.halfW, u.halfH, 0, isIdle);
      let grounded = res.grounded;

      // Auto step-up: grounded & trying to move horizontally but blocked by a low step / ramp lip
      const stepDir = hasInput ? Math.sign(md) : (Math.abs(wantDx) > 0.05 ? Math.sign(wantDx) : 0);
      if (stepDir !== 0 && (wasOnGround || grounded) && u.vy >= -1) {
        const progressed = (u.x - xBefore) * stepDir;
        if (res.hitWall || progressed < Math.abs(wantDx) * 0.6) {
          const savedVx = u.vx;
          if (this.phys.tryStepUp(u, u.halfW, u.halfH, stepDir, wantDx, TDP4_PHYS.STEP_UP_HEIGHT)) {
            grounded = true;
            u.vx = savedVx;
            u.steppedUp = true;
          }
        }
      }

      // Slope ground-snapping: keep walking characters firmly planted on downward ramps!
      if (!grounded && wasOnGround && u.vy >= 0) {
        grounded = this.phys.snapToGround(u, u.halfW, u.halfH, TDP4_PHYS.SLOPE_SNAP_DOWN);
      }
      u.onGround = grounded;
      if (grounded) u.jumping = false;
      u.coyoteTimer = grounded ? 60 : Math.max(0, u.coyoteTimer - dtMs);

      // Out-of-bounds pit kill
      if (u.y > this.map.height + 120) {
        this.killUnit(u, u, false);
        continue;
      }

      // Animation stance & frame — leg cycle driven by ACTUAL horizontal displacement (no skating)
      const actualDx = u.x - xBefore;
      u.blocked = hasInput && Math.abs(actualDx) < 0.35;
      const moving = Math.abs(actualDx) >= 0.35 && Math.abs(u.vx) > 8;
      if (!u.onGround) u.stance = 'jump';
      else if (u.crawling) u.stance = moving ? 'crawlwalk' : 'crawl';
      else if (u.crouching) u.stance = moving ? 'crouchwalk' : 'crouch';
      else u.stance = moving ? 'walk' : 'stay';

      if (moving) {
        const strideRate = u.crawling ? 0.085 : u.crouching ? 0.075 : 0.062;
        u.animFrame += Math.abs(actualDx) * strideRate;
      } else if (u.onGround) {
        u.animFrame = 0;
      }

      if (wantFire) this.fireWeapon(u);
    }

    // Soft unit-vs-unit horizontal separation so units never stack / phase through each other
    {
      const alive = this.units.filter(q => q.alive);
      for (let i = 0; i < alive.length; i++) {
        for (let j = i + 1; j < alive.length; j++) {
          const a = alive[i], b = alive[j];
          if (Math.abs(a.y - b.y) > (a.halfH + b.halfH) * 0.8) continue;
          let dx = b.x - a.x;
          const minD = TDP4_PHYS.UNIT_SEPARATION;
          if (Math.abs(dx) >= minD) continue;
          if (Math.abs(dx) < 0.01) dx = (i % 2 ? 1 : -1) * 0.01;
          const push = (minD - Math.abs(dx)) * 0.5 * Math.sign(dx);
          const aOld = a.x, bOld = b.x;
          const sgn = Math.sign(push);
          const full = (minD - Math.abs(dx)) * sgn;
          a.x -= push; b.x += push;
          const aBad = !this.phys.boxFits(a.x, a.y, a.halfW, a.halfH);
          const bBad = !this.phys.boxFits(b.x, b.y, b.halfW, b.halfH);
          if (aBad) a.x = aOld;
          if (bBad) b.x = bOld;
          // If one side is against a wall, push the other unit the full distance instead
          if (aBad && !bBad) { const t = bOld + full; if (this.phys.boxFits(t, b.y, b.halfW, b.halfH)) b.x = t; }
          if (bBad && !aBad) { const t = aOld - full; if (this.phys.boxFits(t, a.y, a.halfW, a.halfH)) a.x = t; }
        }
      }
    }

    // Update Map Items
    for (const item of this.items) {
      if (!item.active) {
        item.respawnTimer -= dtMs;
        if (item.respawnTimer <= 0) item.active = true;
        continue;
      }
      for (const u of this.units) {
        if (!u.alive) continue;
        if (Math.hypot(u.x - item.x, u.y - item.y) < 24) {
          if (item.kind === 'medkit' && u.hp < u.maxHp) {
            u.hp = Math.min(u.maxHp, u.hp + 45);
            item.active = false;
            item.respawnTimer = TDP4_PHYS.ITEM_RESPAWN_MS;
            if (u.isPlayer) this.audio.play('snd_item_picked.mp3', 0.65);
            break;
          } else if (item.kind === 'grenade' && u.grenades < 5) {
            u.grenades = Math.min(5, u.grenades + 2);
            item.active = false;
            item.respawnTimer = TDP4_PHYS.ITEM_RESPAWN_MS;
            if (u.isPlayer) this.audio.play('snd_item_picked.mp3', 0.65);
            break;
          }
        }
      }
    }

    // Update CTF Flags (exact 10x25 physics, 40px LoS pickup, 98x98 delivery zone!)
    if (this.mode === 'ctf') {
      this.stepFlags(dt, dtMs);
    }

    // Update Projectiles with Continuous Swept CCD Collision (0 wall tunneling!)
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      pr.fuse -= dtMs;
      if (pr.gravity) pr.vy += TDP4_PHYS.GRAVITY * dt;
      pr.rot += (pr.vx >= 0 ? 1 : -1) * dt * 8;

      const bounce = pr.kind === 'hand_grenade' ? 0.55 : (pr.kind === 'grenade_launcher' ? 0.40 : 0);
      const col = this.phys.moveProjectileSwept(pr, dt, 4, bounce, 0.75);
      if (col.hitAny) pr.bounces += col.hitCount;

      if (pr.kind === 'rocket') {
        this.particles.push({
          x: pr.x, y: pr.y, vx: (Math.random() - 0.5) * 18, vy: (Math.random() - 0.5) * 18,
          size: 3, color: 'rgba(203,213,225,0.65)', life: 220, maxLife: 220
        });
      }

      // Direct unit hit for rockets & 6G30
      let directHit = false;
      if (pr.kind !== 'hand_grenade') {
        for (const u of this.units) {
          if (!u.alive || u === pr.owner || !this.isEnemy(pr.owner, u)) continue;
          if (Math.abs(u.x - pr.x) < u.halfW + 6 && Math.abs(u.y - pr.y) < u.halfH + 6) {
            directHit = true;
            break;
          }
        }
      }

      const shouldExplode = directHit
        || pr.fuse <= 0
        || (pr.kind === 'rocket' && col.hitAny)
        || (pr.kind === 'grenade_launcher' && pr.bounces >= 2);

      if (shouldExplode) {
        this.explode(pr);
        this.projectiles.splice(i, 1);
      }
    }

    // Decay tracers, particles, explosions, dmgNums
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      this.tracers[i].life -= dtMs;
      if (this.tracers[i].life <= 0) this.tracers.splice(i, 1);
    }
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.vy += 120 * dt;
      pt.life -= dtMs;
      if (pt.life <= 0) this.particles.splice(i, 1);
    }
    for (let i = this.explosions.length - 1; i >= 0; i--) {
      this.explosions[i].life -= dtMs;
      if (this.explosions[i].life <= 0) this.explosions.splice(i, 1);
    }
    for (let i = this.dmgNums.length - 1; i >= 0; i--) {
      this.dmgNums[i].y -= 24 * dt;
      this.dmgNums[i].life -= dtMs;
      if (this.dmgNums[i].life <= 0) this.dmgNums.splice(i, 1);
    }
  }

  stepFlags(dt, dtMs) {
    for (const fl of this.flags) {
      if (fl.carrierId) {
        const carrier = this.units.find(u => u.id === fl.carrierId);
        if (!carrier || !carrier.alive) {
          fl.carrierId = null;
          fl.state = 'dropped';
          fl.dropTimer = 25000;
        } else {
          fl.x = carrier.x;
          fl.y = carrier.y;
          // Check delivery at carrier's own baseZone (98x98)
          const ownFlag = this.flags.find(f => f.team === carrier.team);
          if (ownFlag && ownFlag.state === 'home') {
            const bz = ownFlag.baseZone;
            if (Math.abs(carrier.x - bz.x) <= bz.halfW && Math.abs(carrier.y - bz.y) <= bz.halfH) {
              // DELIVERED!
              if (carrier.team === 1) {
                this.scoreRed++;
                this.audio.play('snd_flag_delivered_red.mp3', 0.85);
                this.showBanner('🚩 ЧЕРВОНІ ДОСТАВИЛИ ПРАПОР!');
              } else {
                this.scoreBlue++;
                this.audio.play('snd_flag_delivered_blue.mp3', 0.85);
                this.showBanner('🚩 СИНІ ДОСТАВИЛИ ПРАПОР!');
              }
              carrier.carryingFlag = null;
              fl.carrierId = null;
              fl.state = 'home';
              fl.x = fl.homeX; fl.y = fl.homeY; fl.prevX = fl.homeX; fl.prevY = fl.homeY; fl.vx = 0; fl.vy = 0;
              if (this.scoreRed >= 3 || this.scoreBlue >= 3) this.endMatch();
            }
          }
        }
      } else {
        if (fl.state === 'dropped') {
          fl.vy += TDP4_PHYS.GRAVITY * dt;
          fl.x += fl.vx * dt;
          fl.y += fl.vy * dt;
          const wasFalling = fl.vy > 0;
          this.phys.resolveBody(fl, TDP4_PHYS.FLAG_W * 0.5, TDP4_PHYS.FLAG_H * 0.5, 0.15);
          // Landed: stand the pole on the visible floor/platform (collision bottom is flag.y + 12.5)
          const restBottom = fl.y + TDP4_PHYS.FLAG_H * 0.5;
          const restFla = this.phys.findGroundY(fl.x, restBottom - 3);
          const resting = restFla !== null && Math.abs(restFla - restBottom) < 1.5 && Math.abs(fl.vy) < 40;
          if (resting) {
            const flaBottom = fl.y + TDP4_PHYS.FLAG_H * 0.5;
            let vis = this.visualGroundY(fl.x, flaBottom - 2);
            // Reuse the seated pickup surface when the flag lands beside a pickup on the same surface
            for (const it of this.items) {
              if (Math.abs(it.x - fl.x) <= 24 && it.groundY >= flaBottom - 1 && it.groundY - flaBottom <= 26) {
                vis = Math.max(vis === null ? -1e9 : vis, it.groundY);
              }
            }
            fl.drawDrop = 0;
            if (vis !== null && vis > flaBottom + 1 && vis - flaBottom <= 26) {
              fl.drawDrop = vis - flaBottom; // render pole bottom on the visible surface
            }
          }
          fl.vx *= 0.92;
          fl.dropTimer -= dtMs;
          // Auto-return if out of bounds or timeout
          if (fl.dropTimer <= 0 || fl.y > this.map.height + 40) {
            fl.state = 'home';
            fl.x = fl.homeX; fl.y = fl.homeY; fl.prevX = fl.homeX; fl.prevY = fl.homeY; fl.vx = 0; fl.vy = 0;
            this.audio.play('snd_flag_returned.mp3', 0.75);
          }
        }
        // Check pickup / return within 40px + Line of Sight!
        for (const u of this.units) {
          if (!u.alive) continue;
          const dist = Math.hypot(u.x - fl.x, u.y - fl.y);
          if (dist <= TDP4_PHYS.FLAG_PICKUP_DIST && this.phys.hasLineOfSight(u.x, u.y - 8, fl.x, fl.y - 6)) {
            if (u.team !== fl.team && !u.carryingFlag) {
              // Enemy picks up flag!
              fl.carrierId = u.id;
              fl.state = 'carried';
              u.carryingFlag = fl.team;
              if (u.team === 1) {
                this.audio.play('snd_flag_captured_red.mp3', 0.8);
                this.showBanner('🏴 ЧЕРВОНІ ЗАХОПИЛИ СИНІЙ ПРАПОР!');
              } else {
                this.audio.play('snd_flag_captured_blue.mp3', 0.8);
                this.showBanner('🏴 СИНІ ЗАХОПИЛИ ЧЕРВОНИЙ ПРАПОР!');
              }
              break;
            } else if (u.team === fl.team && fl.state === 'dropped') {
              // Teammate returns dropped flag!
              fl.state = 'home';
              fl.x = fl.homeX; fl.y = fl.homeY; fl.prevX = fl.homeX; fl.prevY = fl.homeY; fl.vx = 0; fl.vy = 0;
              this.audio.play('snd_flag_returned.mp3', 0.8);
              this.showBanner('↩️ ПРАПОР ПОВЕРНУТО НА БАЗУ!');
              break;
            }
          }
        }
      }
    }
  }

  stepBotAI(u, dt) {
    const dtMs = dt * 1000;
    u.aiThinkTimer -= dtMs;
    u.aiJumpCd = Math.max(0, u.aiJumpCd - dtMs);
    u.aiCrawlTimer = Math.max(0, u.aiCrawlTimer - dtMs);
    u.aiCrouchTimer = Math.max(0, u.aiCrouchTimer - dtMs);
    u.aiDetourTimer = Math.max(0, u.aiDetourTimer - dtMs);
    u.aiGrenadeCd = Math.max(0, (u.aiGrenadeCd || 0) - dtMs);
    u.aiStrafeTimer = Math.max(0, (u.aiStrafeTimer || 0) - dtMs);
    u.aiWaypointTimer = Math.max(0, (u.aiWaypointTimer || 0) - dtMs);
    u.aiTacticMs = (u.aiTacticMs || 0) - dtMs;

    if (!u.aiStyle) {
      const styles = ['push', 'defend', 'peek', 'flank'];
      const idx = Math.max(0, this.units.indexOf(u));
      u.aiStyle = styles[idx % styles.length];
    }

    // Find closest visible enemy + closest overall enemy + cluster count for smart grenades
    let targetEnemy = null;
    let bestEnemyDist = 600;
    let nearestEnemy = null;
    let nearestDist = 9999;
    let enemyClusterNearTarget = 0;
    for (const other of this.units) {
      if (!other.alive || !this.isEnemy(u, other)) continue;
      const d = Math.hypot(other.x - u.x, other.y - u.y);
      if (d < nearestDist) { nearestDist = d; nearestEnemy = other; }
      if (d < bestEnemyDist && this.phys.hasLineOfSight(u.x, u.y - 6, other.x, other.y - 6)) {
        bestEnemyDist = d;
        targetEnemy = other;
      }
    }
    if (targetEnemy) {
      for (const other of this.units) {
        if (!other.alive || !this.isEnemy(u, other) || other === targetEnemy) continue;
        if (Math.hypot(other.x - targetEnemy.x, other.y - targetEnemy.y) < 130) enemyClusterNearTarget++;
      }
    }

    // 1. Tactical Teamplay & Goal Selection (evaluated every 0.35-0.55 s — cheap CPU)
    const reachedGoal = Math.abs((u.aiGoalX || u.x) - u.x) < 70;
    if (u.aiThinkTimer <= 0 || reachedGoal) {
      u.aiThinkTimer = 380 + Math.random() * 170;

      // Priority A: Smart retreat & medkit pickup when HP < 48% (unless carrying flag)
      let pickedMedkit = false;
      if (u.hp < u.maxHp * 0.48 && !u.carryingFlag) {
        let bestMed = null, bestMedD = 760;
        for (const it of this.items) {
          if (!it.active || it.kind !== 'medkit') continue;
          const d = Math.hypot(it.x - u.x, it.y - u.y);
          if (d < bestMedD) { bestMedD = d; bestMed = it; }
        }
        if (bestMed) {
          u.aiGoalX = bestMed.x;
          u.aiGoalY = bestMed.y;
          pickedMedkit = true;
        }
      }

      if (!pickedMedkit) {
        if (this.mode === 'ctf' && this.flags.length === 2) {
          const enemyFlag = this.flags.find(f => f.team !== u.team);
          const ownFlag = this.flags.find(f => f.team === u.team);
          const friendlyCarrier = this.units.find(x => x.alive && x.team === u.team && x.carryingFlag);

          // Determine if this bot is among the 2 nearest allies to our stolen flag
          let isInterceptor = false;
          if (ownFlag.state !== 'home') {
            const mates = this.units.filter(x => x.alive && !x.isPlayer && x.team === u.team && !x.carryingFlag);
            mates.sort((a, b) => Math.hypot(a.x - ownFlag.x, a.y - ownFlag.y) - Math.hypot(b.x - ownFlag.x, b.y - ownFlag.y));
            const rank = mates.indexOf(u);
            isInterceptor = rank >= 0 && rank < 2;
          }

          // Determine if this bot is nearest ally to escort our flag carrier
          let isEscort = false;
          if (friendlyCarrier && friendlyCarrier !== u) {
            const mates = this.units.filter(x => x.alive && !x.isPlayer && x.team === u.team && x !== friendlyCarrier);
            mates.sort((a, b) => Math.hypot(a.x - friendlyCarrier.x, a.y - friendlyCarrier.y) - Math.hypot(b.x - friendlyCarrier.x, b.y - friendlyCarrier.y));
            isEscort = mates[0] === u;
          }

          if (u.carryingFlag) {
            u.aiGoalX = ownFlag.homeX;
            u.aiGoalY = ownFlag.homeY;
          } else if (isInterceptor) {
            // Nearest 1-2 defenders intercept enemy flag carrier or recover dropped flag
            u.aiGoalX = ownFlag.x;
            u.aiGoalY = ownFlag.y;
          } else if (isEscort) {
            // Nearest ally escorts friendly flag carrier back to base
            u.aiGoalX = friendlyCarrier.x + (ownFlag.homeX > friendlyCarrier.x ? 80 : -80);
            u.aiGoalY = friendlyCarrier.y;
          } else if (u.aiStyle === 'defend') {
            // Guard own flag zone with active patrol around base
            const patrolOff = (Math.floor(performance.now() / 3200 + (u.id.charCodeAt(4) || 0)) % 2 === 0) ? 160 : -110;
            u.aiGoalX = Math.max(220, Math.min(this.map.width - 220, ownFlag.homeX + (u.team === 1 ? patrolOff : -patrolOff)));
            u.aiGoalY = ownFlag.homeY;
          } else if (u.aiStyle === 'peek') {
            // Hold mid cover / push opportunistically
            const midSectors = [1320, 1780, 2060, 2420];
            if (!u.aiGoalX || reachedGoal || u.aiWaypointTimer <= 0) {
              u.aiGoalX = midSectors[Math.floor(Math.random() * midSectors.length)];
              u.aiGoalY = this.map.height * 0.55;
              u.aiWaypointTimer = 4200 + Math.random() * 2000;
            }
          } else {
            // Flankers & pushers advance aggressively for the enemy flag
            u.aiGoalX = enemyFlag.x;
            u.aiGoalY = enemyFlag.y;
          }
        } else {
          // TDM / DM / Gauntlet: traverse full-map sectors & hunt enemies
          const sectors = [380, 920, 1520, 2120, 2760, 3300];
          if (nearestEnemy && nearestDist < 720 && u.aiWaypointTimer <= 0) {
            u.aiGoalX = nearestEnemy.x;
            u.aiGoalY = nearestEnemy.y;
          } else if (reachedGoal || u.aiWaypointTimer <= 0 || !u.aiGoalX) {
            const farSectors = sectors.filter(sx => Math.abs(sx - u.x) > 550);
            const pick = farSectors.length ? farSectors[Math.floor(Math.random() * farSectors.length)] : sectors[Math.floor(Math.random() * sectors.length)];
            u.aiGoalX = pick;
            u.aiGoalY = this.map.height * 0.55;
            u.aiWaypointTimer = 4800 + Math.random() * 2200;
          }
        }
      }
    }

    const dxGoal = (u.aiGoalX || u.x) - u.x;
    let moveDir = Math.abs(dxGoal) > 22 ? Math.sign(dxGoal) : 0;
    // Vertical-tier alignment: if directly above/below goal on a multi-tier map (Hangar/SpaceLab/Arena),
    // walk toward the side balconies/ramps instead of standing still under/over the flag!
    const _ef = this.flags && this.flags.find(f => f.team !== u.team && f.state !== 'carried');
    const _goalY = targetEnemy ? targetEnemy.y : (_ef ? _ef.y : u.y);
    if (moveDir === 0 && Math.abs(_goalY - u.y) > 55) {
      if (!u.aiVertDir || Math.random() < 0.02) {
        u.aiVertDir = (u.x < this.map.width * 0.5) ? -1 : 1;
      }
      moveDir = u.aiVertDir;
    }

    // Active detour override (when backing up for a jump run-up or leaving a dead-end wall)
    if (u.aiDetourTimer > 0 && u.aiDetourDir) {
      moveDir = u.aiDetourDir;
    }

    const feetY = u.y + u.halfH;
    let crawl = u.aiCrawlTimer > 0;
    let crouch = false;

    // 2. Per-Map Navigation Waypoints, Jump Zones & Crawl Zones (eliminates stuck spots on Corridor 1 & 2!)
    const mapId = this.cfg.map;
    if (mapId === 'corridor' && moveDir !== 0 && u.onGround) {
      // Corridor 1: Central hanging wall crawl zone (x=1393..1420, bottom y=345)
      if (feetY > 350 && u.x > 1340 && u.x < 1450) {
        crawl = true;
        u.aiCrawlTimer = Math.max(u.aiCrawlTimer, 800);
      }
      // Corridor 1: Jump up onto Red flag 2nd tier (x=643, y=298) when approaching from left
      if (!crawl && moveDir > 0 && u.x > 540 && u.x < 636 && feetY > 312 && u.aiJumpCd <= 0 && u.jumpCd <= 0) {
        this.tryJump(u);
        u.aiJumpCd = 620;
      }
      // Corridor 1: Jump over crates at x=816..876 (Red platform) & x=2289..2392 (mid)
      if (!crawl && u.aiJumpCd <= 0 && u.jumpCd <= 0) {
        if ((moveDir > 0 && u.x > 785 && u.x < 822 && feetY > 280) ||
            (moveDir < 0 && u.x > 874 && u.x < 912 && feetY > 280) ||
            (moveDir > 0 && u.x > 2255 && u.x < 2294 && feetY > 350) ||
            (moveDir < 0 && u.x > 2388 && u.x < 2428 && feetY > 350)) {
          this.tryJump(u);
          u.aiJumpCd = 620;
        }
      }
    } else if (mapId === 'corridor2' && moveDir !== 0 && u.onGround) {
      // Corridor 2: Upper-left vent/step at x=623 (y=371.6 above y=415)
      if (!crawl && moveDir > 0 && u.x > 572 && u.x < 626 && feetY > 385 && feetY < 435 && u.aiJumpCd <= 0 && u.jumpCd <= 0) {
        this.tryJump(u);
        u.aiJumpCd = 620;
      }
      // Corridor 2: Upper-right vent/step at x=3092 (y=370.9 above y=414.5)
      if (!crawl && moveDir < 0 && u.x > 3090 && u.x < 3145 && feetY > 385 && feetY < 435 && u.aiJumpCd <= 0 && u.jumpCd <= 0) {
        this.tryJump(u);
        u.aiJumpCd = 620;
      }
      // Corridor 2: Central pillar on lower deck (x=1810..1905, top y=473.7 above y=569 — full 114px jump clears it!)
      if (!crawl && feetY > 540 && u.aiJumpCd <= 0 && u.jumpCd <= 0) {
        if ((moveDir > 0 && u.x > 1762 && u.x < 1810) || (moveDir < 0 && u.x > 1905 && u.x < 1952)) {
          this.tryJump(u);
          u.aiJumpCd = 680;
        }
      }
      // Corridor 2: Lower-floor crates at x=725..816, x=968..1153, x=2565..2750, x=2898..2990
      if (!crawl && feetY > 575 && u.aiJumpCd <= 0 && u.jumpCd <= 0) {
        if ((moveDir > 0 && ((u.x > 692 && u.x < 728) || (u.x > 935 && u.x < 972) || (u.x > 2530 && u.x < 2568) || (u.x > 2862 && u.x < 2900))) ||
            (moveDir < 0 && ((u.x > 814 && u.x < 850) || (u.x > 1150 && u.x < 1188) || (u.x > 2748 && u.x < 2786) || (u.x > 2988 && u.x < 3025)))) {
          this.tryJump(u);
          u.aiJumpCd = 620;
        }
      }
    } else if (mapId === 'hangar' && moveDir !== 0 && u.onGround) {
      // Hangar (1136x862): vertical 4-tier yellow steel crane/gantry arena!
      const goalY = (targetEnemy ? targetEnemy.y : ((this.flags && this.flags.find(f => f.team !== u.team && f.state !== 'carried')) ? this.flags.find(f => f.team !== u.team && f.state !== 'carried').y : 320));
      const wantUp = goalY < feetY - 55;
      if (!crawl && u.aiJumpCd <= 0 && u.jumpCd <= 0) {
        // Pit -> gantry bases (x=286..411, x=718..844)
        if (feetY > 755 && ((moveDir < 0 && u.x < 455 && u.x > 395) || (moveDir > 0 && u.x > 675 && u.x < 735))) {
          this.tryJump(u); u.aiJumpCd = 580;
        }
        // Gantry bases -> low side balconies (x<185, x>936)
        else if (feetY > 690 && feetY <= 755 && wantUp && ((moveDir < 0 && u.x < 325 && u.x > 240) || (moveDir > 0 && u.x > 800 && u.x < 890))) {
          this.tryJump(u); u.aiJumpCd = 580;
        }
        // Low side balconies -> lower sloped yellow gantry (y=550 left .. y=499 right)
        else if (feetY > 590 && feetY <= 645 && ((moveDir > 0 && u.x > 135 && u.x < 205) || (moveDir < 0 && u.x > 920 && u.x < 995))) {
          this.tryJump(u); u.aiJumpCd = 580;
        }
        // Lower sloped yellow gantry -> mid side balconies (easier from right end y=499 -> 437)
        else if (feetY > 480 && feetY <= 575 && wantUp && ((moveDir > 0 && u.x > 775 && u.x < 855) || (moveDir < 0 && u.x > 265 && u.x < 335))) {
          this.tryJump(u); u.aiJumpCd = 580;
        }
        // Mid side balconies -> UPPER yellow steel gantry bridge (y=325)!
        else if (feetY > 395 && feetY <= 460 && ((moveDir > 0 && u.x > 130 && u.x < 210) || (moveDir < 0 && u.x > 910 && u.x < 995))) {
          this.tryJump(u); u.aiJumpCd = 580;
        }
        // Upper yellow gantry -> high balconies
        else if (feetY > 300 && feetY <= 355 && wantUp && ((moveDir < 0 && u.x > 255 && u.x < 315) || (moveDir > 0 && u.x > 805 && u.x < 865))) {
          this.tryJump(u); u.aiJumpCd = 580;
        }
      }
    } else if (mapId === 'space_lab3' && moveDir !== 0 && u.onGround) {
      // Space Lab (2527x1079): underground tunnel + surface dome & tower
      // Dome wing catwalks (left x=730..900, right x=1315..1495): walk off the open outer end if blocked by dome wall!
      if (feetY < 455 && u.x > 730 && u.x < 905 && moveDir > 0) {
        u.aiDetourDir = -1; u.aiDetourTimer = Math.max(u.aiDetourTimer, 1400); moveDir = -1;
      } else if (feetY < 455 && u.x > 1305 && u.x < 1495 && moveDir < 0) {
        u.aiDetourDir = 1; u.aiDetourTimer = Math.max(u.aiDetourTimer, 1400); moveDir = 1;
      }
      if (!crawl && u.aiJumpCd <= 0 && u.jumpCd <= 0) {
        // Tunnel low barriers & catwalk climb jumps
        if (feetY > 820 && ((u.x > 540 && u.x < 860) || (u.x > 1500 && u.x < 1820) || (u.x > 1180 && u.x < 1500))) {
          this.tryJump(u); u.aiJumpCd = 600;
        }
        // Surface dome lips & right control tower steps
        else if (feetY > 460 && feetY <= 660 && ((u.x > 750 && u.x < 880) || (u.x > 1380 && u.x < 1520) || (u.x > 1780 && u.x < 1940))) {
          this.tryJump(u); u.aiJumpCd = 600;
        }
      }
    } else if (mapId === 'arena' && moveDir !== 0 && u.onGround) {
      // Arena (1816x843): 3-tier symmetrical night-city arena
      const goalY = (targetEnemy ? targetEnemy.y : ((this.flags && this.flags.find(f => f.team !== u.team && f.state !== 'carried')) ? this.flags.find(f => f.team !== u.team && f.state !== 'carried').y : 290));
      const wantUp = goalY < feetY - 60;
      if (!crawl && u.aiJumpCd <= 0 && u.jumpCd <= 0) {
        // Bottom pit central cover block (x=876..929)
        if (feetY > 620 && ((moveDir > 0 && u.x > 830 && u.x < 878) || (moveDir < 0 && u.x > 927 && u.x < 975))) {
          this.tryJump(u); u.aiJumpCd = 600;
        }
        // Middle deck symmetric cover blocks (x=550..599, x=1182..1231)
        else if (feetY > 445 && feetY <= 510 && ((moveDir > 0 && ((u.x > 505 && u.x < 552) || (u.x > 1138 && u.x < 1184))) || (moveDir < 0 && ((u.x > 597 && u.x < 644) || (u.x > 1229 && u.x < 1276))))) {
          this.tryJump(u); u.aiJumpCd = 600;
        }
        // Side ledges -> upper Red/Blue Flag platforms (y=296)
        else if (feetY > 445 && feetY <= 510 && wantUp && ((u.x > 220 && u.x < 345) || (u.x > 1430 && u.x < 1555))) {
          this.tryJump(u); u.aiJumpCd = 600;
        }
      }
    }

    // Generic low-clearance crawl-under & jumpable-step detection
    if (moveDir !== 0 && u.onGround && this.phys.canCrawlUnder(u.x, feetY, u.halfW, moveDir)) {
      crawl = true;
      u.aiCrawlTimer = Math.max(u.aiCrawlTimer, 800);
    }
    if (!crawl && moveDir !== 0 && u.onGround && u.aiJumpCd <= 0 && u.jumpCd <= 0) {
      if (this.phys.hasJumpableStep(u.x, feetY, u.halfW, moveDir)) {
        this.tryJump(u);
        u.aiJumpCd = 620;
      }
    }

    // 3. Tactical Decision State (evaluated every 0.35-0.55 s — human-like cover, peek, retreat)
    if (u.aiTacticMs <= 0) {
      u.aiTacticMs = 350 + Math.random() * 200;
      u.aiTactic = 'advance';
      if (u.hp < u.maxHp * 0.48 && !u.carryingFlag) {
        u.aiTactic = 'retreat';
        let med = null, md = 760;
        for (const it of this.items) {
          if (!it.active || it.kind !== 'medkit') continue;
          const d = Math.hypot(it.x - u.x, it.y - u.y);
          if (d < md) { md = d; med = it; }
        }
        if (med) u.aiRetreatDir = Math.sign(med.x - u.x) || 1;
        else if (nearestEnemy) u.aiRetreatDir = -Math.sign(nearestEnemy.x - u.x) || 1;
        else u.aiRetreatDir = u.team === 1 ? -1 : 1;
      } else if (targetEnemy && !u.carryingFlag && !crawl) {
        const r = Math.random();
        if (bestEnemyDist >= 180 && bestEnemyDist <= 520) {
          if (u.aiStyle === 'peek') u.aiTactic = r < 0.65 ? 'peek' : 'advance';
          else if (u.aiStyle === 'defend') u.aiTactic = r < 0.45 ? 'peek' : (r < 0.70 ? 'hold' : 'advance');
          else if (u.aiStyle === 'flank') u.aiTactic = r < 0.40 ? 'flank' : (r < 0.65 ? 'peek' : 'advance');
          else u.aiTactic = r < 0.35 ? 'peek' : 'advance';
        } else if (bestEnemyDist < 120) {
          u.aiTactic = 'strafe';
        }
      }
    }

    // Apply tactical movement/crouch modifiers (unless detouring out of a stuck spot)
    if (u.aiDetourTimer <= 0 && !crawl) {
      if (u.aiTactic === 'retreat') {
        moveDir = u.aiRetreatDir || moveDir;
        if (targetEnemy && u.onGround && bestEnemyDist > 160) {
          if (u.aiCrouchTimer <= 0) u.aiCrouchTimer = 500 + Math.random() * 400;
          crouch = true;
        }
      } else if (!u.carryingFlag && targetEnemy && (u.aiTactic === 'peek' || u.aiTactic === 'hold')) {
        // Crouch-peek / strafe-peek behind cover for 0.6-1.2 s instead of standing still in the open!
        if (u.aiCrouchTimer <= 0) u.aiCrouchTimer = 600 + Math.random() * 600;
        if (u.onGround && u.aiCrouchTimer > 0) crouch = true;
        const phase = Math.floor((this.simTimeMs || 0) / 550) % 3;
        if (u.aiTactic === 'hold') moveDir = phase === 0 ? -Math.sign(targetEnemy.x - u.x) : 0;
        else moveDir = phase === 0 ? Math.sign(targetEnemy.x - u.x) : (phase === 1 ? 0 : -Math.sign(targetEnemy.x - u.x));
      } else if (!u.carryingFlag && targetEnemy && u.aiTactic === 'strafe') {
        if (u.aiStrafeTimer <= 0) {
          u.aiStrafeDir = Math.random() < 0.5 ? -1 : 1;
          u.aiStrafeTimer = 650 + Math.random() * 550;
        }
        moveDir = bestEnemyDist < 95 ? -Math.sign(targetEnemy.x - u.x) : u.aiStrafeDir;
      } else if (!u.carryingFlag && targetEnemy && u.aiTactic === 'flank' && bestEnemyDist < 420) {
        if (u.onGround && u.aiCrouchTimer <= 0 && Math.random() < 0.08) u.aiCrouchTimer = 600 + Math.random() * 500;
        if (u.onGround && u.aiCrouchTimer > 0) crouch = true;
      }
    }

    // 4. Universal Anti-Stuck Detector (0.9 s window, NEVER resets prematurely — 0 stuck bots!)
    if (u.aiCheckX === undefined) { u.aiCheckX = u.x; u.aiCheckTimer = 0; u.aiStuckCount = 0; }
    const intentionallyStill = ((u.aiTactic === 'hold' || u.aiTactic === 'peek') && !!targetEnemy && moveDir === 0);
    if (!intentionallyStill) {
      u.aiCheckTimer += dtMs;
      if (u.aiCheckTimer >= 750) {
        if (Math.abs(u.x - u.aiCheckX) < 10) {
          u.aiStuckCount = (u.aiStuckCount || 0) + 1;
          if (!u.crawling && u.aiStuckCount === 1 && this.phys.canCrawlUnder(u.x, feetY, u.halfW, moveDir)) {
            crawl = true;
            u.aiCrawlTimer = 1100;
          } else {
            if (u.onGround && u.aiStuckCount === 1 && this.phys.hasHeadroom(u.x, feetY, 30, u.halfW)) {
              this.tryJump(u);
              u.aiJumpCd = 550;
            }
            // Always reverse out of dead-ends / tall walls so no bot ever lingers > 2 s!
            u.aiDetourDir = moveDir !== 0 ? -moveDir : (u.x < this.map.width * 0.5 ? 1 : -1);
            u.aiDetourTimer = 1500 + Math.random() * 500;
            moveDir = u.aiDetourDir;
            // Also nudge goal if repeating stuck
            if (u.aiStuckCount >= 3) {
              u.aiGoalX = Math.max(120, Math.min(this.map.width - 120, u.x + u.aiDetourDir * Math.min(420, this.map.width * 0.42)));
              u.aiStuckCount = 0;
            }
          }
        } else {
          u.aiStuckCount = 0;
        }
        u.aiCheckX = u.x;
        u.aiCheckTimer = 0;
      }
    } else {
      u.aiCheckX = u.x;
      u.aiCheckTimer = 0;
    }
    u.aiLastX = u.x;

    // 5. Fair, Beatable Combat Aiming (human reaction 0.35-0.65 s, +/-7..12 deg spread, short 2-4 shot bursts!)
    let fire = false;
    if (targetEnemy) {
      const sh = this.renderer.getShoulderLocal(u);
      const aimX = targetEnemy.x - (u.x + sh.x);
      const aimY = (targetEnemy.y - 6) - (u.y + sh.y);

      if (u.aiAimErr === undefined) u.aiAimErr = (7 + Math.random() * 5) * Math.PI / 180; // +/-7..12 deg
      u.aiAimJitterT = (u.aiAimJitterT || 0) - dtMs;
      if (u.aiAimJitterT <= 0) {
        u.aiAimJitterT = 220 + Math.random() * 240;
        u.aiAimJitter = (Math.random() * 2 - 1) * u.aiAimErr;
      }
      u.aimAngle = Math.atan2(aimY, aimX) + (u.aiAimJitter || 0);

      // Fair human reaction pause when spotting a new target (0.35-0.65 s)
      if (u.aiLastTargetId !== targetEnemy.id) {
        u.aiLastTargetId = targetEnemy.id;
        u.aiReactMs = 350 + Math.random() * 300;
        u.aiBurstPause = false;
        u.aiBurstShotsLeft = 2 + Math.floor(Math.random() * 3); // 2-4 shots
        u.aiBurstMs = 320 + Math.random() * 200;
      }
      u.aiReactMs = Math.max(0, (u.aiReactMs || 0) - dtMs);

      // Short controlled bursts (2-4 shots) followed by 0.45-0.85 s pause — NOT aimbot terminators!
      u.aiBurstMs = (u.aiBurstMs === undefined ? 350 : u.aiBurstMs) - dtMs;
      if (u.aiBurstMs <= 0) {
        u.aiBurstPause = !u.aiBurstPause;
        if (u.aiBurstPause) {
          u.aiBurstMs = 450 + Math.random() * 400; // 0.45-0.85 s pause between bursts
        } else {
          const w = u.getWeapon();
          const shots = 2 + Math.floor(Math.random() * 3); // 2-4 shots
          u.aiBurstMs = Math.min(620, Math.max(240, shots * (w.fireRateMs || 130)));
        }
      }
      fire = u.aiReactMs <= 0 && !u.aiBurstPause;

      // Smart tactical grenade toward enemy cluster or medium-range target (fair cooldown, no spam)
      if (u.grenades > 0 && u.aiGrenadeCd <= 0 && bestEnemyDist > 160 && bestEnemyDist < 400 && !crawl) {
        if (enemyClusterNearTarget > 0 || Math.random() < 0.04) {
          const savedAim = u.aimAngle;
          u.aimAngle = Math.atan2(aimY - 40, aimX);
          this.throwHandGrenade(u);
          u.aimAngle = savedAim;
          u.aiGrenadeCd = 5500 + Math.random() * 3000;
        }
      }
    } else {
      // Occasionally bounce a grenade toward a nearby enemy behind cover
      if (nearestEnemy && u.grenades > 0 && u.aiGrenadeCd <= 0 && nearestDist > 140 && nearestDist < 340 && !crawl && Math.random() < 0.03) {
        const gx = nearestEnemy.x - u.x;
        const gy = nearestEnemy.y - u.y - 48;
        u.aimAngle = Math.atan2(gy, gx);
        this.throwHandGrenade(u);
        u.aiGrenadeCd = 6000 + Math.random() * 3000;
      }
      u.aimAngle = moveDir >= 0 ? 0 : Math.PI;
      u.aiLastTargetId = null;
    }

    return { moveDir, fire, crawl, crouch };
  }

  endMatch(winnerUnit = null) {
    if (this.matchEnded) return;
    this.matchEnded = true;
    this.running = false;
    this.audio.stopMusic();

    let playerWon = false;
    let scoreText = this.scoreRed + ' : ' + this.scoreBlue;
    if (this.mode === 'ctf' || this.mode === 'tdm') {
      playerWon = (this.player.team === 1 && this.scoreRed >= this.scoreBlue) ||
                  (this.player.team === 2 && this.scoreBlue >= this.scoreRed);
    } else {
      const sorted = this.units.slice().sort((a, b) => b.kills - a.kills);
      const top = winnerUnit || sorted[0];
      playerWon = top === this.player;
      scoreText = top.name + ' (' + top.kills + ' вбивств)';
    }

    // Match completion rewards (Win: +150 EXP / +300 Coins; Participation: +50 EXP / +100 Coins)
    if (playerWon) this.profile.data.totalWins++;
    this.awardPlayer(playerWon ? 150 : 50, playerWon ? 300 : 100);

    this.audio.play(playerWon ? 'snd_contest_win.mp3' : 'snd_contest_lose.mp3', 0.8);
    document.getElementById('endTitle').textContent = playerWon ? '🏆 ПЕРЕМОГА!' : 'ПОРАЗКА';
    document.getElementById('endScore').textContent = scoreText;
    const rewEl = document.getElementById('endRewards');
    if (rewEl) {
      rewEl.innerHTML =
        '<span>+' + this.matchRewards.exp + ' EXP</span>' +
        '<span>🪙 +' + this.matchRewards.coins + ' монет</span>' +
        (this.matchRewards.leveledUp ? '<span>⭐ НОВИЙ РІВЕНЬ ' + this.matchRewards.newLevel + '!</span>' : '');
    }

    const sorted = this.units.slice().sort((a, b) => b.kills - a.kills);
    document.getElementById('endTable').innerHTML = sorted.map(u => {
      const tCol = u.team === 1 ? '#f87171' : '#60a5fa';
      return '<div class="end-row' + (u.isPlayer ? ' me' : '') + '">' +
        '<span style="color:' + tCol + '">' + u.name + '</span>' +
        '<span>K: ' + u.kills + ' / D: ' + u.deaths + '</span>' +
        '</div>';
    }).join('');
    document.getElementById('matchEndOverlay').classList.add('active');
  }

  updateHud() {
    if (!this.player) return;
    if (!this._hudEls) {
      this._hudEls = {
        hpBar: document.getElementById('hpBar'),
        hpVal: document.getElementById('hpVal'),
        hudKda: document.getElementById('hudKda'),
        hudFps: document.getElementById('hudFps'),
        scoreRed: document.getElementById('scoreRed'),
        scoreBlue: document.getElementById('scoreBlue'),
        hudTimer: document.getElementById('hudTimer'),
        wpnNameHud: document.getElementById('wpnNameHud'),
        ammoCountHud: document.getElementById('ammoCountHud'),
        grenadeCount: document.getElementById('grenadeCount'),
      };
    }
    const els = this._hudEls;
    const c = this._hudCache;
    const p = this.player;

    const hpPct = Math.max(0, Math.round(p.hp / p.maxHp * 100));
    if (c.hpPct !== hpPct) { c.hpPct = hpPct; els.hpBar.style.width = hpPct + '%'; }
    const hpVal = Math.max(0, Math.round(p.hp));
    if (c.hpVal !== hpVal) { c.hpVal = hpVal; els.hpVal.textContent = hpVal; }
    const kda = 'K: ' + p.kills + ' / D: ' + p.deaths;
    if (c.kda !== kda) { c.kda = kda; els.hudKda.textContent = kda; }
    const fpsStr = this.fps + ' FPS';
    if (c.fpsStr !== fpsStr) { c.fpsStr = fpsStr; els.hudFps.textContent = fpsStr; }
    if (c.scoreRed !== this.scoreRed) { c.scoreRed = this.scoreRed; els.scoreRed.textContent = this.scoreRed; }
    if (c.scoreBlue !== this.scoreBlue) { c.scoreBlue = this.scoreBlue; els.scoreBlue.textContent = this.scoreBlue; }

    const mins = Math.floor(this.matchTimeLeft / 60);
    const secs = Math.floor(this.matchTimeLeft % 60);
    const timerStr = String(mins).padStart(2, '0') + ':' + String(secs).padStart(2, '0');
    if (c.timerStr !== timerStr) { c.timerStr = timerStr; els.hudTimer.textContent = timerStr; }

    const w = p.getWeapon();
    if (c.wpnName !== w.name) { c.wpnName = w.name; els.wpnNameHud.textContent = w.name; }
    const ammoStr = p.reloading ? 'ПЕРЕЗАРЯДКА...' : (p.ammo[p.weaponIdx] + ' / ' + w.maxAmmo);
    if (c.ammoStr !== ammoStr) { c.ammoStr = ammoStr; els.ammoCountHud.textContent = ammoStr; }
    if (c.grenades !== p.grenades) { c.grenades = p.grenades; els.grenadeCount.textContent = p.grenades; }
  }

  exposeDebug() {
    window.__TDP4_DEBUG__ = {
      game: this,
      getTelemetry: () => {
        const avgMs = this.frameTimes.length
          ? this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length
          : 16.6;
        return {
          fps: this.fps,
          avgFrameMs: Number(avgMs.toFixed(2)),
          maxFrameMs: Number(Math.max(0, ...this.frameTimes).toFixed(2)),
          running: this.running,
          map: this.cfg.map,
          mode: this.cfg.mode,
          player: this.player ? {
            x: Math.round(this.player.x), y: Math.round(this.player.y),
            hp: this.player.hp, onGround: this.player.onGround, stance: this.player.stance
          } : null,
          unitsCount: this.units.length,
          scoreRed: this.scoreRed,
          scoreBlue: this.scoreBlue,
        };
      },
      startMatch: (mapName, modeName) => {
        if (mapName) this.cfg.map = mapName;
        if (modeName) this.cfg.mode = modeName;
        return this.startMatch();
      }
    };
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.tdp4Game = new TDP4Game();
});
