/* app.js – Freight Planner frontend controller
   Depends on: canvas3d.js, TRUCK constant from template              */

   'use strict';

   // ── Constants ─────────────────────────────────────────────────────────────────
   const COLORS = [
     '#E63946','#F4A261','#2A9D8F','#457B9D','#A8DADC','#E9C46A','#6A4C93',
     '#F77F00','#4CC9F0','#80B918','#FF6B6B','#48CAE4','#C77DFF','#70E000',
     '#FB8500','#06D6A0','#EF476F','#FFD166','#118AB2','#B5838D',
   ];
   
   // ── App state ─────────────────────────────────────────────────────────────────
   const state = {
     packages : [],
     placed   : [],
     selId    : null,
     editPkgId: null,
     addType  : 'pkg',   // 'pkg' | 'custom'
     stkOn    : true,
     rotOn    : true,
     editTab  : 'pos',
   
     // Veículos
     vehicles : [],
     editVehId: null,
     truck    : TRUCK,
     showLabels: (localStorage.getItem('fp_showLabels') ?? '1') === '1',
   };
   window.TRUCK = state.truck; // Canvas3D lê TRUCK global
   
   // ── Canvas instance ───────────────────────────────────────────────────────────
   const canvas = new Canvas3D('cv', 'viewport');
   canvas.onSelect  = (id) => selectBox(id);
   canvas.onMoveBox = (id, pos) => apiMoveBox(id, pos);
   canvas.showLabels = state.showLabels;
   // ── Helpers ───────────────────────────────────────────────────────────────────
   const $  = id => document.getElementById(id);
   
    const val = id => {
      const el = $(id);
      if (!el) return '';
      const v = (el.value ?? '').toString();
      return v.trim();
    };

   
    // Retorna 0 se não existir ou não for número
    const num = id => {
      const v = parseFloat(val(id));
      return Number.isFinite(v) ? v : 0;
    };

   
   async function api(method, url, body) {
     const opts = { method, headers: { 'Content-Type': 'application/json' } };
     if (body !== undefined) opts.body = JSON.stringify(body);
     const res = await fetch(url, opts);
     return res.json();
   }
   
   // ── Boot ──────────────────────────────────────────────────────────────────────
   document.addEventListener('DOMContentLoaded', async () => {
     await loadVehicles();
     await loadCurrentVehicle();
     updateOverlay();
     await loadPackages();
     await loadPlaced();
     bindUI();
     const lblTog = $('togLabels');
     if (lblTog) lblTog.dataset.on = state.showLabels ? '1' : '0';

   });
   
   // ── Data loaders ─────────────────────────────────────────────────────────────
   async function loadPackages() {
     state.packages = await api('GET', '/api/packages');
     renderPackages();
     renderPkgSelect();
   }
   
   async function loadPlaced() {
     const data = await api('GET', '/api/placed');
     state.placed = data.placed;
     canvas.placed = state.placed;
     canvas.an = data.analytics;
     canvas.draw();
     updateAnalytics(data.analytics);
     renderVolList();
   }
   
   async function loadVehicles() {
     state.vehicles = await api('GET', '/api/vehicles');
     renderVehicles();
   }
   
   async function loadCurrentVehicle() {
     const v = await api('GET', '/api/vehicle');
     setTruck(v);
   }
   
   function setTruck(truck) {
     state.truck  = truck;
     window.TRUCK = truck;
     canvas.draw();
     updateOverlay();
   }
   
   function updateOverlay() {
     const t = state.truck || {};
     const m3 = ((t.w || 0) * (t.h || 0) * (t.d || 0) / 1e6).toFixed(1);
     $('ov-name').textContent = t.name || 'Caminhão';
     $('ov-size').textContent = `${t.w}×${t.h}×${t.d} cm · ${m3} m³`;
     $('ov-max').textContent  = `Carga máx: ${((t.maxWeight || 0)/1000).toFixed(1)} t`;
   }
   
   // ── Tab switching ─────────────────────────────────────────────────────────────
   function bindUI() {
     // Header tabs
     document.querySelectorAll('.tab-btn').forEach(btn => {
       btn.addEventListener('click', () => {
         const tab = btn.dataset.tab;
         document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
         btn.classList.add('active');
         document.querySelectorAll('.tab-pane').forEach(p => {
           p.classList.toggle('active', p.id === 'tab-' + tab);
           p.classList.toggle('hidden', p.id !== 'tab-' + tab);
         });
         if (tab === 'packages') renderPackages();
         if (tab === 'vehicles') renderVehicles();
       });
     });
   
     // ── Add form: type segmented control ──────────────────────────────────────
     document.querySelectorAll('#type-seg .seg-btn').forEach(btn => {
       btn.addEventListener('click', () => {
         document.querySelectorAll('#type-seg .seg-btn').forEach(b => b.classList.remove('active'));
         btn.classList.add('active');
         state.addType = btn.dataset.v;
         $('wrap-pkg').classList.toggle('hidden', state.addType !== 'pkg');
         $('wrap-custom').classList.toggle('hidden', state.addType !== 'custom');
       });
     });
   
     // Package select → hint
     $('sel-pkg').addEventListener('change', () => {
       const pkg = state.packages.find(p => p.id === $('sel-pkg').value);
       $('pkg-hint').textContent = pkg
         ? `Tara ${pkg.tare}kg · ${(pkg.w * pkg.h * pkg.d / 1e6).toFixed(3)} m³`
         : '';
     });
   
     // ── Toggles ───────────────────────────────────────────────────────────────
     bindToggle('togStk', on => {
       state.stkOn = on;
       $('stkLbl').textContent = on ? 'Empilhável'     : 'Não empilhável';
       $('stkSub').textContent = on ? 'Permite volumes acima' : 'Bloqueia empilhamento';
     });
     bindToggle('togRot', on => {
       state.rotOn = on;
       $('rotLbl').textContent = on ? 'Rotações 3D (6 eixos)' : 'Rotações 3D (desabilitado)';
     });

     // ── Toggle: mostrar rótulos no 3D ──────────────────────────────────────────
      bindToggle('togLabels', on => {
        state.showLabels = on;
        localStorage.setItem('fp_showLabels', on ? '1' : '0');
        $('lblLbl').textContent = on ? 'Exibir rótulos no 3D' : 'Ocultar rótulos no 3D';
        $('lblSub').textContent = on ? 'Mostra o nome de cada caixa' : 'Esconde o nome de cada caixa';
        canvas.showLabels = on;
        canvas.draw();
      });

      // Atalho de teclado: tecla "L" alterna rótulos (só na aba Planejamento ativa)
      document.addEventListener('keydown', (e) => {
        if (e.key.toLowerCase() === 'l') {
          const panePlan = document.getElementById('tab-plan');
          const onPlan = panePlan && panePlan.classList.contains('active');
          if (!onPlan) return;
          const tog = $('togLabels');
          if (!tog) return;
          const newOn = tog.dataset.on === '1' ? '0' : '1';
          tog.dataset.on = newOn;
          // dispara lógica do toggle
          state.showLabels = newOn === '1';
          localStorage.setItem('fp_showLabels', state.showLabels ? '1' : '0');
          $('lblLbl').textContent = state.showLabels ? 'Exibir rótulos no 3D' : 'Ocultar rótulos no 3D';
          $('lblSub').textContent = state.showLabels ? 'Mostra o nome de cada caixa' : 'Esconde o nome de cada caixa';
          canvas.showLabels = state.showLabels;
          canvas.draw();
        }
      });
   
     // ── Add boxes ─────────────────────────────────────────────────────────────
     $('btnAdd').addEventListener('click', addBoxes);
   
     // ── Manual edit tabs ──────────────────────────────────────────────────────
     document.querySelectorAll('#edit-seg .seg-btn').forEach(btn => {
       btn.addEventListener('click', () => {
         document.querySelectorAll('#edit-seg .seg-btn').forEach(b => b.classList.remove('active'));
         btn.classList.add('active');
         state.editTab = btn.dataset.etab;
         document.querySelectorAll('.etab').forEach(t => {
           t.classList.toggle('active', t.id === 'etab-' + state.editTab);
           t.classList.toggle('hidden', t.id !== 'etab-' + state.editTab);
         });
       });
     });
   
     // Position
     $('btnAPos').addEventListener('click', applyPosition);
     $('btnSnap').addEventListener('click', snapBox);
   
     // Dimensions
     $('btnADims').addEventListener('click', applyDimensions);
   
     // Props
     bindToggle('togEStk', on => {
       $('estkLbl').textContent = on ? 'Empilhável' : 'Não empilhável';
     });
     $('btnAProps').addEventListener('click', applyProps);
   
     // Remove box
     $('btnRemove').addEventListener('click', () => {
       if (state.selId) removeBox(state.selId);
     });
   
     // Clear all
     $('btnClear').addEventListener('click', async () => {
       await api('DELETE', '/api/placed');
       state.placed = []; state.selId = null;
       canvas.placed = []; canvas.selId = null; canvas.an = null; canvas.draw();
       updateAnalytics(null);
       renderVolList();
       hideEditSection();
     });
   
     // ── Packages tab ──────────────────────────────────────────────────────────
     $('btnSavePkg').addEventListener('click',   savePkg);
     $('btnCancelPkg').addEventListener('click', cancelEditPkg);
   
     // ── Vehicles tab ──────────────────────────────────────────────────────────
     $('btnSaveVeh').addEventListener('click',   saveVehicle);
     $('btnCancelVeh').addEventListener('click', cancelEditVeh);
   }
   
   // ── Toggle helper ─────────────────────────────────────────────────────────────
   function bindToggle(id, cb) {
     const el = $(id);
     el.addEventListener('click', () => {
       const on = el.dataset.on === '1' ? '0' : '1';
       el.dataset.on = on;
       cb(on === '1');
     });
   }
   function isToggleOn(id) { return $(id).dataset.on === '1'; }
   
   // ── Add boxes ─────────────────────────────────────────────────────────────────
   async function addBoxes() {
    const btn = $('btnAdd');
    let w, h, d, tare, pkgName;
  
    if (state.addType === 'pkg') {
      const sel = $('sel-pkg');
      const selVal = sel ? sel.value : '';
      const pkg = state.packages.find(p => p.id === selVal);
      if (!pkg) { showWarn('Selecione uma embalagem.'); return; }
      w = pkg.w; h = pkg.h; d = pkg.d; tare = pkg.tare; pkgName = pkg.name;
    } else {
      w = num('cW'); h = num('cH'); d = num('cD'); tare = 0; pkgName = 'Custom';
      if (!w || !h || !d) { showWarn('Informe as dimensões.'); return; }
    }
  
    hideWarn();
    btn.disabled    = true;
    btn.textContent = '⟳ Calculando...';
  
    // Leitura segura do novo campo “Empilhar até (níveis)”
    const maxLevelsEl = $('fMaxLevels');
    const maxLevels   = maxLevelsEl ? parseInt(maxLevelsEl.value, 10) : NaN;
  
    const qtyStr = $('fQty')?.value ?? '1';
    const body = {
      w, h, d, tare,
      netWeight  : num('fNet'),
      qty        : parseInt(qtyStr, 10) || 1,
      label      : val('fLabel'),
      stackable  : isToggleOn('togStk'),
      allowRotate: isToggleOn('togRot'),
      pkgName,
      // só envia se foi informado e é > 0
      ...(Number.isFinite(maxLevels) && maxLevels > 0 ? { maxLevels } : {})
    };
  
    try {
      const data = await api('POST', '/api/add_boxes', body);
  
      if (data.failed > 0) {
        showWarn(`${data.failed} volume(s) não couberam no caminhão.`);
      } else {
        hideWarn();
      }
  
      state.placed   = data.placed;
      canvas.placed  = state.placed;
      canvas.an      = data.analytics;
      canvas.draw();
      updateAnalytics(data.analytics);
      renderVolList();
  
      // Reset (mantém maxLevels para facilitar lotes repetidos)
      $('fLabel') && ( $('fLabel').value = '' );
      $('fQty')   && ( $('fQty').value   = '1' );
      $('fNet')   && ( $('fNet').value   = '0' );
    } catch (err) {
      console.error(err);
      showWarn('Falha ao adicionar: verifique a conexão/servidor.');
    } finally {
      btn.disabled    = false;
      btn.textContent = '▶ Adicionar à carga';
    }
  }
   
   // ── Select box ────────────────────────────────────────────────────────────────
   function selectBox(id) {
     state.selId    = id;
     canvas.selId   = id;
     canvas.updateCursor();
     canvas.draw();
     renderVolList();
   
     if (!id) { hideEditSection(); return; }
   
     const box = state.placed.find(b => b.id === id);
     if (!box) return;
   
     // Fill edit fields
     $('editTtl').textContent = '✎ ' + (box.label || 'Volume');
     $('eX').value = box.x.toFixed(1);
     $('eY').value = box.y.toFixed(1);
     $('eZ').value = box.z.toFixed(1);
     $('eW').value = box.w;
     $('eH').value = box.h;
     $('eD').value = box.d;
     $('eNet').value = box.netWeight ?? 0;
   
     const stk = box.stackable !== false;
     $('togEStk').dataset.on = stk ? '1' : '0';
     $('estkLbl').textContent = stk ? 'Empilhável' : 'Não empilhável';
   
     $('propsInfo').textContent =
       `Tara ${box.tare ?? 0}kg · Líq ${box.netWeight ?? 0}kg · Total ${(box.totalWeight ?? 0).toFixed(2)}kg`;
   
     // Rotation buttons
     buildRotBtns(box);
   
     $('editSec').classList.remove('hidden');
   }
   
   function hideEditSection() {
     $('editSec').classList.add('hidden');
   }
   
   // ── Build rotation buttons ────────────────────────────────────────────────────
   function buildRotBtns(box) {
     const container = $('rotBtns');
     container.innerHTML = '';
     const { w, h, d } = box;
     [
       { l:'W·H·D', dims:{w,h,d}       },
       { l:'W·D·H', dims:{w,h:d,d:h}   },
       { l:'H·W·D', dims:{w:h,h:w,d}   },
       { l:'H·D·W', dims:{w:h,h:d,d:w} },
       { l:'D·W·H', dims:{w:d,h:w,d:h} },
       { l:'D·H·W', dims:{w:d,h,d:w}   },
     ].forEach(({ l, dims }) => {
       const btn = document.createElement('button');
       btn.className   = 'rot-btn';
       btn.textContent = l;
       btn.addEventListener('click', async () => {
         const data = await api('PUT', `/api/placed/${state.selId}`, dims);
         syncFromResponse(data);
         $('eW').value = dims.w; $('eH').value = dims.h; $('eD').value = dims.d;
       });
       container.appendChild(btn);
     });
   }
   
   // ── Edit actions ──────────────────────────────────────────────────────────────
   async function applyPosition() {
     if (!state.selId) return;
     const data = await api('PUT', `/api/placed/${state.selId}`, {
       x: num('eX'), y: num('eY'), z: num('eZ'),
     });
     syncFromResponse(data);
   }
   
   async function snapBox() {
     if (!state.selId) return;
     const data = await api('POST', `/api/placed/${state.selId}/snap`);
     syncFromResponse(data);
     const box = state.placed.find(b => b.id === state.selId);
     if (box) $('eY').value = box.y.toFixed(1);
   }
   
   async function applyDimensions() {
     if (!state.selId) return;
     const data = await api('PUT', `/api/placed/${state.selId}`, {
       w: num('eW'), h: num('eH'), d: num('eD'),
     });
     syncFromResponse(data);
   }
   
   async function applyProps() {
     if (!state.selId) return;
     const data = await api('PUT', `/api/placed/${state.selId}`, {
       netWeight : num('eNet'),
       stackable : isToggleOn('togEStk'),
     });
     syncFromResponse(data);
     const box = state.placed.find(b => b.id === state.selId);
     if (box) $('propsInfo').textContent =
       `Tara ${box.tare ?? 0}kg · Líq ${box.netWeight ?? 0}kg · Total ${(box.totalWeight ?? 0).toFixed(2)}kg`;
   }
   
   async function apiMoveBox(id, pos) {
     const data = await api('PUT', `/api/placed/${id}`, { x: pos.x, z: pos.z });
     syncFromResponse(data);
   }
   
   async function removeBox(id) {
     const data = await api('DELETE', `/api/placed/${id}`);
     state.selId = null;
     canvas.selId = null;
     syncFromResponse(data);
     hideEditSection();
   }
   
   // ── Sync state from API response ──────────────────────────────────────────────
   function syncFromResponse(data) {
     if (!data.placed) return;
     state.placed  = data.placed;
     canvas.placed = state.placed;
     canvas.an     = data.analytics;
     canvas.draw();
     updateAnalytics(data.analytics);
     renderVolList();
     // Re-select para atualizar painel
     if (state.selId) selectBox(state.selId);
   }
   
   // ── Analytics panel ───────────────────────────────────────────────────────────
   function updateAnalytics(an) {
     $('sn').textContent  = an ? an.n  : 0;
     $('stw').innerHTML   = an ? `${an.tw.toFixed(0)}<span>kg</span>` : `0<span>kg</span>`;
     $('svp').innerHTML   = an ? `${an.vp.toFixed(1)}<span>%</span>`  : `0<span>%</span>`;
     $('sfr').innerHTML   = an ? `${(100-an.vp).toFixed(1)}<span>%</span>` : `100<span>%</span>`;
   
     if (!an) { $('gauges').classList.add('hidden'); return; }
     $('gauges').classList.remove('hidden');
   
     const t = state.truck || {};
     const MW = t.maxWeight     || 0;
     const MF = t.maxAxisFront  || 0;
     const MR = t.maxAxisRear   || 0;
   
     setGauge('gtw', an.tw,  MW || 1, `${an.tw.toFixed(0)} / ${MW} kg`);
     setGauge('gfl', an.fL,  MF || 1, `${an.fL.toFixed(0)} / ${MF} kg`);
     setGauge('grl', an.rL,  MR || 1, `${an.rL.toFixed(0)} / ${MR} kg`);
   
     const total = an.lW + an.rW || 1;
     const lp    = an.lW / total * 100;
     const diff  = Math.abs(lp - 50);
     const ok    = diff < 10;
   
     $('gbal').style.width    = lp.toFixed(1) + '%';
     $('gbal').style.background = ok ? '#2a9d8f' : '#f59e0b';
     $('gbal-v').textContent  = ok ? '✓ OK' : `⚠ ${diff.toFixed(0)}% desvio`;
     $('gbal-v').style.color  = ok ? '#2a9d8f' : '#f59e0b';
     $('bal-l').textContent   = `Esq ${lp.toFixed(0)}%`;
     $('bal-r').textContent   = `Dir ${(100-lp).toFixed(0)}%`;
   
     $('cog-txt').textContent = an.cog
       ? `CoG: x=${an.cog.x} y=${an.cog.y} z=${an.cog.z} cm`
       : '';
   }
   
   function setGauge(id, value, max, label) {
     const pct = Math.min(100, (value / (max || 1)) * 100);
     const col = pct > 95 ? '#f87171' : pct > 75 ? '#f59e0b' : null;
     const bar = $(id);
     bar.style.width = pct.toFixed(1) + '%';
     if (col) { bar.style.setProperty('--c', col); bar.style.background = col; }
     else { bar.style.background = bar.style.getPropertyValue('--c') || ''; }
     $(id + '-v').textContent = label;
     $(id + '-v').style.color = col || '#2a9d8f';
   }
   
   // ── Volume list ───────────────────────────────────────────────────────────────
   function renderVolList() {
     const list = $('volList');
     $('volCount').textContent = `Volumes (${state.placed.length})`;
     $('btnClear').classList.toggle('hidden', state.placed.length === 0);
   
     if (!state.placed.length) {
       list.innerHTML = '<div class="empty-msg">Nenhum volume adicionado</div>';
       return;
     }
   
     list.innerHTML = '';
     state.placed.forEach(box => {
       const div = document.createElement('div');
       div.className = 'vol-item' + (box.id === state.selId ? ' selected' : '');
       div.innerHTML = `
         <div class="vol-dot" style="background:${box.color}"></div>
         <span class="vol-name">${escHtml(box.label)}</span>
         ${box.stackable === false ? '<span class="vol-ns">⊘</span>' : ''}
         <span class="vol-wt">${(box.totalWeight ?? 0).toFixed(1)}kg</span>
         <button class="vol-del" data-id="${box.id}" title="Remover">✕</button>
       `;
       div.addEventListener('click', (e) => {
         if (e.target.classList.contains('vol-del')) return;
         selectBox(box.id === state.selId ? null : box.id);
       });
       div.querySelector('.vol-del').addEventListener('click', (e) => {
         e.stopPropagation();
         removeBox(box.id);
       });
       list.appendChild(div);
     });
   }
   
   // ── Packages tab ──────────────────────────────────────────────────────────────
   function renderPackages() {
     const list = $('pkgList');
     list.innerHTML = '';
     state.packages.forEach((pkg, i) => {
       const row = document.createElement('div');
       row.className = 'pkg-row';
       row.innerHTML = `
         <div class="pkg-color" style="background:${COLORS[i % COLORS.length]}"></div>
         <span class="pkg-name">${escHtml(pkg.name)}</span>
         <span class="pkg-dims">${pkg.w}×${pkg.h}×${pkg.d} cm</span>
         <span class="pkg-tare">tara ${pkg.tare}kg</span>
         <button class="btn-danger-sm" data-action="edit"   data-id="${pkg.id}">Editar</button>
         <button class="btn-danger-sm" data-action="delete" data-id="${pkg.id}" style="color:#f87171">✕</button>
       `;
       row.querySelector('[data-action="edit"]').addEventListener('click', () => startEditPkg(pkg));
       row.querySelector('[data-action="delete"]').addEventListener('click', () => deletePkg(pkg.id));
       list.appendChild(row);
     });
   }
   
   function renderPkgSelect() {
     const sel = $('sel-pkg');
     const cur = sel.value;
     sel.innerHTML = '<option value="">Selecione...</option>';
     state.packages.forEach(p => {
       const opt = document.createElement('option');
       opt.value       = p.id;
       opt.textContent = `${p.name} (${p.w}×${p.h}×${p.d})`;
       sel.appendChild(opt);
     });
     sel.value = cur;
   }
   
   async function savePkg() {
     const name = val('pName');
     const w    = num('pW'); const h = num('pH'); const d = num('pD');
     const tare = num('pTare');
     if (!name || !w || !h || !d) return;
   
     if (state.editPkgId) {
       await api('PUT', `/api/packages/${state.editPkgId}`, { name, w, h, d, tare });
       cancelEditPkg();
     } else {
       const pkg = await api('POST', '/api/packages', { name, w, h, d, tare });
       state.packages.push(pkg);
     }
   
     await loadPackages();
     clearPkgForm();
   }
   
   function startEditPkg(pkg) {
     state.editPkgId      = pkg.id;
     $('pName').value     = pkg.name;
     $('pW').value        = pkg.w;
     $('pH').value        = pkg.h;
     $('pD').value        = pkg.d;
     $('pTare').value     = pkg.tare;
     $('btnSavePkg').textContent = '✓ Atualizar';
     $('btnCancelPkg').classList.remove('hidden');
   }
   
   function cancelEditPkg() {
     state.editPkgId = null;
     $('btnSavePkg').textContent = '+ Adicionar';
     $('btnCancelPkg').classList.add('hidden');
     clearPkgForm();
   }
   
   function clearPkgForm() {
     ['pName','pW','pH','pD','pTare'].forEach(id => $(id).value = '');
   }
   
   async function deletePkg(id) {
     await api('DELETE', `/api/packages/${id}`);
     state.packages = state.packages.filter(p => p.id !== id);
     renderPackages();
     renderPkgSelect();
   }
   
   // ── Vehicles tab ──────────────────────────────────────────────────────────────
   function renderVehicles() {
     const list = $('vehList');
     list.innerHTML = '';
     if (!state.vehicles.length) {
       list.innerHTML = '<div class="empty-msg">Nenhum veículo cadastrado</div>';
       return;
     }
     state.vehicles.forEach(v => {
       const row = document.createElement('div');
       row.className = 'pkg-row';
       const isSel = v.id === (state.truck?.id);
       row.innerHTML = `
         <span class="pkg-name">${escHtml(v.name)}</span>
         <span class="pkg-dims">${v.w}×${v.h}×${v.d} cm</span>
         <span class="pkg-tare">cap. ${v.maxWeight ?? 0}kg</span>
         <button class="btn-danger-sm" data-act="select" data-id="${v.id}" style="color:${isSel ? '#2a9d8f' : '#38bdf8'}">${isSel ? '✓ Selecionado' : 'Selecionar'}</button>
         <button class="btn-danger-sm" data-act="edit"   data-id="${v.id}">Editar</button>
         <button class="btn-danger-sm" data-act="del"    data-id="${v.id}" style="color:#f87171">✕</button>
       `;
       row.querySelector('[data-act="select"]').addEventListener('click', () => selectVehicle(v.id));
       row.querySelector('[data-act="edit"]').addEventListener('click', () => startEditVeh(v));
       row.querySelector('[data-act="del"]').addEventListener('click', () => deleteVehicle(v.id));
       list.appendChild(row);
     });
   }
   
   function startEditVeh(v) {
     state.editVehId = v.id;
     $('vName').value = v.name;
     $('vW').value    = v.w;
     $('vH').value    = v.h;
     $('vD').value    = v.d;
     $('vMax').value  = v.maxWeight ?? 0;
     $('vF').value    = v.maxAxisFront ?? 0;
     $('vR').value    = v.maxAxisRear ?? 0;
     $('btnSaveVeh').textContent = '✓ Atualizar';
     $('btnCancelVeh').classList.remove('hidden');
   }
   
   function cancelEditVeh() {
     state.editVehId = null;
     ['vName','vW','vH','vD','vMax','vF','vR'].forEach(id => $(id).value = '');
     $('btnSaveVeh').textContent = '+ Salvar';
     $('btnCancelVeh').classList.add('hidden');
   }
   
   async function saveVehicle() {
     const name = val('vName');
     const w    = num('vW'), h = num('vH'), d = num('vD');
     const max  = num('vMax'), fl = num('vF'), rl = num('vR');
     if (!name || !w || !h || !d) return;
   
     if (state.editVehId) {
       await api('PUT', `/api/vehicles/${state.editVehId}`, {
         name, w, h, d, maxWeight: max, maxAxisFront: fl, maxAxisRear: rl
       });
       cancelEditVeh();
     } else {
       await api('POST', '/api/vehicles', {
         name, w, h, d, maxWeight: max, maxAxisFront: fl, maxAxisRear: rl
       });
     }
     await loadVehicles();
   }
   
   async function deleteVehicle(id) {
     await api('DELETE', `/api/vehicles/${id}`);
     await loadVehicles();
     await loadCurrentVehicle();
     await loadPlaced(); // zera após deletar/trocar
   }
   
   async function selectVehicle(id) {
     const res = await api('POST', '/api/vehicle/select', { id });
     if (!res.ok) return;
     setTruck(res.vehicle);
     // Limpa estado local
     state.placed = [];
     canvas.placed = [];
     canvas.selId  = null;
     canvas.an     = null;
     canvas.draw();
     renderVolList();
     updateAnalytics(null);
     await loadVehicles(); // atualiza "Selecionado"
   }
   
   // ── Warn helpers ──────────────────────────────────────────────────────────────
   function showWarn(msg) {
     const el = $('add-warn');
     el.textContent = '⚠ ' + msg;
     el.classList.remove('hidden');
   }
   function hideWarn() {
     $('add-warn').classList.add('hidden');
   }
   
   // ── Misc ──────────────────────────────────────────────────────────────────────
   function escHtml(s) {
     return String(s ?? '')
       .replace(/&/g,'&amp;').replace(/</g,'&lt;')
       .replace(/>/g,'&gt;').replace(/"/g,'&quot;');
   }