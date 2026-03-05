/* canvas3d.js – Perspective 3D renderer for Freight Planner
   Depends on: TRUCK constant injected via HTML template             */

// ---- Parâmetros visuais ------------------------------------------------------
const CAB_D_REL = 0.14;      // profundidade da cabine = 14% do comprimento (clamp)
const CAB_H_REL = 0.75;      // altura da cabine = 75% da altura do baú (clamp)
const CAB_D_MIN = 120, CAB_D_MAX = 240;
const CAB_H_MIN = 160;

const WHEEL_R_REL = 0.12;    // raio da roda = 12% da altura (clamp)
const WHEEL_R_MIN = 24, WHEEL_R_MAX = 52;
const WHEEL_X_OFFSET_REL = 0.075; // afastamento lateral = 7.5% da largura
const WHEEL_WIDTH = 24;      // largura do pneu (cm)
const WHEEL_SEGMENTS = 14;   // segmentos do cilindro (mais = mais “redondo”)

// ── Perspective projection ────────────────────────────────────────────────────
function makeProj(cam, W, H) {
  const fov  = 58 * Math.PI / 180;
  const fLen = (H * 0.5) / Math.tan(fov / 2);
  const cosX = Math.cos(cam.rx * Math.PI / 180);
  const sinX = Math.sin(cam.rx * Math.PI / 180);
  const cosY = Math.cos(cam.ry * Math.PI / 180);
  const sinY = Math.sin(cam.ry * Math.PI / 180);
  return function(wx, wy, wz) {
    let px = wx - TRUCK.w / 2;
    let py = wy - TRUCK.h / 2;
    let pz = wz - TRUCK.d / 2;
    // Rotate Y
    const nx = px * cosY + pz * sinY; pz = -px * sinY + pz * cosY; px = nx;
    // Rotate X
    const ny = py * cosX - pz * sinX; pz =  py * sinX + pz * cosX; py = ny;
    pz += cam.dist;
    const z = Math.max(pz, 1);
    return {
      sx: (px * fLen / z) * cam.zoom + W / 2 + cam.panX,
      sy: (-py * fLen / z) * cam.zoom + H * 0.48 + cam.panY,
      pz,
      _z: z, _fLen: fLen,
    };
  };
}

// ── Utils geom ────────────────────────────────────────────────────────────────
function avgDepth(Pts) { return Pts.reduce((a,p) => a + p.pz, 0) / Pts.length; }
function clamp(v,a,b){ return Math.max(a, Math.min(b, v)); }

// ── Canvas3D class ────────────────────────────────────────────────────────────
class Canvas3D {
  constructor(canvasId, viewportId) {
    this.cv  = document.getElementById(canvasId);
    this.vp  = document.getElementById(viewportId);
    this.ctx = this.cv.getContext('2d');
    this.cam = { rx: 18, ry: -30, zoom: 1, panX: 0, panY: 0, dist: 1800 };
    this.dpr = window.devicePixelRatio || 1;
    this.W   = 0;
    this.H   = 0;
    this.showLabels = true; // default; será atualizado pelo app.js

    // State
    this.placed   = [];
    this.selId    = null;
    this.an       = null;
    this.ghost    = null;

    // Drag state
    this._drag    = null;
    this._boxDrag = null;

    // Callbacks
    this.onSelect  = null;       // (id) => void
    this.onMoveBox = null;       // (id, {x,z}) => void

    this._initResize();
    this._initEvents();
  }

  // ── Resize observer ──────────────────────────────────────────────────────
  _initResize() {
    const ro = new ResizeObserver(entries => {
      const { width, height } = entries[0].contentRect;
      if (width > 10 && height > 10) {
        this.W = Math.round(width);
        this.H = Math.round(height);
        this.cv.style.width  = this.W + 'px';
        this.cv.style.height = this.H + 'px';
        this.cv.width  = Math.round(this.W * this.dpr);
        this.cv.height = Math.round(this.H * this.dpr);
        this.draw();
      }
    });
    ro.observe(this.vp);
  }

  // ── Mouse events ─────────────────────────────────────────────────────────
  _initEvents() {
    this.cv.addEventListener('mousedown',   e => this._onMD(e));
    this.cv.addEventListener('mousemove',   e => this._onMM(e));
    this.cv.addEventListener('mouseup',     e => this._onMU(e));
    this.cv.addEventListener('mouseleave',  e => this._onMU(e));
    this.cv.addEventListener('wheel',       e => this._onWH(e), { passive: false });
    this.cv.addEventListener('click',       e => this._onClick(e));
    this.cv.addEventListener('contextmenu', e => e.preventDefault());
  }

  _rect()  { return this.cv.getBoundingClientRect(); }
  _proj()  { return makeProj(this.cam, this.W, this.H); }

  _findBox(mx, my) {
    const pr = this._proj();
    let best = null, bestD = 40;
    for (const b of this.placed) {
      const cp = pr(b.x + b.w/2, b.y + b.h/2, b.z + b.d/2);
      const d  = Math.hypot(cp.sx - mx, cp.sy - my);
      if (d < bestD) { best = b; bestD = d; }
    }
    return best;
  }

  _onMD(e) {
    const rect = this._rect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const hit = this._findBox(mx, my);

    if (e.altKey && hit && hit.id === this.selId) {
      this._boxDrag = { id: hit.id, sMX: mx, sMY: my, box: { ...hit }, ghost: { ...hit } };
      this.cv.classList.add('grabbing');
      e.preventDefault();
      return;
    }
    this._drag = { x: e.clientX, y: e.clientY, cam: { ...this.cam } };
  }

  _onMM(e) {
    if (this._boxDrag) {
      const rect = this._rect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const dx = mx - this._boxDrag.sMX;
      const dy = my - this._boxDrag.sMY;
      const ry = this.cam.ry * Math.PI / 180;
      const wDX = (dx * Math.cos(-ry) - dy * 0.3 * Math.sin(-ry)) / this.cam.zoom;
      const wDZ = (dx * Math.sin(-ry) + dy * 0.3 * Math.cos(-ry)) / this.cam.zoom;
      const o = this._boxDrag.box;
      this._boxDrag.ghost = {
        ...o,
        x: Math.max(0, Math.min(TRUCK.w - o.w, o.x + wDX)),
        z: Math.max(0, Math.min(TRUCK.d - o.d, o.z + wDZ)),
      };
      this.ghost = this._boxDrag.ghost;
      this.draw();
      return;
    }
    if (!this._drag) return;
    const dx = e.clientX - this._drag.x;
    const dy = e.clientY - this._drag.y;
    if (e.buttons === 1) {
      this.cam.ry = this._drag.cam.ry + dx * 0.3;
      this.cam.rx = Math.max(-60, Math.min(80, this._drag.cam.rx + dy * 0.3));
    } else if (e.buttons === 2) {
      this.cam.panX = this._drag.cam.panX + dx;
      this.cam.panY = this._drag.cam.panY + dy;
    }
    this.draw();
  }

  _onMU(e) {
    if (this._boxDrag && this._boxDrag.ghost && this.onMoveBox) {
      const g = this._boxDrag.ghost;
      this.onMoveBox(this._boxDrag.id, { x: g.x, z: g.z });
    }
    this._boxDrag = null;
    this._drag    = null;
    this.ghost    = null;
    this.cv.classList.remove('grabbing');
    this.draw();
  }

  _onWH(e) {
    e.preventDefault();
    this.cam.dist = Math.max(500, Math.min(5000, this.cam.dist + e.deltaY * 2));
    this.draw();
  }

  _onClick(e) {
    if (this._boxDrag) return;
    const rect = this._rect();
    const hit  = this._findBox(e.clientX - rect.left, e.clientY - rect.top);
    if (this.onSelect) this.onSelect(hit ? hit.id : null);
  }

  updateCursor() {
    this.cv.classList.toggle('crosshair', !!this.selId && !this._boxDrag);
  }

  // ── Helpers em espaço da câmera (para normais/iluminação) ─────────────────
  _toCam(x, y, z) {
    let px = x - TRUCK.w / 2;
    let py = y - TRUCK.h / 2;
    let pz = z - TRUCK.d / 2;
    const rx = this.cam.rx * Math.PI / 180;
    const ry = this.cam.ry * Math.PI / 180;
    const cosX = Math.cos(rx), sinX = Math.sin(rx);
    const cosY = Math.cos(ry), sinY = Math.sin(ry);
    let nx = px * cosY + pz * sinY; pz = -px * sinY + pz * cosY; px = nx;
    let ny = py * cosX - pz * sinX; pz =  py * sinX + pz * cosX; py = ny;
    return { x: px, y: py, z: pz };
  }

  _normalCam(a, b, c) {
    const ax = b.x - a.x, ay = b.y - a.y, az = b.z - a.z;
    const bx = c.x - a.x, by = c.y - a.y, bz = c.z - a.z;
    const nx = ay*bz - az*by, ny = az*bx - ax*bz, nz = ax*by - ay*bx;
    const len = Math.hypot(nx, ny, nz) || 1;
    return { x: nx/len, y: ny/len, z: nz/len };
  }

  _shadeCam(vertsWorld, base=1.0) {
    // Luz em espaço da câmera (um pouco acima e à frente)
    const L = { x: 0.2, y: 0.6, z: 0.75 };
    const llen = Math.hypot(L.x, L.y, L.z) || 1;
    L.x/=llen; L.y/=llen; L.z/=llen;

    const camPts = vertsWorld.map(v => this._toCam(v[0], v[1], v[2]));
    const n = this._normalCam(camPts[0], camPts[1], camPts[2]); // assume tri
    const ndotl = Math.max(0, n.x*L.x + n.y*L.y + n.z*L.z);
    // 0.35..1.0, multiplicado por base
    return base * (0.35 + 0.65 * ndotl);
  }

  // ── Axles helpers ─────────────────────────────────────────────────────────
  _getAxles() {
    if (Array.isArray(TRUCK.axles) && TRUCK.axles.length) return TRUCK.axles.slice();
    const d = TRUCK.d || 1000;
    return [Math.round(d * 0.20), Math.round(d * 0.80)];
  }

  // ── Constrói cilindro da roda como triângulos em mundo ---------------------
  _buildWheelTris(cx, cy, cz, radius, width, segments, colorRGB, tris, baseBr=1.0) {
    const x0 = cx - width*0.5, x1 = cx + width*0.5;
    const ring0 = [], ring1 = [];
    for (let i=0;i<segments;i++) {
      const t = (i/segments) * Math.PI*2;
      const y = cy + radius * Math.sin(t);
      const z = cz + radius * Math.cos(t);
      ring0.push([x0, y, z]);
      ring1.push([x1, y, z]);
    }
    const center0 = [x0, cy, cz];
    const center1 = [x1, cy, cz];

    // Laterais (parede) – quads -> 2 tris
    for (let i=0;i<segments;i++) {
      const i2 = (i+1) % segments;
      const a = ring0[i], b = ring1[i], c = ring1[i2], d = ring0[i2];
      // tri1 (a,b,c)
      let br = this._shadeCam([a,b,c], baseBr);
      tris.push({ w:[a,b,c], rgb: colorRGB, br, key:'wheel' });
      // tri2 (a,c,d)
      br = this._shadeCam([a,c,d], baseBr);
      tris.push({ w:[a,c,d], rgb: colorRGB, br, key:'wheel' });
    }

    // Tampas (disc) – fans
    for (let i=1;i<segments-1;i++) {
      // tampa lado x0 (olhando de fora, ordem p/ normal externa)
      let a = center0, b = ring0[i], c = ring0[i+1];
      let br = this._shadeCam([a,b,c], baseBr*0.95);
      tris.push({ w:[a,b,c], rgb: colorRGB, br, key:'wheel' });

      // tampa lado x1
      a = center1; b = ring1[i+1]; c = ring1[i];
      br = this._shadeCam([a,b,c], baseBr*0.95);
      tris.push({ w:[a,b,c], rgb: colorRGB, br, key:'wheel' });
    }
  }

  // ── Main draw ─────────────────────────────────────────────────────────────
  draw() {
    const { cv, ctx, cam, W, H, dpr, placed, selId, an, ghost } = this;
    if (!W || !H) return;

    cv.width  = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'source-over';

    const proj = makeProj(cam, W, H);
    const p  = (x, y, z) => proj(x, y, z);

    // Dimensões derivadas
    const wheelR = clamp((TRUCK.h || 270) * WHEEL_R_REL, WHEEL_R_MIN, WHEEL_R_MAX);
    const axleY  = -wheelR; // centro do pneu no eixo; topo encosta no piso (y=0)
    const wheelXOff = Math.max(10, (TRUCK.w || 240) * WHEEL_X_OFFSET_REL);
    const axlesZ = this._getAxles();

    const cabD = clamp((TRUCK.d || 1000) * CAB_D_REL, CAB_D_MIN, CAB_D_MAX);
    const cabH = clamp((TRUCK.h || 270) * CAB_H_REL, CAB_H_MIN, (TRUCK.h || 270) - 10);

    // ── Baú (wireframe) ────────────────────────────────────────────────────
    const C = [
      [0,0,0],[TRUCK.w,0,0],[TRUCK.w,TRUCK.h,0],[0,TRUCK.h,0],
      [0,0,TRUCK.d],[TRUCK.w,0,TRUCK.d],[TRUCK.w,TRUCK.h,TRUCK.d],[0,TRUCK.h,TRUCK.d]
    ].map(([x,y,z]) => p(x,y,z));
    ctx.strokeStyle = 'rgba(80,170,255,.30)';
    ctx.lineWidth   = 0.8;
    [[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]].forEach(([a,b]) => {
      ctx.beginPath(); ctx.moveTo(C[a].sx, C[a].sy); ctx.lineTo(C[b].sx, C[b].sy); ctx.stroke();
    });

    // ── Piso (grid) ────────────────────────────────────────────────────────
    ctx.strokeStyle = 'rgba(80,160,255,.06)';
    ctx.lineWidth   = 0.4;
    for (let x = 0; x <= TRUCK.w; x += 60) {
      const a = p(x,0,0), b = p(x,0,TRUCK.d);
      ctx.beginPath(); ctx.moveTo(a.sx,a.sy); ctx.lineTo(b.sx,b.sy); ctx.stroke();
    }
    for (let z = 0; z <= TRUCK.d; z += 120) {
      const a = p(0,0,z), b = p(TRUCK.w,0,z);
      ctx.beginPath(); ctx.moveTo(a.sx,a.sy); ctx.lineTo(b.sx,b.sy); ctx.stroke();
    }

    // ── Eixos (na altura do centro da roda) ────────────────────────────────
    for (const az of axlesZ) {
      ctx.strokeStyle = 'rgba(244,162,97,.55)';
      ctx.lineWidth   = 1.4;
      ctx.setLineDash([6, 4]);
      const a = p(0,axleY,az), b = p(TRUCK.w,axleY,az);
      ctx.beginPath(); ctx.moveTo(a.sx,a.sy); ctx.lineTo(b.sx,b.sy); ctx.stroke();
      ctx.setLineDash([]);
    }

    // ── Lista de triângulos para painter por triângulo ─────────────────────
    const tris = [];

    // Helper: empilha QUAD como 2 triangles, usando brilho constante
    const pushQuad = (verts, idx4, rgb, br, key='box') => {
      const [i0,i1,i2,i3] = idx4;
      const P0w = verts[i0], P1w = verts[i1], P2w = verts[i2], P3w = verts[i3];
      const P0 = p(...P0w), P1 = p(...P1w), P2 = p(...P2w), P3 = p(...P3w);
      tris.push({ w:[P0w,P1w,P2w], p:[P0,P1,P2], rgb, br, key });
      tris.push({ w:[P0w,P2w,P3w], p:[P0,P2,P3], rgb, br, key });
    };

    // ── Cabine (à frente do baú) ───────────────────────────────────────────
    {
      const z0 = -cabD, z1 = 0;
      const h  = cabH;
      const V = [
        [0,  0, z0],[TRUCK.w,0, z0],[TRUCK.w,h, z0],[0,  h, z0],
        [0,  0, z1],[TRUCK.w,0, z1],[TRUCK.w,h, z1],[0,  h, z1],
      ];
      const faces = [
        { v:[4,5,6,7], br:0.92 }, // perto do baú
        { v:[1,5,6,2], br:0.70 }, // direita
        { v:[0,1,2,3], br:0.50 }, // frente
        { v:[0,4,7,3], br:0.70 }, // esquerda
        { v:[3,2,6,7], br:0.85 }, // topo
        { v:[0,1,5,4], br:0.35 }, // base
      ];
      const rgb = [31,43,61];
      faces.forEach(f => pushQuad(V, f.v, rgb, f.br, 'cab'));
    }

    // ── Caixas (faces -> triângulos; sem culling) ──────────────────────────
    const boxesSorted = [...placed].sort((a,b) =>
      (p(a.x+a.w/2, a.y+a.h/2, a.z+a.d/2).pz - p(b.x+b.w/2, b.y+b.h/2, b.z+b.d/2).pz)
    );
    for (const box of boxesSorted) {
      const V = [
        [box.x,       box.y,       box.z],
        [box.x+box.w, box.y,       box.z],
        [box.x+box.w, box.y+box.h, box.z],
        [box.x,       box.y+box.h, box.z],
        [box.x,       box.y,       box.z+box.d],
        [box.x+box.w, box.y,       box.z+box.d],
        [box.x+box.w, box.y+box.h, box.z+box.d],
        [box.x,       box.y+box.h, box.z+box.d],
      ];
      const faces = [
        { v:[4,5,6,7], br:1.00 },
        { v:[1,5,6,2], br:0.68 },
        { v:[0,1,2,3], br:0.48 },
        { v:[0,4,7,3], br:0.68 },
        { v:[3,2,6,7], br:0.86 },
        { v:[0,1,5,4], br:0.34 },
      ];
      const rgb = [
        parseInt(box.color.slice(1,3),16),
        parseInt(box.color.slice(3,5),16),
        parseInt(box.color.slice(5,7),16)
      ];
      const key = (box.id === this.selId ? 'sel' : (box.stackable===false ? 'ns' : 'box'));
      faces.forEach(f => pushQuad(V, f.v, rgb, f.br, key));
    }

    // ── Rodas (cilindros 3D; entram como triângulos no painter) ------------
    const wheelRGB = [211, 211, 211]; // cor base do pneu (bem escuro azul/cinza)
    // ── Rodas (cilindros 3D; entram como triângulos no painter) ------------

    // Largura do pneu e gap entre duals (reguláveis)
    const tireWidth = WHEEL_WIDTH;           // largura do pneu (cm)
    const dualGap   = 8;                     // distância de “ar” entre os dois pneus (cm)

    // Para cada eixo definido
    for (const az of axlesZ) {
      // Lados: esquerdo e direito
      const sides = [
        { side: 'L', xBase: wheelXOff },
        { side: 'R', xBase: TRUCK.w - wheelXOff }
      ];

      // Se quer duplo rodado (normalmente para eixo(s) traseiro(s)):
      // Defina por regra simples: eixos atrás de 50% do comprimento têm dual.
      const isRear = az > (TRUCK.d || 1) * 0.5;
      const useDual = isRear;  // mude pra true/false se quiser forçar

      for (const s of sides) {
        if (useDual) {
          // duplo rodado = dois pneus no mesmo eixo, LATERALMENTE (X)
          const half = tireWidth / 2;
          const xInner = s.xBase - (dualGap/2 + half); // pneu interno
          const xOuter = s.xBase + (dualGap/2 + half); // pneu externo

          // interno
          this._buildWheelTris(
            xInner, axleY, az,
            wheelR, tireWidth, WHEEL_SEGMENTS,
            wheelRGB,
            tris,
            1.0
          );
          // externo
          this._buildWheelTris(
            xOuter, axleY, az,
            wheelR, tireWidth, WHEEL_SEGMENTS,
            wheelRGB,
            tris,
            1.0
          );
        } else {
          // pneu simples (dianteiro, por exemplo)
          this._buildWheelTris(
            s.xBase, axleY, az,
            wheelR, tireWidth, WHEEL_SEGMENTS,
            wheelRGB,
            tris,
            1.0
          );
        }
      }
    }

    // Projeta e calcula profundidade (se ainda não calculado)
    for (const t of tris) {
      if (!t.p) {
        t.p = t.w.map(([x,y,z]) => p(x,y,z));
      }
      t.depth = avgDepth(t.p);
    }

    // Ordena por profundidade (fundo -> frente) com ligeiro tie-break
    tris.sort((A,B) => (B.depth - A.depth) || (A.key > B.key ? 1 : -1));

    // Pinta
    for (const t of tris) {
      const col = `rgba(${(t.rgb[0]*t.br)|0},${(t.rgb[1]*t.br)|0},${(t.rgb[2]*t.br)|0},1)`;
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(t.p[0].sx, t.p[0].sy);
      ctx.lineTo(t.p[1].sx, t.p[1].sy);
      ctx.lineTo(t.p[2].sx, t.p[2].sy);
      ctx.closePath();
      ctx.fill();

      // contornos finos para caixas selecionadas e não-empilháveis
      if (t.key === 'sel') {
        ctx.strokeStyle = 'rgba(255,255,255,1)';
        ctx.lineWidth = 1.0; ctx.stroke();
      } else if (t.key === 'ns') {
        ctx.strokeStyle = 'rgba(255,170,0,0.9)';
        ctx.lineWidth = 0.9; ctx.stroke();
      }
      // rodas não recebem stroke para manter sólido/limpo
    }

    // ── Labels e marca non-stack (por cima) --------------------------------
    for (const box of boxesSorted) {
      const ns  = box.stackable === false;

      // ── Labels das caixas (opcional) ─────────────────────────────────────────
    if (this.showLabels) {
      for (const box of boxesSorted) {
        const sel = box.id === selId;

        const cen = p(box.x+box.w/2, box.y+box.h/2, box.z+box.d/2);
        const ps  = Math.max(0.6, Math.min(1.5, 1100 / Math.max(cen.pz, 400)));

        // contorno sutíl para legibilidade (opcional)
        /*
        ctx.strokeStyle = 'rgba(0,0,0,0.35)';
        ctx.lineWidth = 2;
        ctx.font         = `600 ${Math.round((sel?14:12)*ps)}px 'Inter','Segoe UI',sans-serif`;
        ctx.textAlign    = 'center';
        ctx.textBaseline = 'middle';
        ctx.strokeText((box.label || ''), cen.sx, cen.sy);
        */

        ctx.fillStyle    = 'rgba(255,255,255,.95)';
        ctx.font         = `600 ${Math.round((sel?14:12)*ps)}px 'Inter','Segoe UI',sans-serif`;
        ctx.textAlign    = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText((box.label || ''), cen.sx, cen.sy);
      }
    }

      if (ns) {
        const p3 = p(box.x,       box.y+box.h, box.z);
        const p2 = p(box.x+box.w, box.y+box.h, box.z);
        const p6 = p(box.x+box.w, box.y+box.h, box.z+box.d);
        const p7 = p(box.x,       box.y+box.h, box.z+box.d);
        ctx.strokeStyle = 'rgba(255,155,0,.9)';
        ctx.lineWidth   = 1.2;
        ctx.setLineDash([5,4]);
        ctx.beginPath(); ctx.moveTo(p3.sx,p3.sy); ctx.lineTo(p6.sx,p6.sy); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(p2.sx,p2.sy); ctx.lineTo(p7.sx,p7.sy); ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // ── Centro de massa -----------------------------------------------------
    if (an && an.cog) {
      const { x, y, z } = an.cog;
      const cp = p(x,y,z), cf = p(x,0,z);
      ctx.strokeStyle = 'rgba(255,70,70,.6)';
      ctx.lineWidth   = 1;
      ctx.setLineDash([4,3]);
      ctx.beginPath(); ctx.moveTo(cp.sx,cp.sy); ctx.lineTo(cf.sx,cf.sy); ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath(); ctx.arc(cp.sx, cp.sy, 7, 0, Math.PI*2);
      ctx.fillStyle = 'rgba(255,50,50,.2)'; ctx.fill();
      ctx.strokeStyle = '#f87171'; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle    = '#fca5a5';
      ctx.font         = "700 11px 'Inter',sans-serif";
      ctx.textAlign    = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('CoG', cp.sx, cp.sy - 15);
    }

    // ── Eixos do mundo ------------------------------------------------------
    const O = p(0,0,0);
    [[80,0,0,'#f87171','X'],[0,80,0,'#4ade80','Y'],[0,0,80,'#60a5fa','Z']].forEach(([x,y,z,col,lbl]) => {
      const P = p(x,y,z);
      ctx.strokeStyle = col;
      ctx.lineWidth   = 2;
      ctx.beginPath(); ctx.moveTo(O.sx,O.sy); ctx.lineTo(P.sx,P.sy); ctx.stroke();
      ctx.fillStyle    = col;
      ctx.font         = "700 12px 'Inter',sans-serif";
      ctx.textAlign    = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(lbl, P.sx + 5, P.sy - 4);
    });

    // ── Ghost de arrasto ----------------------------------------------------
    if (this.ghost) {
      const g  = this.ghost;
      const gp = [
        [g.x,      g.y,      g.z],       [g.x+g.w, g.y,      g.z],
        [g.x+g.w, g.y+g.h, g.z],       [g.x,      g.y+g.h, g.z],
        [g.x,      g.y,      g.z+g.d],  [g.x+g.w, g.y,      g.z+g.d],
        [g.x+g.w, g.y+g.h, g.z+g.d],  [g.x,      g.y+g.h, g.z+g.d],
      ].map(([x,y,z]) => p(x,y,z));
      [[4,5,6,7],[1,5,6,2],[0,1,2,3],[0,4,7,3],[3,2,6,7],[0,1,5,4]].forEach(v => {
        ctx.fillStyle   = 'rgba(100,200,255,.15)';
        ctx.strokeStyle = 'rgba(100,200,255,.55)';
        ctx.lineWidth   = 0.8;
        ctx.beginPath();
        ctx.moveTo(gp[v[0]].sx, gp[v[0]].sy);
        v.slice(1).forEach(i => ctx.lineTo(gp[i].sx, gp[i].sy));
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      });
    }
  }
}