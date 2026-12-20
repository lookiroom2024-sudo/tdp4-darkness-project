// Authentic TDP4 Composite Character, Map & Combat Renderer
class TDP4Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.charsImg = null;
    this.charsData = null;
    this.combatImg = null;
    this.combatData = null;
    this.weaponsImg = null;
    this.weaponsData = null;
    this.mapImg = null;
    this.camX = 735;
    this.camY = 260;
    this.lookX = 0;
    this.lookY = 0;
    this.dynZoom = 1.0;
    this.shake = 0;
    this.baseScale = 1.2;
    this.scale = 1.2;
    this._lastW = 0;
    this._lastH = 0;
    this._lastDpr = 0;
    this._lastRenderMs = 0;
  }

  async loadAssets(charsData, combatData, weaponsData) {
    this.charsData = charsData;
    this.combatData = combatData;
    this.weaponsData = weaponsData;
    [this.charsImg, this.combatImg, this.weaponsImg] = await Promise.all([
      this.loadImage('assets/chars/chars_atlas.png'),
      this.loadImage('assets/combat/combat_atlas.png'),
      this.loadImage('assets/combat/weapons_all.png'),
    ]);
  }

  // Draw any of the 70 original TDP4 weapon sprites onto a canvas (for Shop & 6-slot hotbar)
  drawWeaponIcon(canvas, weaponId) {
    const ctx = canvas.getContext('2d');
    const cw = canvas.width, ch = canvas.height;
    ctx.clearRect(0, 0, cw, ch);
    if (!weaponId || !this.weaponsImg || !this.weaponsData) return false;
    const fr = this.weaponsData.frames[String(weaponId)];
    if (!fr) return false;
    const scale = Math.min((cw - 8) / fr.w, (ch - 6) / fr.h);
    const dw = fr.w * scale, dh = fr.h * scale;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.weaponsImg, fr.x, fr.y, fr.w, fr.h, (cw - dw) * 0.5, (ch - dh) * 0.5, dw, dh);
    return true;
  }

  async loadMapArt(url) {
    this.mapImg = await this.loadImage(url);
    try {
      const c = document.createElement('canvas');
      c.width = this.mapImg.naturalWidth; c.height = this.mapImg.naturalHeight;
      const cx = c.getContext('2d', { willReadFrequently: true });
      cx.drawImage(this.mapImg, 0, 0);
      this.mapPixels = cx.getImageData(0, 0, c.width, c.height).data;
    } catch (e) { this.mapPixels = null; }
  }

  loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = (e) => reject(new Error('Failed to load ' + src));
      img.src = src;
    });
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (w !== this._lastW || h !== this._lastH || dpr !== this._lastDpr) {
      this._lastW = w;
      this._lastH = h;
      this._lastDpr = dpr;
      this.canvas.width = Math.floor(w * dpr);
      this.canvas.height = Math.floor(h * dpr);
      this.dpr = dpr;
      this.viewW = w;
      this.viewH = h;
      // Wider tactical FOV (~17% wider than 430) so more of Corridor/Corridor 2 is visible on phones
      this.baseScale = Math.max(0.86, Math.min(1.75, h / 510));
    }
    this.scale = this.baseScale * this.dynZoom;
  }

  static lerpAngle(a, b, t) {
    let diff = b - a;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * t;
  }

  addShake(amount) {
    this.shake = Math.min(14, Math.max(this.shake, amount));
  }

  // Draw lobby hero preview using real profile sprite + live composite fallback
  drawLobbyPreview(previewCanvas, race, skin) {
    const ctx = previewCanvas.getContext('2d');
    const w = previewCanvas.width, h = previewCanvas.height;
    ctx.clearRect(0, 0, w, h);
    if (!this.charsImg || !this.charsData) return;

    const pk = 'profile/' + race + '/' + skin;
    const fr = this.charsData.frames[pk];
    if (fr) {
      const scale = Math.min((w - 16) / fr.w, (h - 14) / fr.h);
      const dw = fr.w * scale;
      const dh = fr.h * scale;
      ctx.drawImage(this.charsImg, fr.x, fr.y, fr.w, fr.h, (w - dw) * 0.5, h - dh - 4, dw, dh);
      return;
    }
    // Fallback: composite standing hero
    ctx.save();
    ctx.translate(w * 0.5, h * 0.62);
    ctx.scale(2.2, 2.2);
    this.drawCharacterParts(ctx, {
      race, skin, stance: 'stay', animFrame: 0, facing: 1,
      aimAngle: 0, weaponId: '31', muzzleTimer: 0, carryingFlag: null
    }, 0);
    ctx.restore();
  }

  // Exact Y offset so composite sprite bottom touches unit.halfH (the floor/shadow line) for all 3 races & stances
  get FLOOR_VISUAL_DROP() { return 6; }
  // Prone body art sits ~2-3 px higher relative to its lowest pixel than boots do, so lying stances drop a bit more
  get FLOOR_VISUAL_DROP_PRONE() { return 9; }

  getStanceYOff(race, stance) {
    const r = race || 'race1';
    // v2.4: the painted walkway surface sits ~6 world px BELOW the collision floor line
    // (2.5D perspective depth), so every grounded stance is lowered by FLOOR_VISUAL_DROP.
    const isProneStance = stance === 'crawl' || stance === 'crawlwalk';
    const drop = (stance === 'jump') ? 0 : (isProneStance ? this.FLOOR_VISUAL_DROP_PRONE : this.FLOOR_VISUAL_DROP);
    if (stance === 'crawl') {
      return (r === 'race3' ? 12.8 : (r === 'race2' ? 13.0 : 13.7)) + drop;
    }
    if (stance === 'crawlwalk') {
      return (r === 'race3' ? 9.0 : (r === 'race2' ? 11.5 : 12.0)) + drop;
    }
    if (stance === 'crouch') {
      return (r === 'race3' ? 4.5 : -0.5) + drop;
    }
    if (stance === 'crouchwalk') {
      return (r === 'race3' ? 3.5 : -0.5) + drop;
    }
    // stay / walk / jump (halfH = 17)
    return (r === 'race3' ? -3.0 : -6.2) + drop;
  }

  // Exact shoulder position in unit-local coordinates (used by weapon render, laser sight, and bullet muzzle!)
  getShoulderLocal(unit) {
    const stance = unit.stance || (unit.crawling ? 'crawl' : (unit.crouching ? 'crouch' : 'stay'));
    const yOff = this.getStanceYOff(unit.race, stance);
    const armTr = this.charsData && (this.charsData.armTransforms[stance] || this.charsData.armTransforms.default);
    const facing = unit.facing >= 0 ? 1 : -1;
    const sx = armTr ? armTr.tx * facing : 0;
    const sy = yOff + (armTr ? armTr.ty : -14);
    return { x: sx, y: sy };
  }

  // Exact TDP4 composite character renderer (CharPngCompositor matrix math)
  drawCharacterParts(ctx, unit, time, renderAimAngle) {
    if (!this.charsImg || !this.charsData) return;
    const raceData = this.charsData.races[unit.race] || this.charsData.races.race1;
    if (!raceData) return;
    const stance = unit.stance || 'stay';
    const layout = raceData.layouts[stance] || raceData.layouts.stay;
    if (!layout || !layout.frames || !layout.frames.length) return;

    const frameIdx = Math.floor(unit.animFrame || 0) % layout.frames.length;
    const frame = layout.frames[frameIdx];
    const sharedRace = this.charsData.races.race1;
    const sharedLayout = sharedRace.layouts[stance] || sharedRace.layouts.stay;
    const sharedFrame = sharedLayout.frames[Math.floor(unit.animFrame || 0) % sharedLayout.frames.length];
    const root = (layout.root && layout.root.a !== 1) ? layout.root : (sharedLayout.root || { a: 0.7, b: 0, c: 0, d: 0.7, tx: -7.4, ty: -26.5 });
    const metas = raceData.partMetas;
    const framesMap = this.charsData.frames;
    const skin = unit.skin || 1;
    const facing = unit.facing >= 0 ? 1 : -1;

    // Exact per-race, per-stance vertical alignment measured from opaque pixel bounds so feet/elbows touch floor cleanly
    const yOff = this.getStanceYOff(unit.race, stance);

    ctx.save();
    ctx.translate(0, yOff);

    // Draw enemy-colored mini-flag on carrier's back (CTF mechanic!)
    if (unit.carryingFlag) {
      ctx.save();
      ctx.scale(facing, 1);
      const flagCol = unit.carryingFlag === 1 ? '#ef4444' : '#3b82f6';
      const flagDark = unit.carryingFlag === 1 ? '#991b1b' : '#1d4ed8';
      const wave = Math.sin(time * 0.012) * 3;
      // Pole angled behind back
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-6, 4);
      ctx.lineTo(-14, -26);
      ctx.stroke();
      // Fluttering mini cloth
      ctx.fillStyle = flagCol;
      ctx.beginPath();
      ctx.moveTo(-14, -26);
      ctx.lineTo(-30, -23 + wave);
      ctx.lineTo(-28, -13 + wave * 0.7);
      ctx.lineTo(-12, -16);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = flagDark;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    }

    // 1. Body & legs & head composite
    ctx.save();
    ctx.scale(facing, 1);
    ctx.transform(root.a, root.b, root.c, root.d, root.tx, root.ty);

    const drawOrder = ['leg2part2', 'leg2part1', 'body1', 'leg1part2', 'leg1part1', 'head1'];
    for (let i = 0; i < drawOrder.length; i++) {
      const partName = drawOrder[i];
      const m = frame[partName] || (sharedFrame && sharedFrame[partName]);
      if (!m || !m.sourceBounds) continue;
      const fr = framesMap[unit.race + '/' + partName + '/' + skin] || framesMap[unit.race + '/' + partName + '/1'];
      if (!fr) continue;
      const meta = metas[partName];
      const pad = meta ? (meta.padding || 8) : 8;
      ctx.save();
      ctx.transform(m.a, m.b, m.c, m.d, m.tx, m.ty);
      ctx.drawImage(
        this.charsImg,
        fr.x, fr.y, fr.w, fr.h,
        m.sourceBounds.x - pad, m.sourceBounds.y - pad, fr.w, fr.h
      );
      ctx.restore();
    }
    ctx.restore();

    // 2. Aiming weapon arm + authentic weapon sprite + muzzle flash
    const armTr = this.charsData.armTransforms[stance] || this.charsData.armTransforms.default;
    const shoulderX = armTr ? armTr.tx * facing : 0;
    const shoulderY = armTr ? armTr.ty : -14;

    ctx.save();
    ctx.translate(shoulderX, shoulderY);
    const angle = (renderAimAngle !== undefined ? renderAimAngle : unit.aimAngle) || 0;
    ctx.rotate(angle);
    if (facing < 0) {
      ctx.scale(1, -1);
    }

    // Draw real weapon sprite from weapons_all.png (all 70 TDP4 weapons!)
    const wpn = getWeaponById(unit.weaponId);
    const wFr = this.weaponsData && this.weaponsData.frames[wpn.id];
    const wLen = wpn.drawLen || 42;

    // Subtle sleeve/forearm holding the weapon grip
    const armFr = framesMap[unit.race + '/arm1part1/' + skin] || framesMap[unit.race + '/arm1part1/1'];
    if (armFr) {
      ctx.save();
      ctx.rotate(-Math.PI * 0.45);
      ctx.drawImage(this.charsImg, armFr.x, armFr.y, armFr.w, armFr.h, -6, -4, 12, 16);
      ctx.restore();
    }

    // Recoil kickback
    const recoil = unit.muzzleTimer > 0 ? Math.min(4, unit.muzzleTimer * 35) : 0;

    if (wFr && this.weaponsImg) {
      const aspect = wFr.w / wFr.h;
      const dh = Math.min(26, wLen / aspect);
      const dw = dh * aspect;
      ctx.drawImage(this.weaponsImg, wFr.x, wFr.y, wFr.w, wFr.h, -4 - recoil, -dh * 0.48, dw, dh);
    } else {
      ctx.fillStyle = '#334155';
      ctx.fillRect(-2 - recoil, -3, wLen, 6);
    }

    // Real muzzle flash sprite (with smart category fallback for all 70 weapons!)
    if (unit.muzzleTimer > 0 && this.combatImg && this.combatData) {
      const mfFallback = wpn.category === 'PISTOL' ? '1' : (wpn.category === 'ROCKET' ? '71' : '31');
      const mfFr = this.combatData.frames['wpn/' + wpn.id + '/muzzle_flash'] || this.combatData.frames['wpn/' + mfFallback + '/muzzle_flash'];
      if (mfFr) {
        const mfSize = wpn.category === 'PISTOL' ? 20 : 28;
        ctx.drawImage(this.combatImg, mfFr.x, mfFr.y, mfFr.w, mfFr.h, wLen - 8 - recoil, -mfSize * 0.52, mfSize, mfSize);
      }
    }

    ctx.restore();
    ctx.restore();
  }

  render(game, alpha) {
    this.resize();
    const ctx = this.ctx;
    const W = this.viewW, H = this.viewH;
    const now = performance.now();
    const frameDt = this._lastRenderMs ? Math.min(0.05, Math.max(0.001, (now - this._lastRenderMs) / 1000)) : (1 / 60);
    this._lastRenderMs = now;
    const a = Math.max(0, Math.min(1, alpha || 0));

    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // Clear dark industrial background
    ctx.fillStyle = '#0d1118';
    ctx.fillRect(0, 0, W, H);

    if (!game.map || !this.mapImg) {
      ctx.restore();
      return;
    }

    // Smooth 120Hz-interpolated player coordinates & aim angle
    const p = game.player;
    const pX = p ? (p.prevX !== undefined ? p.prevX + (p.x - p.prevX) * a : p.x) : game.map.width * 0.5;
    const pY = p ? (p.prevY !== undefined ? p.prevY + (p.y - p.prevY) * a : p.y) : game.map.height * 0.5;
    const pAim = p ? (p.prevAimAngle !== undefined ? TDP4Renderer.lerpAngle(p.prevAimAngle, p.aimAngle, a) : p.aimAngle) : 0;

    // Frame-rate-independent camera follow (identical smoothness at 60Hz, 90Hz & 120Hz!)
    const aimCos = p && p.alive ? Math.cos(pAim) : 0;
    const aimSin = p && p.alive ? Math.sin(pAim) : 0;
    const pZoomBoost = (p && p.alive && p.getWeapon && p.getWeapon().zoomBoost) ? p.getWeapon().zoomBoost : 1.0;
    const isTouchScouting = !!(game.touch && game.touch.canvasActive);
    const baseLookX = aimCos * 170 * pZoomBoost;
    const baseLookY = aimSin * 46 * pZoomBoost;
    const wantLookX = isTouchScouting ? (game.touch.scoutX || baseLookX) : baseLookX;
    const wantLookY = isTouchScouting ? (game.touch.scoutY || baseLookY) : baseLookY;
    const lookLerp = 1 - Math.exp(-(isTouchScouting ? 7.5 : 5.5) * frameDt);
    this.lookX += (wantLookX - this.lookX) * lookLerp;
    this.lookY += (wantLookY - this.lookY) * lookLerp;

    // Gentle extra zoom-out when aiming horizontally down the corridor (extra for sniper rifles!)
    const extraZoom = pZoomBoost > 1.0 ? 0.14 : 0.08;
    const wantDynZoom = p && p.alive ? (1.0 - extraZoom * Math.abs(aimCos)) : 1.0;
    const zoomLerp = 1 - Math.exp(-5.0 * frameDt);
    this.dynZoom += (wantDynZoom - this.dynZoom) * zoomLerp;
    this.scale = this.baseScale * this.dynZoom;

    const targetX = p ? pX + this.lookX : game.map.width * 0.5;
    const targetY = p ? pY + this.lookY : game.map.height * 0.5;
    const camLerp = 1 - Math.exp(-10.5 * frameDt);

    this.camX += (targetX - this.camX) * camLerp;
    this.camY += (targetY - this.camY) * camLerp;

    const halfViewW = (W / this.scale) * 0.5;
    const halfViewH = (H / this.scale) * 0.5;

    // Clamp camera to map bounds
    if (game.map.width > halfViewW * 2) {
      this.camX = Math.max(halfViewW, Math.min(game.map.width - halfViewW, this.camX));
    } else {
      this.camX = game.map.width * 0.5;
    }
    if (game.map.height > halfViewH * 2) {
      this.camY = Math.max(halfViewH, Math.min(game.map.height - halfViewH, this.camY));
    } else {
      this.camY = game.map.height * 0.5;
    }

    // Screen shake decay
    let sx = 0, sy = 0;
    if (this.shake > 0.2) {
      sx = (Math.random() - 0.5) * this.shake;
      sy = (Math.random() - 0.5) * this.shake;
      this.shake *= 0.85;
    } else {
      this.shake = 0;
    }

    ctx.save();
    ctx.translate(W * 0.5 + sx, H * 0.5 + sy);
    ctx.scale(this.scale, this.scale);
    ctx.translate(-this.camX, -this.camY);

    // 1. Real Original TDP4 Map Artwork (1:1 with FLA geometry!)
    const visX = Math.max(0, Math.floor(this.camX - halfViewW - 16));
    const visY = Math.max(0, Math.floor(this.camY - halfViewH - 16));
    const visW = Math.min(game.map.width - visX, Math.ceil(halfViewW * 2 + 32));
    const visH = Math.min(game.map.height - visY, Math.ceil(halfViewH * 2 + 32));
    if (visW > 0 && visH > 0) {
      ctx.drawImage(this.mapImg, visX, visY, visW, visH, visX, visY, visW, visH);
    }

    // 2. CTF Flag Bases & Flags
    if (game.mode === 'ctf' && game.flags) {
      for (const flag of game.flags) {
        const isRed = flag.team === 1;
        const col = isRed ? '#ef4444' : '#3b82f6';
        const glow = isRed ? 'rgba(239,68,68,0.20)' : 'rgba(59,130,246,0.20)';

        // 98x98 Base delivery zone subtle tactical floor marker
        const bz = flag.baseZone;
        // Draw the 98x98 zone standing on the floor (bottom edge = platform surface under the pole)
        const bzBottom = flag.homeY + 12;
        const bzTop = bzBottom - bz.halfH * 2;
        ctx.save();
        ctx.fillStyle = glow;
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([6, 4]);
        ctx.strokeRect(bz.x - bz.halfW, bzTop, bz.halfW * 2, bz.halfH * 2);
        ctx.fillRect(bz.x - bz.halfW, bzTop, bz.halfW * 2, bz.halfH * 2);
        ctx.setLineDash([]);
        // Base pedestal
        ctx.fillStyle = isRed ? '#7f1d1d' : '#1e3a8a';
        ctx.fillRect(flag.homeX - 16, flag.homeY + 6, 32, 6); // pedestal bottom = pole bottom = floor
        ctx.restore();

        // Draw flag itself if at base or dropped on ground
        if (!flag.carrierId) {
          const fx = flag.prevX !== undefined ? flag.prevX + (flag.x - flag.prevX) * a : flag.x;
          const fy = flag.prevY !== undefined ? flag.prevY + (flag.y - flag.prevY) * a : flag.y;
          this.drawFlag(ctx, fx, fy + (flag.state === 'dropped' ? (flag.drawDrop || 0) : 0), flag.team, now, flag.state === 'dropped');
        }
      }
    }

    // 3. Map Item Pickups (Medkit & Grenade)
    for (const item of game.items) {
      if (item.active) {
        // Items rest firmly on the floor/crate: no bobbing
        const ix = item.x, iy = item.y;
        ctx.save();
        if (item.kind === 'medkit') {
          ctx.fillStyle = '#f8fafc';
          ctx.strokeStyle = '#16a34a';
          ctx.lineWidth = 2;
          ctx.fillRect(ix - 10, iy - 8, 20, 16);
          ctx.strokeRect(ix - 10, iy - 8, 20, 16);
          ctx.fillStyle = '#dc2626';
          ctx.fillRect(ix - 2.5, iy - 5, 5, 10);
          ctx.fillRect(ix - 5, iy - 2.5, 10, 5);
        } else {
          ctx.fillStyle = '#365314';
          ctx.strokeStyle = '#a3e635';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(ix, iy, 8, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#fde047';
          ctx.fillRect(ix - 3, iy - 11, 6, 4);
        }
        ctx.restore();
      } else {
        // Subtle respawn progress ring
        const prog = 1 - Math.max(0, item.respawnTimer / TDP4_PHYS.ITEM_RESPAWN_MS);
        ctx.save();
        ctx.strokeStyle = 'rgba(255,255,255,0.28)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(item.x, item.y, 7, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * prog);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 4. Bullet & Laser Tracers
    for (const tr of game.tracers) {
      const a = Math.max(0, tr.life / tr.maxLife);
      ctx.save();
      ctx.strokeStyle = tr.color || '#ffe082';
      ctx.globalAlpha = a * 0.9;
      ctx.lineWidth = tr.width || 1.8;
      if (tr.width && tr.width > 2.2) {
        ctx.globalAlpha = a * 0.28;
        ctx.lineWidth = tr.width * 2.6;
        ctx.beginPath();
        ctx.moveTo(tr.x1, tr.y1);
        ctx.lineTo(tr.x2, tr.y2);
        ctx.stroke();
        ctx.globalAlpha = a * 0.92;
        ctx.lineWidth = tr.width;
      }
      ctx.beginPath();
      ctx.moveTo(tr.x1, tr.y1);
      ctx.lineTo(tr.x2, tr.y2);
      ctx.stroke();
      ctx.restore();
    }

    // 5. Units (Bots + Player) — smoothly interpolated for 120Hz displays!
    for (const u of game.units) {
      if (!u.alive) continue;
      const ux = u.prevX !== undefined ? u.prevX + (u.x - u.prevX) * a : u.x;
      const uy = u.prevY !== undefined ? u.prevY + (u.y - u.prevY) * a : u.y;
      const uAim = u.prevAimAngle !== undefined ? TDP4Renderer.lerpAngle(u.prevAimAngle, u.aimAngle, a) : u.aimAngle;
      ctx.save();
      ctx.translate(ux, uy);

      // Spawn protection shimmer
      if (u.spawnProt > 0) {
        ctx.globalAlpha = 0.65 + Math.sin(now * 0.025) * 0.25;
      }

      // Ground contact shadow only when resting on ground (never floating in mid-air during a jump!)
      const isProne = u.stance === 'crawl' || u.stance === 'crawlwalk';
      if (u.onGround) {
        ctx.fillStyle = 'rgba(0,0,0,0.36)';
        ctx.beginPath();
        ctx.ellipse(0, u.halfH + 1 + (isProne ? this.FLOOR_VISUAL_DROP_PRONE : this.FLOOR_VISUAL_DROP), isProne ? 17 : 11, 3.2, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      this.drawCharacterParts(ctx, u, now, uAim);

      // Nameplate + Team color + HP bar above head
      const barY = isProne ? -u.halfH - 12 : -u.halfH - 22;
      const isRed = u.team === 1;
      const nameCol = game.mode === 'dm' || game.mode === 'gauntlet'
        ? (u.isPlayer ? '#fde047' : '#f87171')
        : (isRed ? '#fca5a5' : '#93c5fd');

      ctx.globalAlpha = 1;
      ctx.font = 'bold 9px sans-serif';
      const nameW = ctx.measureText(u.name).width;
      const starR = 6.8;
      const totalW = starR * 2 + 3 + nameW;
      const starCx = -totalW * 0.5 + starR;
      const nameX = starCx + starR + 3;
      if (window.drawRankStar) {
        window.drawRankStar(ctx, starCx, barY - 7.5, starR, u.level || 1);
      }
      ctx.textAlign = 'left';
      ctx.fillStyle = 'rgba(0,0,0,0.72)';
      ctx.fillText(u.name, nameX + 0.8, barY - 3.5);
      ctx.fillStyle = nameCol;
      ctx.fillText(u.name, nameX, barY - 4.3);
      ctx.textAlign = 'center';

      // HP bar
      const bw = 28, bh = 3.5;
      const hpRatio = Math.max(0, u.hp / u.maxHp);
      ctx.fillStyle = 'rgba(0,0,0,0.7)';
      ctx.fillRect(-bw * 0.5, barY, bw, bh);
      ctx.fillStyle = u.isPlayer ? '#22c55e' : (isRed ? '#ef4444' : '#3b82f6');
      ctx.fillRect(-bw * 0.5, barY, bw * hpRatio, bh);

      // Reload progress indicator
      if (u.reloading) {
        const rProg = 1 - Math.max(0, u.reloadTimer / u.reloadTotal);
        ctx.fillStyle = '#fbbf24';
        ctx.fillRect(-bw * 0.5, barY + 5, bw * rProg, 2);
      }

      ctx.restore();
    }

    // 6. Player Laser Sight & Dynamic Spread Crosshair (interpolated, zero shadowBlur stall)
    if (p && p.alive) {
      const pWpn = p.getWeapon();
      const bLen = (pWpn.drawLen || 40) - 8;
      const sh = this.getShoulderLocal(p);
      const muzzleX = pX + sh.x + Math.cos(pAim) * bLen;
      const muzzleY = pY + sh.y + Math.sin(pAim) * bLen;
      // Crosshair locked to the mouse cursor (screen-space) — recompute from the CURRENT camera every frame
      let cx, cy;
      if (game.mouse && game.mouse.active) {
        cx = (game.mouse.x - W * 0.5) / this.scale + this.camX;
        cy = (game.mouse.y - H * 0.5) / this.scale + this.camY;
      } else {
        const aimDist = 240;
        cx = muzzleX + Math.cos(pAim) * aimDist;
        cy = muzzleY + Math.sin(pAim) * aimDist;
        const wh = game.phys.raycast(muzzleX, muzzleY, cx, cy, false);
        if (wh) { cx = wh.x; cy = wh.y; }
      }
      this.crosshairX = cx;
      this.crosshairY = cy;
      ctx.save();
      ctx.strokeStyle = 'rgba(239, 68, 68, 0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(muzzleX, muzzleY);
      ctx.lineTo(cx, cy);
      ctx.stroke();

      // Crisp glowing RED tactical crosshair (fast two-pass glow, zero shadowBlur!)
      const spreadR = Math.max(7, Math.min(24, computeTDP4SpreadRadius(pWpn, Math.hypot(cx - muzzleX, cy - muzzleY), p.stance)));
      const tIn = Math.max(3, spreadR - 4);
      const tOut = spreadR + 5.5;
      // Soft outer halo
      ctx.strokeStyle = 'rgba(239, 68, 68, 0.32)';
      ctx.lineWidth = 4.2;
      ctx.beginPath();
      ctx.arc(cx, cy, spreadR, 0, Math.PI * 2);
      ctx.stroke();
      // Crisp inner ring + 4 ticks
      ctx.strokeStyle = '#ff3b3b';
      ctx.lineWidth = 1.7;
      ctx.beginPath();
      ctx.arc(cx, cy, spreadR, 0, Math.PI * 2);
      ctx.moveTo(cx - tOut, cy); ctx.lineTo(cx - tIn, cy);
      ctx.moveTo(cx + tIn, cy); ctx.lineTo(cx + tOut, cy);
      ctx.moveTo(cx, cy - tOut); ctx.lineTo(cx, cy - tIn);
      ctx.moveTo(cx, cy + tIn); ctx.lineTo(cx, cy + tOut);
      ctx.stroke();
      // Bright center dot
      ctx.fillStyle = '#ff4d4d';
      ctx.beginPath();
      ctx.arc(cx, cy, 2.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 7. Projectiles (Rockets, 6G30 Grenades, Hand Grenades) — smoothly interpolated for 120Hz!
    for (const pr of game.projectiles) {
      const prX = pr.prevX !== undefined ? pr.prevX + (pr.x - pr.prevX) * a : pr.x;
      const prY = pr.prevY !== undefined ? pr.prevY + (pr.y - pr.prevY) * a : pr.y;
      ctx.save();
      ctx.translate(prX, prY);
      const ang = Math.atan2(pr.vy, pr.vx);
      ctx.rotate(pr.kind === 'hand_grenade' ? pr.rot : ang);
      const fr = this.combatData && this.combatData.frames[pr.sprite];
      if (fr && this.combatImg) {
        ctx.drawImage(this.combatImg, fr.x, fr.y, fr.w, fr.h, -fr.w * 0.5, -fr.h * 0.5, fr.w, fr.h);
      } else {
        ctx.fillStyle = '#f97316';
        ctx.beginPath();
        ctx.arc(0, 0, 4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // 8. Particles (Smoke, Blood/Sparks)
    for (const pt of game.particles) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 9. Real 14-Frame TDP4 Explosions (grenade_blow)
    for (const ex of game.explosions) {
      const idx = Math.min(this.combatData.explCount - 1, Math.floor((1 - ex.life / ex.maxLife) * this.combatData.explCount));
      const fr = this.combatData && this.combatData.frames['expl/' + idx];
      if (fr && this.combatImg) {
        const sz = ex.radius * 1.9;
        ctx.drawImage(this.combatImg, fr.x, fr.y, fr.w, fr.h, ex.x - sz * 0.5, ex.y - sz * 0.5, sz, sz);
      }
    }

    // 10. Floating Damage Numbers
    for (const dn of game.dmgNums) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, dn.life / dn.maxLife);
      ctx.font = dn.headshot ? 'bold 12px sans-serif' : 'bold 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#000';
      ctx.fillText(dn.text, dn.x + 1, dn.y + 1);
      ctx.fillStyle = dn.headshot ? '#fde047' : '#f87171';
      ctx.fillText(dn.text, dn.x, dn.y);
      ctx.restore();
    }

    ctx.restore(); // end world transform

    // Screen-space offscreen CTF flag indicator arrows so player always knows where enemy flag is
    if (game.mode === 'ctf' && game.flags && p) {
      this.drawOffscreenIndicators(ctx, game, W, H);
    }

    ctx.restore(); // end dpr scale
  }

  drawFlag(ctx, x, y, team, now, isDropped) {
    const isRed = team === 1;
    const col = isRed ? '#ef4444' : '#3b82f6';
    const dark = isRed ? '#991b1b' : '#1e40af';
    const wave = Math.sin(now * 0.008 + team) * 3;

    ctx.save();
    ctx.translate(x, y);
    // Pole
    ctx.strokeStyle = '#f1f5f9';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(0, 12);
    ctx.lineTo(0, -24);
    ctx.stroke();
    // Finial orb
    ctx.fillStyle = '#fbbf24';
    ctx.beginPath();
    ctx.arc(0, -25, 2.8, 0, Math.PI * 2);
    ctx.fill();
    // Flag cloth
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.moveTo(1, -23);
    ctx.lineTo(24, -20 + wave);
    ctx.lineTo(22, -7 + wave * 0.8);
    ctx.lineTo(1, -9);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = dark;
    ctx.lineWidth = 1;
    ctx.stroke();

    if (isDropped) {
      ctx.fillStyle = '#fde047';
      ctx.font = 'bold 9px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('!', 0, -30 + Math.sin(now * 0.015) * 2);
    }
    ctx.restore();
  }

  drawOffscreenIndicators(ctx, game, W, H) {
    for (const flag of game.flags) {
      const sx = (flag.x - this.camX) * this.scale + W * 0.5;
      const sy = (flag.y - this.camY) * this.scale + H * 0.5;
      if (sx > 30 && sx < W - 30 && sy > 30 && sy < H - 30) continue;
      let edgeX = Math.max(26, Math.min(W - 26, sx));
      let edgeY = Math.max(90, Math.min(H - 220, sy));
      // Never sit behind the right-hand Reload / Grenade / Jump buttons or bottom controls
      if (edgeX > W - 170 && edgeY > H - 290) edgeY = H - 290;
      if (edgeY > H - 150) edgeY = H - 150;
      const isRed = flag.team === 1;
      ctx.save();
      ctx.fillStyle = isRed ? 'rgba(239,68,68,0.88)' : 'rgba(59,130,246,0.88)';
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(edgeX, edgeY, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(sx < 30 ? '◄' : '►', edgeX, edgeY + 0.5);
      ctx.restore();
    }
  }
}

window.TDP4Renderer = TDP4Renderer;
