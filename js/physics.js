// Exact TDP4 2D Physics Engine v2.0 (1/30 s fixed step, 1 m = 30 px, g = 10 m/s^2)
// Pixel-perfect FLA floorPolygons & bulletProofPolygons with SAT, slope ground-snapping,
// dynamic ceiling clamping, and continuous swept CCD collision for grenades/rockets.

const TDP4_PHYS = {
  PPM: 30,
  DT: 1 / 30,
  GRAVITY: 10 * 30,           // 300 px/s^2 (projectiles / flags: original TDP4)
  // v2.2.1 character movement (authentic original TDP4 tempo: walk 105 px/s base) (tight, weighty; original ratios preserved: jump peak ~115px = original 3.83 m,
  // crawl = 60% of walk, crouch-walk = 75% of walk). Original TDP4 g=300 gave a 1.75 s moon airtime.
  WALK_SPEED: 115,            // px/s
  CROUCH_SPEED: 75,          // px/s
  CRAWL_SPEED: 60,           // px/s (fast usable crawl under Corridor hanging wall)
  PLAYER_GRAVITY: 780,       // px/s^2 rising
  FALL_MULT: 1.22,            // faster, crisp descent
  JUMP_VY: -436,              // px/s -> peak ~114 px
  JUMP_CUT: 0.56,             // variable jump: early release cuts upward velocity
  GROUND_ACCEL_TIME: 0.11,    // s to reach max speed
  GROUND_DECEL_TIME: 0.09,    // s to stop
  AIR_ACCEL_TIME: 0.22,
  AIR_DRAG: 0.88,             // per step when no horizontal input in air
  STEP_UP_HEIGHT: 38,         // auto step-up over low steps / ramp lips (px)
  SLOPE_SNAP_DOWN: 14,        // glue to descending slopes (px)
  UNIT_SEPARATION: 20,        // soft unit-vs-unit min distance (px)
  PLAYER_W: 21,
  PLAYER_H: 34,
  HEAD_RADIUS: 10.5,
  FLAG_W: 10,
  FLAG_H: 25,
  FLAG_PICKUP_DIST: 40,
  RESPAWN_MS: 5020,
  ITEM_RESPAWN_MS: 30000,
};

function preparePolygons(rawPolys) {
  const out = [];
  for (let i = 0; i < rawPolys.length; i++) {
    const pts = rawPolys[i];
    if (!pts || pts.length < 3) continue;
    let area = 0;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let j = 0; j < pts.length; j++) {
      const a = pts[j];
      const b = pts[(j + 1) % pts.length];
      area += (a[0] * b[1] - b[0] * a[1]);
      if (a[0] < minX) minX = a[0];
      if (a[1] < minY) minY = a[1];
      if (a[0] > maxX) maxX = a[0];
      if (a[1] > maxY) maxY = a[1];
    }
    if (Math.abs(area) < 1) continue;
    const ordered = area < 0 ? pts.slice().reverse() : pts;
    const axes = [];
    for (let j = 0; j < ordered.length; j++) {
      const a = ordered[j];
      const b = ordered[(j + 1) % ordered.length];
      const ex = b[0] - a[0];
      const ey = b[1] - a[1];
      const len = Math.hypot(ex, ey);
      if (len < 1e-4) continue;
      // Outward normal for CW screen coords (y down): (ey, -ex) / len
      axes.push([ey / len, -ex / len]);
    }
    out.push({ pts: ordered, axes, minX, minY, maxX, maxY });
  }
  return out;
}

class PhysicsWorld {
  constructor(mapData) {
    this.width = mapData.width;
    this.height = mapData.height;
    this.floorPolys = preparePolygons(mapData.floorPolygons || []);
    this.bulletPolys = preparePolygons(mapData.bulletProofPolygons || []);

    // Unified solid polygons for grenades/projectiles: BOTH floorPolys AND bulletPolys (deduplicated)
    this.solidPolys = this.floorPolys.slice();
    const seen = new Set(this.floorPolys.map(p =>
      Math.round(p.minX) + ',' + Math.round(p.minY) + ',' + Math.round(p.maxX) + ',' + Math.round(p.maxY) + ',' + p.pts.length
    ));
    for (const bp of this.bulletPolys) {
      const key = Math.round(bp.minX) + ',' + Math.round(bp.minY) + ',' + Math.round(bp.maxX) + ',' + Math.round(bp.maxY) + ',' + bp.pts.length;
      if (!seen.has(key)) {
        seen.add(key);
        this.solidPolys.push(bp);
      }
    }

    // Detect main top ceiling polygons spanning the corridor (minY < 20, 80 < maxY < 220, wide span > 500px)
    this.ceilingPolys = this.floorPolys.filter(p => p.minY < 20 && p.maxY > 80 && p.maxY < 220 && (p.maxX - p.minX) > 400);
    // Detect left/right outer walls
    this.leftWallX = 135;
    this.rightWallX = this.width - 135;
    for (const p of this.floorPolys) {
      if (p.minX < 0 && p.maxX > 50 && p.maxX < 300 && (p.maxY - p.minY) > 400) {
        this.leftWallX = Math.max(this.leftWallX, p.maxX);
      }
      if (p.maxX > this.width - 50 && p.minX > this.width - 300 && (p.maxY - p.minY) > 400) {
        this.rightWallX = Math.min(this.rightWallX, p.minX);
      }
    }
  }

  getCeilingY(x) {
    let ceilY = 0;
    for (let i = 0; i < this.ceilingPolys.length; i++) {
      const p = this.ceilingPolys[i];
      if (x >= p.minX && x <= p.maxX && p.maxY > ceilY) ceilY = p.maxY;
    }
    return ceilY;
  }

  // SAT resolution of an AABB [cx - hw, cx + hw] x [cy - hh, cy + hh] against a convex polygon
  satAABBPoly(cx, cy, hw, hh, poly) {
    if (cx + hw <= poly.minX || cx - hw >= poly.maxX || cy + hh <= poly.minY || cy - hh >= poly.maxY) {
      return null;
    }
    let minOverlap = Infinity;
    let bestNx = 0, bestNy = 0;

    {
      const pMinX = poly.minX, pMaxX = poly.maxX;
      const aMinX = cx - hw, aMaxX = cx + hw;
      const ox = Math.min(aMaxX, pMaxX) - Math.max(aMinX, pMinX);
      if (ox <= 0) return null;
      if (ox < minOverlap) {
        minOverlap = ox;
        bestNx = cx < (pMinX + pMaxX) * 0.5 ? -1 : 1;
        bestNy = 0;
      }

      const pMinY = poly.minY, pMaxY = poly.maxY;
      const aMinY = cy - hh, aMaxY = cy + hh;
      const oy = Math.min(aMaxY, pMaxY) - Math.max(aMinY, pMinY);
      if (oy <= 0) return null;
      if (oy < minOverlap) {
        minOverlap = oy;
        bestNx = 0;
        bestNy = cy < (pMinY + pMaxY) * 0.5 ? -1 : 1;
      }
    }

    const pts = poly.pts;
    const axes = poly.axes;
    for (let i = 0; i < axes.length; i++) {
      const nx = axes[i][0];
      const ny = axes[i][1];
      if (Math.abs(nx) < 1e-3 || Math.abs(ny) < 1e-3) continue;

      let pMin = Infinity, pMax = -Infinity;
      for (let j = 0; j < pts.length; j++) {
        const d = pts[j][0] * nx + pts[j][1] * ny;
        if (d < pMin) pMin = d;
        if (d > pMax) pMax = d;
      }
      const centerProj = cx * nx + cy * ny;
      const rProj = hw * Math.abs(nx) + hh * Math.abs(ny);
      const aMin = centerProj - rProj;
      const aMax = centerProj + rProj;
      const overlap = Math.min(aMax, pMax) - Math.max(aMin, pMin);
      if (overlap <= 0) return null;
      if (overlap < minOverlap) {
        minOverlap = overlap;
        const pMid = (pMin + pMax) * 0.5;
        if (centerProj < pMid) {
          bestNx = -nx; bestNy = -ny;
        } else {
          bestNx = nx; bestNy = ny;
        }
      }
    }

    return { nx: bestNx, ny: bestNy, overlap: minOverlap };
  }

  // Resolve a dynamic box body (player, bot, flag) against floorPolygons
  resolveBody(body, hw, hh, bounce = 0, isIdle = false) {
    let grounded = false;
    let hitWall = false;
    let hitCeiling = false;
    let hitAny = false;
    let lastNx = 0, lastNy = 0;

    const ceilY = this.getCeilingY(body.x);

    for (let iter = 0; iter < 4; iter++) {
      let moved = false;
      for (let i = 0; i < this.floorPolys.length; i++) {
        const poly = this.floorPolys[i];
        const mtv = this.satAABBPoly(body.x, body.y, hw, hh, poly);
        if (!mtv) continue;

        // Guard: NEVER eject a character upward on top of a ceiling polygon!
        if (poly.minY < 20 && poly.maxY > 80 && poly.maxY < 220 && mtv.ny < -0.5) {
          body.y = poly.maxY + hh + 0.5;
          if (body.vy < 0) body.vy = 0;
          hitCeiling = true;
          hitAny = true;
          moved = true;
          continue;
        }

        // Standing still on a sloped ramp: push vertically only so gravity never slides idle units off ramps!
        if (isIdle && bounce === 0 && mtv.ny < -0.55) {
          body.y += mtv.ny * mtv.overlap;
          if (body.vy > 0) body.vy = 0;
          body.vx = 0;
          moved = true;
          hitAny = true;
          grounded = true;
          lastNx = 0;
          lastNy = -1;
          continue;
        }

        body.x += mtv.nx * mtv.overlap;
        body.y += mtv.ny * mtv.overlap;
        moved = true;
        hitAny = true;
        lastNx = mtv.nx;
        lastNy = mtv.ny;

        const vn = body.vx * mtv.nx + body.vy * mtv.ny;
        if (vn < 0) {
          if (bounce > 0) {
            body.vx -= (1 + bounce) * vn * mtv.nx;
            body.vy -= (1 + bounce) * vn * mtv.ny;
            if (mtv.ny < -0.5) body.vx *= 0.80;
          } else {
            body.vx -= vn * mtv.nx;
            body.vy -= vn * mtv.ny;
          }
        }
        if (mtv.ny < -0.45) grounded = true;
        if (mtv.ny > 0.45) {
          hitCeiling = true;
          if (body.vy < 0) body.vy = 0;
        }
        if (Math.abs(mtv.nx) > 0.7) hitWall = true;
      }
      if (!moved) break;
    }

    // Strict playable corridor bounds: NEVER escape left/right walls or above ceiling!
    const minX = Math.max(hw + 4, this.leftWallX + hw + 0.5);
    const maxX = Math.min(this.width - hw - 4, this.rightWallX - hw - 0.5);
    if (body.x < minX) { body.x = minX; if (body.vx < 0) body.vx = -body.vx * bounce; hitWall = true; }
    if (body.x > maxX) { body.x = maxX; if (body.vx > 0) body.vx = -body.vx * bounce; hitWall = true; }
    const effCeil = Math.max(ceilY, 2);
    if (body.y - hh < effCeil) {
      body.y = effCeil + hh;
      if (body.vy < 0) body.vy = 0;
      hitCeiling = true;
    }

    return { grounded, hitWall, hitCeiling, hitAny, nx: lastNx, ny: lastNy };
  }

  // Keep walking characters glued to downward ramps/slopes (eliminates mid-air hovering/hopping on ramps)
  snapToGround(body, hw, hh, maxSnapDist = 9) {
    if (body.vy < 0) return false;
    const feetY = body.y + hh;
    const gY = this.findGroundY(body.x, feetY - 2, true);
    if (gY !== null && gY >= feetY - 1 && gY - feetY <= maxSnapDist) {
      body.y = gY - hh;
      body.vy = 0;
      return true;
    }
    return false;
  }

  // Continuous swept circle-vs-polygon collision for grenades, rockets & 6G30 (0 tunneling!)
  // Collides against BOTH floorPolys AND bulletPolys + outer corridor bounds.
  moveProjectileSwept(pr, dt, radius = 4, bounce = 0.55, floorFriction = 0.75) {
    let remDt = dt;
    let hitAny = false;
    let hitCount = 0;
    let lastNx = 0, lastNy = 0;

    for (let bounceIter = 0; bounceIter < 4 && remDt > 1e-6; bounceIter++) {
      const dx = pr.vx * remDt;
      const dy = pr.vy * remDt;
      const dist = Math.hypot(dx, dy);
      if (dist < 1e-5) break;

      // Sub-step in <= 2 px increments for guaranteed continuous circle sweep even against thin walls
      const steps = Math.max(1, Math.ceil(dist / 2.0));
      const stepDt = remDt / steps;
      let collidedThisIter = false;

      for (let s = 0; s < steps; s++) {
        const x0 = pr.x, y0 = pr.y;
        const x1 = x0 + pr.vx * stepDt;
        const y1 = y0 + pr.vy * stepDt;

        // 1. Raycast from x0,y0 to x1,y1 extended by radius along direction against ALL solidPolys
        const stepLen = Math.hypot(x1 - x0, y1 - y0) || 1;
        const dirX = (x1 - x0) / stepLen;
        const dirY = (y1 - y0) / stepLen;
        const extX = x1 + dirX * radius;
        const extY = y1 + dirY * radius;

        let hit = this.raycastSolid(x0, y0, extX, extY);

        // 2. Also check outer corridor bounds (ceiling, left/right walls, floor)
        const minX = this.leftWallX + radius + 0.5;
        const maxX = this.rightWallX - radius - 0.5;
        const ceilY = this.getCeilingY(x1) + radius + 0.5;
        if (!hit) {
          if (x1 < minX) hit = { x: this.leftWallX, y: y1, nx: 1, ny: 0, t: 0.5 };
          else if (x1 > maxX) hit = { x: this.rightWallX, y: y1, nx: -1, ny: 0, t: 0.5 };
          else if (y1 < ceilY) hit = { x: x1, y: ceilY - radius - 0.5, nx: 0, ny: 1, t: 0.5 };
        }

        if (hit) {
          // Place grenade cleanly outside surface along normal
          pr.x = hit.x + hit.nx * (radius + 0.6);
          pr.y = hit.y + hit.ny * (radius + 0.6);

          const vn = pr.vx * hit.nx + pr.vy * hit.ny;
          if (vn < 0) {
            pr.vx -= (1 + bounce) * vn * hit.nx;
            pr.vy -= (1 + bounce) * vn * hit.ny;
            if (hit.ny < -0.5) {
              pr.vx *= floorFriction;
              if (Math.abs(pr.vy) < 18) pr.vy = 0;
            } else {
              pr.vx *= 0.90;
              pr.vy *= 0.90;
            }
          }
          hitAny = true;
          hitCount++;
          lastNx = hit.nx;
          lastNy = hit.ny;
          remDt -= (s + Math.min(1, hit.t)) * stepDt;
          collidedThisIter = true;
          break;
        }

        // Advance to x1, y1 and verify circle isn't overlapping any solidPolys (handles grazing corners)
        pr.x = x1;
        pr.y = y1;
        const overlapHit = this.resolveCircleSolid(pr, radius, bounce, floorFriction);
        if (overlapHit) {
          hitAny = true;
          hitCount++;
          lastNx = overlapHit.nx;
          lastNy = overlapHit.ny;
          remDt -= (s + 1) * stepDt;
          collidedThisIter = true;
          break;
        }
      }

      if (!collidedThisIter) break;
    }

    return { hitAny, hitCount, nx: lastNx, ny: lastNy };
  }

  resolveCircleSolid(pr, radius, bounce, floorFriction) {
    for (let i = 0; i < this.solidPolys.length; i++) {
      const mtv = this.satAABBPoly(pr.x, pr.y, radius, radius, this.solidPolys[i]);
      if (!mtv) continue;
      pr.x += mtv.nx * (mtv.overlap + 0.5);
      pr.y += mtv.ny * (mtv.overlap + 0.5);
      const vn = pr.vx * mtv.nx + pr.vy * mtv.ny;
      if (vn < 0) {
        pr.vx -= (1 + bounce) * vn * mtv.nx;
        pr.vy -= (1 + bounce) * vn * mtv.ny;
        if (mtv.ny < -0.5) pr.vx *= floorFriction;
      }
      return mtv;
    }
    return null;
  }

  // Ensure projectile spawn point never crosses through a wall right in front of the thrower
  safeSpawnPoint(originX, originY, targetX, targetY, radius = 4) {
    const hit = this.raycastSolid(originX, originY, targetX, targetY);
    if (!hit) return { x: targetX, y: targetY };
    const dx = targetX - originX, dy = targetY - originY;
    const len = Math.hypot(dx, dy) || 1;
    return {
      x: hit.x - (dx / len) * (radius + 1.5),
      y: hit.y - (dy / len) * (radius + 1.5),
    };
  }

  // Raycast against unified solidPolys (floor + bulletproof)
  raycastSolid(x1, y1, x2, y2) {
    return this._raycastPolys(x1, y1, x2, y2, this.solidPolys);
  }

  // Check if a standing/crouching box of half-height targetHalfH fits cleanly above feetY without hitting any solid
  hasHeadroom(x, feetY, targetHalfH, halfW) {
    const testCy = feetY - targetHalfH;
    const hw = Math.max(2, halfW - 1.5);
    const hh = Math.max(2, targetHalfH - 1.0);
    if (testCy - hh < this.getCeilingY(x)) return false;
    for (let i = 0; i < this.floorPolys.length; i++) {
      if (this.satAABBPoly(x, testCy, hw, hh, this.floorPolys[i])) return false;
    }
    return true;
  }

  // Detect a hanging wall/partition ahead that blocks standing/crouching but has open crawl clearance near floor
  canCrawlUnder(x, feetY, halfW, dir) {
    if (!dir) return false;
    for (const dist of [halfW + 4, halfW + 14, halfW + 26]) {
      const ax = x + dir * dist;
      const blockedHigh = this.pointInFloor(ax, feetY - 31) || this.pointInFloor(ax, feetY - 25) || this.pointInFloor(ax, feetY - 19);
      const clearLow = !this.pointInFloor(ax, feetY - 5) && !this.pointInFloor(ax, feetY - 12);
      if (blockedHigh && clearLow) return true;
    }
    return false;
  }

  // Detect a true vertical crate/step/platform ahead that a bot can jump up onto (ignoring smooth walkable ramps!)
  hasJumpableStep(x, feetY, halfW, dir) {
    if (!dir) return false;
    const axNear = x + dir * (halfW + 6);
    const axFar = x + dir * (halfW + 18);
    // Must be blocked at shin/knee/waist height (not just an ankle-high ramp!)
    const blockedMid = this.pointInFloor(axNear, feetY - 14) || this.pointInFloor(axFar, feetY - 18) || this.pointInFloor(axNear, feetY - 26);
    if (!blockedMid) return false;
    // Check that it's not a gentle walkable ramp (scan from 64px above feet so tall crates/steps aren't skipped!)
    const gAhead = this.findGroundY(axNear, feetY - 64, true);
    if (gAhead !== null && feetY - gAhead <= 9) return false;
    const clearAbove = !this.pointInFloor(axFar, feetY - 62) && !this.pointInFloor(axFar, feetY - 92);
    const headRoomHere = !this.pointInFloor(x, feetY - 56) && (feetY - 56 > this.getCeilingY(x));
    return clearAbove && headRoomHere;
  }


  // True if the AABB body [cx±hw] x [cy±hh] overlaps no floor polygon (small skin shrink)
  boxFits(cx, cy, hw, hh) {
    const w = Math.max(1, hw - 0.4), h = Math.max(1, hh - 0.4);
    if (cy - h < Math.max(this.getCeilingY(cx), 2) - 0.5) return false;
    const minX = Math.max(hw + 4, this.leftWallX + hw + 0.5);
    const maxX = Math.min(this.width - hw - 4, this.rightWallX - hw - 0.5);
    if (cx < minX || cx > maxX) return false;
    for (let i = 0; i < this.floorPolys.length; i++) {
      if (this.satAABBPoly(cx, cy, w, h, this.floorPolys[i])) return false;
    }
    return true;
  }

  // Auto step-up (circle-foot behaviour of original Box2D body): grounded unit blocked horizontally.
  // Probe upward up to STEP_UP_HEIGHT; if the body fits there and lands on a surface no higher than
  // stepH above the current feet, lift it and keep the intended horizontal advance.
  tryStepUp(u, hw, hh, dir, wantDx, stepH) {
    if (!dir) return false;
    const feetY = u.y + hh;
    const adv = Math.max(Math.abs(wantDx), 1.2);
    const nx = u.x + dir * adv;
    for (let lift = 2; lift <= stepH + 0.01; lift += 2) {
      const cy = u.y - lift;
      if (!this.boxFits(nx, cy, hw, hh)) continue;
      // Drop down from the lifted position to find the landing surface
      let landY = null;
      for (let d = 0; d <= lift + 2; d += 1) {
        if (!this.boxFits(nx, cy + d + 1, hw, hh)) { landY = cy + d; break; }
      }
      if (landY === null) continue;
      const rise = feetY - (landY + hh);
      if (rise < 0.5 || rise > stepH + 0.5) continue;
      u.x = nx;
      u.y = landY;
      u.vy = 0;
      return true;
    }
    return false;
  }

  pointInFloor(x, y) {
    for (let i = 0; i < this.floorPolys.length; i++) {
      const p = this.floorPolys[i];
      if (x < p.minX || x > p.maxX || y < p.minY || y > p.maxY) continue;
      const pts = p.pts;
      let inside = false;
      for (let j = 0, k = pts.length - 1; j < pts.length; k = j++) {
        const xi = pts[j][0], yi = pts[j][1], xk = pts[k][0], yk = pts[k][1];
        if (((yi > y) !== (yk > y)) && (x < (xk - xi) * (y - yi) / (yk - yi) + xi)) inside = !inside;
      }
      if (inside) return true;
    }
    return false;
  }

  // Find the top floor surface directly below (x, startY)
  findGroundY(x, startY, ignoreCeiling = false) {
    let bestY = Infinity;
    for (let i = 0; i < this.floorPolys.length; i++) {
      const p = this.floorPolys[i];
      if (x < p.minX || x > p.maxX || p.maxY < startY) continue;
      if (ignoreCeiling && p.minY < 0 && p.maxY < 200) continue;
      const pts = p.pts;
      for (let j = 0; j < pts.length; j++) {
        const a = pts[j];
        const b = pts[(j + 1) % pts.length];
        if ((a[0] <= x && b[0] >= x) || (b[0] <= x && a[0] >= x)) {
          const dx = b[0] - a[0];
          if (Math.abs(dx) < 1e-4) continue;
          const t = (x - a[0]) / dx;
          if (t < 0 || t > 1) continue;
          const y = a[1] + t * (b[1] - a[1]);
          if (y >= startY - 2 && y < bestY) {
            bestY = y;
          }
        }
      }
    }
    return bestY < Infinity ? bestY : null;
  }

  // Segment raycast against bulletProofPolygons (or floorPolygons)
  raycast(x1, y1, x2, y2, useFloor = false) {
    return this._raycastPolys(x1, y1, x2, y2, useFloor ? this.floorPolys : this.bulletPolys);
  }

  _raycastPolys(x1, y1, x2, y2, polys) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const rMinX = Math.min(x1, x2);
    const rMaxX = Math.max(x1, x2);
    const rMinY = Math.min(y1, y2);
    const rMaxY = Math.max(y1, y2);

    let bestT = 1.0;
    let hit = null;

    for (let i = 0; i < polys.length; i++) {
      const p = polys[i];
      if (p.maxX < rMinX || p.minX > rMaxX || p.maxY < rMinY || p.minY > rMaxY) continue;
      const pts = p.pts;
      for (let j = 0; j < pts.length; j++) {
        const a = pts[j];
        const b = pts[(j + 1) % pts.length];
        const ex = b[0] - a[0];
        const ey = b[1] - a[1];
        const denom = dx * ey - dy * ex;
        if (Math.abs(denom) < 1e-8) continue;
        const qpx = a[0] - x1;
        const qpy = a[1] - y1;
        const t = (qpx * ey - qpy * ex) / denom;
        if (t < 0 || t >= bestT) continue;
        const u = (qpx * dy - qpy * dx) / denom;
        if (u >= 0 && u <= 1) {
          bestT = t;
          const len = Math.hypot(ex, ey) || 1;
          let nx = ey / len, ny = -ex / len;
          if (dx * nx + dy * ny > 0) { nx = -nx; ny = -ny; }
          hit = { t, x: x1 + dx * t, y: y1 + dy * t, nx, ny };
        }
      }
    }
    return hit;
  }

  hasLineOfSight(x1, y1, x2, y2) {
    return this.raycast(x1, y1, x2, y2, false) === null;
  }

  // Ray vs Circle (for headshots!)
  static rayCircle(x1, y1, x2, y2, cx, cy, r) {
    const dx = x2 - x1, dy = y2 - y1;
    const fx = x1 - cx, fy = y1 - cy;
    const a = dx * dx + dy * dy;
    if (a < 1e-6) return null;
    const b = 2 * (fx * dx + fy * dy);
    const c = fx * fx + fy * fy - r * r;
    let disc = b * b - 4 * a * c;
    if (disc < 0) return null;
    disc = Math.sqrt(disc);
    const t1 = (-b - disc) / (2 * a);
    const t2 = (-b + disc) / (2 * a);
    const t = t1 >= 0 && t1 <= 1 ? t1 : (t2 >= 0 && t2 <= 1 ? t2 : -1);
    if (t < 0) return null;
    return { t, x: x1 + dx * t, y: y1 + dy * t };
  }

  // Ray vs AABB (for body shots!)
  static rayAABB(x1, y1, x2, y2, minX, minY, maxX, maxY) {
    const dx = x2 - x1, dy = y2 - y1;
    let tmin = 0, tmax = 1;
    if (Math.abs(dx) < 1e-8) {
      if (x1 < minX || x1 > maxX) return null;
    } else {
      let tx1 = (minX - x1) / dx;
      let tx2 = (maxX - x1) / dx;
      if (tx1 > tx2) { const tmp = tx1; tx1 = tx2; tx2 = tmp; }
      tmin = Math.max(tmin, tx1);
      tmax = Math.min(tmax, tx2);
      if (tmin > tmax) return null;
    }
    if (Math.abs(dy) < 1e-8) {
      if (y1 < minY || y1 > maxY) return null;
    } else {
      let ty1 = (minY - y1) / dy;
      let ty2 = (maxY - y1) / dy;
      if (ty1 > ty2) { const tmp = ty1; ty1 = ty2; ty2 = tmp; }
      tmin = Math.max(tmin, ty1);
      tmax = Math.min(tmax, ty2);
      if (tmin > tmax) return null;
    }
    return { t: tmin, x: x1 + dx * tmin, y: y1 + dy * tmin };
  }
}

window.TDP4_PHYS = TDP4_PHYS;
window.PhysicsWorld = PhysicsWorld;
