'use strict';
const APP_TITLE = 'ПЛК «Шиповка»';

const generateId = () => (typeof crypto !== 'undefined' && crypto.randomUUID) 
  ? crypto.randomUUID() 
  : String(Date.now()) + '_' + Math.floor(Math.random() * 100000);

function parseLocalDate(dateStr) {
  if (!dateStr) return null;
  const [y, m, d] = dateStr.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d);
}

/* ══════════════════════════════════════════════════
   УТИЛИТЫ (общие)
══════════════════════════════════════════════════ */
function el(id)  { return document.getElementById(id); }
function pad(n)  { return String(n).padStart(2,'0'); }
function escH(s) {
  if (s == null) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(msg, type='info', duration=3200) {
  const icons = {success:'✓',error:'✕',warning:'⚠',info:'ℹ'};
  const t = document.createElement('div');
  t.className = 'toast t-' + type;
  t.innerHTML = `<span>${icons[type]||'ℹ'}</span><span>${escH(msg)}</span>`;
  el('toastBox').appendChild(t);
  setTimeout(() => {
    t.style.transition = 'all .28s ease';
    t.style.opacity = '0'; t.style.transform = 'translateX(110%)';
    setTimeout(() => t.remove(), 300);
  }, duration);
}

function openModal(id) {
  const m = el(id); m.classList.add('active');
  const b = m.querySelector('.modal-box');
  if (b) { b.style.animation='none'; b.offsetHeight; b.style.animation=''; }
}
function closeModal(id) { el(id).classList.remove('active'); }

function setProgress(p) { const b=el('pbar'); if(b) b.style.width=p+'%'; }

function downloadText(text, name, mime) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text],{type:mime}));
  a.download = name;
  document.body.appendChild(a); a.click();
  document.body.removeChild(a); URL.revokeObjectURL(a.href);
}

function debounce(fn, ms) {
  let t; return function(...a) { clearTimeout(t); t=setTimeout(()=>fn.apply(null,a),ms); };
}

// Часы
function updateClock() {
  const t = el('hdrTime');
  if (t) t.textContent = new Date().toLocaleString('ru-RU',{
    day:'2-digit',month:'2-digit',year:'numeric',
    hour:'2-digit',minute:'2-digit',second:'2-digit'
  });
}
setInterval(updateClock, 1000);
updateClock();

/* ══════════════════════════════════════════════════
   НАВИГАЦИЯ МОДУЛЕЙ
══════════════════════════════════════════════════ */
function switchModule(id) {
  document.querySelectorAll('.module-tab').forEach((t,i) => {
    t.classList.toggle('active', ['nz','dl'][i]===id);
  });
  document.querySelectorAll('.module-panel').forEach(p => {
    p.classList.toggle('active', p.id==='module-'+id);
  });
  el('hdrActionsNZ').style.display = id==='nz' ? 'flex' : 'none';
  el('hdrActionsDL').style.display = id==='dl' ? 'flex' : 'none';
  el('hdrModuleName').textContent   = id==='nz' ? 'Наряд-заказы' : 'Дислокация и подсыл';
  if (id==='dl') DL_renderAll();
  if (id==='nz') {
    // Сброс фильтра оператора при возврате на вкладку НЗ
    NZ.fOperator='';
    const opSel=el('NZ_filterOperator'); if(opSel) opSel.value='';
    NZ_renderAll();
  }
}

function switchSubTab(id) {
  document.querySelectorAll('.sub-tab').forEach((t,i) => {
    t.classList.toggle('active', ['dislo','decade','repair','events','turnover'][i]===id);
  });
  document.querySelectorAll('.sub-panel').forEach(p => {
    p.classList.toggle('active', p.id==='sub-'+id);
  });
  DL_renderAll();
  if(id==='turnover') DL_renderTurnover();
}

/* ══════════════════════════════════════════════════
   ESC + click-outside для модалок
══════════════════════════════════════════════════ */
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    const activeModals = document.querySelectorAll('.modal-ov.active');
    if (activeModals.length > 0) {
      activeModals.forEach(m => m.classList.remove('active'));
    } else {
      NZ_resetFilters();
      DL_resetContourFilters();
    }
  }
});
document.querySelectorAll('.modal-ov').forEach(ov => {
  ov.addEventListener('click', e => { if(e.target===ov) ov.classList.remove('active'); });
});

/* ══════════════════════════════════════════════════
   Общий plotLayout
══════════════════════════════════════════════════ */
const PLOT_LAYOUT = {
  paper_bgcolor:'transparent', plot_bgcolor:'transparent',
  font:{ family:'Manrope,sans-serif', color:'#7d8fa3', size:11 },
  margin:{ t:10, r:10, b:30, l:30 },
  legend:{ orientation:'h', y:-0.15, font:{size:10} }
};

/* ══════════════════════════════════════════════════════════════════
   ███  МОДУЛЬ 1: НАРЯД-ЗАКАЗЫ (NZ_*)
══════════════════════════════════════════════════════════════════ */
const NZ_STORE = {
  WAGONS:'plk_wagons_v8', PLANS:'plk_plans_v8',
  MONTH:'plk_month_v8'
};
let NZ = {
  wagons:[], plans:{d1:0,d2:0,d3:0},
  currentMonth:'',
  currentCommentId:null,
  currentStatusId:null,
  fDecade:'all', fTransition:'all', fText:'', fOperator:''
};

function NZ_sGet(k) { try{return localStorage.getItem(k);}catch(e){return null;} }
function NZ_sSet(k,v) {
  try{localStorage.setItem(k,v);return true;}
  catch(e){showToast('Инкогнито: данные не сохранятся','warning');return false;}
}

function NZ_init() {
  try {
    const sw=NZ_sGet(NZ_STORE.WAGONS); NZ.wagons=sw?JSON.parse(sw):[];
    const sp=NZ_sGet(NZ_STORE.PLANS);  if(sp) NZ.plans=JSON.parse(sp);
    NZ.currentMonth  = NZ_sGet(NZ_STORE.MONTH)||'';
    el('NZ_plan1').value=NZ.plans.d1 || 0;
    el('NZ_plan2').value=NZ.plans.d2 || 0;
    el('NZ_plan3').value=NZ.plans.d3 || 0;
    const today=new Date();
    const cm=NZ.currentMonth||(today.getFullYear()+'-'+pad(today.getMonth()+1));
    el('NZ_reportMonth').value=cm;
    if(!NZ.currentMonth){NZ.currentMonth=cm;NZ_sSet(NZ_STORE.MONTH,cm);}
  } catch(e){console.error('NZ_init:',e);}

  el('NZ_wagonForm').addEventListener('submit',e => {e.preventDefault();NZ_addWagon();});

  // Keyboard
  document.addEventListener('keydown',e => {
    if(e.ctrlKey&&e.key==='f'){
      e.preventDefault();
      const s=el('NZ_searchInput'); if(s){s.focus();s.select();}
    }
  });
}

function NZ_resetFilters(){
  const s = el('NZ_searchInput'); if(s) s.value = '';
  const d = el('NZ_filterDecade'); if(d) d.value = 'all';
  const tr = el('NZ_filterTransition'); if(tr) tr.value = 'all';
  const op = el('NZ_filterOperator'); if(op) op.value = '';
  NZ.fText = ''; NZ.fDecade = 'all'; NZ.fTransition = 'all'; NZ.fOperator = '';
  NZ_renderTable();
  showToast('Фильтры сброшены', 'info');
}

// NZ_debouncedFilter объявлена как function-обёртка для безопасного hoisting
function NZ_debouncedFilter() { _NZ_debFilter(); }
const _NZ_debFilter = debounce(() => {
  NZ.fText=(el('NZ_searchInput').value||'').toLowerCase().trim();
  NZ_renderTable();
},150);

// ── Авто-декада ──
function NZ_autoDetectDecade(){
  const d = el('NZ_arrivalDate').value;
  if(!d) return;
  const day = new Date(d).getDate();
  el('NZ_decade').value = day <= 10 ? '1' : day <= 20 ? '2' : '3';
  const mon = d.slice(0, 7);
  if(!mon) return;
  el('NZ_reportMonth').value = mon;
  // Синхронизируем NZ.currentMonth — source of truth
  if(mon !== NZ.currentMonth){
    NZ.currentMonth = mon;
    NZ_sSet(NZ_STORE.MONTH, mon);
    NZ_renderAll(); // обновить список вагонов для нового месяца
  }
}

// ── Добавить вагон ──
function NZ_addWagon(){
  setProgress(20);
  const num=el('NZ_wagonNum').value.trim();
  const op =el('NZ_operator').value.trim();
  const arr=el('NZ_arrivalDate').value;
  const dep=el('NZ_departureDate').value;
  const mon = el('NZ_reportMonth').value;
  NZ.currentMonth = mon; // держим state в sync
  if(!num||!op||!arr||!mon){showToast('Заполните обязательные поля','error');setProgress(0);return;}
  if(num.length!==8||isNaN(Number(num))){showToast('Номер вагона: 8 цифр','error');setProgress(0);return;}
  if(dep&&dep<arr){showToast('Дата отправки раньше прибытия','error');setProgress(0);return;}
  const w={
    id:generateId(), num, operator:op, reportMonth:mon,
    decade:parseInt(el('NZ_decade').value),
    cargoType:el('NZ_cargoType').value,
    arrivalDate:arr, departureDate:dep||'',
    status:dep?'Отправлен':'На ПЛК',
    isTransition:false, comment:''
  };
  w.isTransition=NZ_detectTransition(w);
  NZ.wagons.push(w);
  NZ_saveWagons(); NZ_renderAllFull();
  el('NZ_wagonForm').reset();
  el('NZ_reportMonth').value=NZ.currentMonth;
  setProgress(100); setTimeout(()=>setProgress(0),500);
  showToast(`Вагон ${num} добавлен`,'success');
}

function NZ_detectTransition({ arrivalDate, departureDate, reportMonth } = {}) {
  if (!arrivalDate || !departureDate) return false;
  const arrMon = arrivalDate.slice(0, 7);
  const depMon = departureDate.slice(0, 7);
  return arrMon !== depMon || arrMon !== reportMonth;
}

// Вагон считается фактом плана только если отправлен и НЕ забракован
function NZ_isFact({ status, cargoType } = {}) {
  return status === 'Отправлен' && cargoType !== 'Брак';
}

function NZ_deleteWagon(id){
  if(!confirm('Удалить вагон?')) return;
  NZ.wagons=NZ.wagons.filter(w => String(w.id)!==String(id));
  NZ_saveWagons(); NZ_renderAllFull();
  showToast('Вагон удалён','warning');
}

function NZ_toggleStatus(id){
  const w=NZ.wagons.find(w => String(w.id)===String(id)); if(!w) return;
  NZ.currentStatusId=String(id);
  el('st-wagon-num').value=w.num;
  el('st-current-status').value=w.status;
  el('st-new-status').value=w.status==='На ПЛК'?'Отправлен':'На ПЛК';
  el('st-departure-date').value=w.departureDate||new Date().toISOString().slice(0,10);
  el('st-cargo-type').value=w.cargoType;
  const d=NZ_calcDays(w);
  el('st-days-count').value=d!==null?d+' сут.':'—';
  // Предзаполняем декаду и месяц
  const depM = el('st-departure-month');
  const depDec = el('st-decade');
  if(depM){
    const depDate = w.departureDate||new Date().toISOString().slice(0,10);
    depM.value = depDate.slice(0,7);
    if(depDec){
      const day = new Date(depDate).getDate();
      depDec.value = day<=10?'1':day<=20?'2':'3';
    }
  }
  NZ_onStatusChange();
  openModal('statusModal');
}

function NZ_syncDepDateToDecade() {
  const depDate = el('st-departure-date').value;
  if (!depDate) return;
  const depM = el('st-departure-month');
  const depDec = el('st-decade');
  if (depM) depM.value = depDate.slice(0,7);
  if (depDec) {
    const day = new Date(depDate).getDate();
    depDec.value = day<=10?'1':day<=20?'2':'3';
  }
}

function NZ_onStatusChange(){
  const newSt=el('st-new-status').value;
  const dd=el('st-departure-date');
  const decRow=el('st-decade-row');
  if(newSt==='Отправлен'){
    dd.required=true; dd.style.opacity='1';
    if(decRow) decRow.style.display='grid';
  } else {
    dd.required=false; dd.style.opacity='0.5';
    if(decRow) decRow.style.display='none';
  }
}

function NZ_saveStatus() {
  const w = NZ.wagons.find(({ id }) => String(id) === String(NZ.currentStatusId)) ?? null;
  if (!w) return;
  const newSt   = el('st-new-status').value;
  const depDate = el('st-departure-date').value;
  const cargo   = el('st-cargo-type').value;
  if (newSt === 'Отправлен' && !depDate) {
    showToast('Укажите дату отправления', 'error');
    return;
  }
  Object.assign(w, {
    status:        newSt,
    cargoType:     cargo,
    departureDate: newSt === 'Отправлен' ? depDate : '',
  });
  // Обновляем декаду и месяц отчёта если пользователь изменил
  if (newSt === 'Отправлен') {
    const selDec = el('st-decade');
    const selMon = el('st-departure-month');
    if (selDec && selDec.value) w.decade = parseInt(selDec.value);
    if (selMon && selMon.value) w.reportMonth = selMon.value;
  }
  w.isTransition = NZ_detectTransition(w);
  NZ_saveWagons();
  NZ_renderAll();
  closeModal('statusModal');
  showToast('Статус обновлён', 'success');
}

function NZ_openCommentModal(id){
  const w=NZ.wagons.find(w => String(w.id)===String(id)); if(!w) return;
  NZ.currentCommentId=String(id);
  el('commentText').value=w.comment || '';
  openModal('commentModal');
}
function NZ_saveComment(){
  const w=NZ.wagons.find(w => String(w.id)===String(NZ.currentCommentId));
  if(w){w.comment=el('commentText').value.trim();NZ_saveWagons();NZ_renderAll();}
  closeModal('commentModal');
  showToast('Комментарий сохранён','success');
}

function NZ_savePlans(){
  NZ.plans={d1:parseInt(el('NZ_plan1').value)||0,d2:parseInt(el('NZ_plan2').value)||0,d3:parseInt(el('NZ_plan3').value)||0};
  NZ_sSet(NZ_STORE.PLANS,JSON.stringify(NZ.plans));
  NZ_renderAll();
}
function NZ_saveWagons(){NZ_sSet(NZ_STORE.WAGONS,JSON.stringify(NZ.wagons));}

function NZ_getMonthWagons(){
  // NZ.currentMonth — единственный source of truth для текущего рабочего месяца.
  // el('NZ_reportMonth').value используется только для отображения.
  const m = NZ.currentMonth || (el('NZ_reportMonth') || {}).value || '';
  return NZ.wagons.filter(w => w.reportMonth === m);
}
function NZ_filterWagons() {
  NZ.fDecade     = el('NZ_filterDecade').value;
  NZ.fTransition = el('NZ_filterTransition').value;
  NZ.fText       = (el('NZ_searchInput').value || '').toLowerCase().trim();
  NZ.fOperator   = (el('NZ_filterOperator') || {}).value || '';
  NZ_renderTable();
}
// Вызывается при явном выборе месяца пользователем
function NZ_changeMonth(){
  const mon = el('NZ_reportMonth').value;
  if(!mon) return;
  NZ.currentMonth = mon;
  NZ_sSet(NZ_STORE.MONTH, mon);
  NZ_renderAll();
}
function NZ_getFiltered() {
  const fDecade     = (el('NZ_filterDecade') || {}).value     || NZ.fDecade     || 'all';
  const fTransition = (el('NZ_filterTransition') || {}).value || NZ.fTransition || 'all';
  const fText       = ((el('NZ_searchInput') || {}).value     || NZ.fText || '').toLowerCase().trim();
  const fOp         = (el('NZ_filterOperator') || {}).value   || NZ.fOperator   || '';

  let ws = NZ_getMonthWagons();
  if (fDecade !== 'all')          ws = ws.filter(w => w.decade === parseInt(fDecade, 10));
  if (fTransition === 'regular')  ws = ws.filter(({ isTransition }) => !isTransition);
  if (fTransition === 'transition') ws = ws.filter(({ isTransition }) => isTransition);
  if (fOp)                        ws = ws.filter(({ operator }) => operator === fOp);
  if (fText) ws = ws.filter(({ num, operator, comment }) =>
    num.toLowerCase().includes(fText) ||
    operator.toLowerCase().includes(fText) ||
    (comment || '').toLowerCase().includes(fText)
  );
  return ws;
}

// ── Расчёт суток на станции (строго индивидуально) ──
function NZ_calcDays({ arrivalDate, departureDate } = {}) {
  if (!arrivalDate) return null;
  const arr = parseLocalDate(arrivalDate);
  if (!arr || isNaN(arr.getTime())) return null;
  let end;
  if (departureDate) {
    end = parseLocalDate(departureDate);
  } else {
    const now = new Date();
    end = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }
  if (!end || isNaN(end.getTime())) return null;
  const d = Math.round((end - arr) / 86400000);
  return d >= 0 ? d : null;
}
function NZ_daysCell(w){
  const d=NZ_calcDays(w);
  if(d===null) return '<span class="days-na">—</span>';
  const cls=d<=3?'days-ok':d<=7?'days-warn':'days-crit';
  const sfx='';
  return `<span class="${cls}">${d} сут.${sfx}</span>`;
}

// ── Бейджи ──
function NZ_statusBadge(s){
  if(s==='Отправлен')  return '<span class="badge b-green">✓ Отправлен</span>';
  if(s==='На ПЛК')      return '<span class="badge b-yellow">🏭 На ПЛК</span>';
  return `<span class="badge b-muted">${escH(s)}</span>`;
}
function NZ_cargoBadge(c){
  if(c==='Груженый') return '<span class="badge b-blue">📦 Груженый</span>';
  if(c==='Порожний') return '<span class="badge b-muted">□ Порожний</span>';
  if(c==='Брак')     return '<span class="badge b-red">⚠ Брак</span>';
  return `<span class="badge b-muted">${escH(c)}</span>`;
}
function NZ_decadeBadge(d){
  const cl={1:'b-blue',2:'b-purple',3:'b-yellow'};
  return `<span class="badge ${cl[d]||'b-muted'}">${d}-я</span>`;
}

// ── Рендер таблицы ──
function NZ_renderTable(){
  const ws=NZ_getFiltered();
  el('NZ_totalCount').textContent=ws.length+' вагонов';
  if(!ws.length){
    el('NZ_wagonTbody').innerHTML=`<tr><td colspan="11"><div class="empty"><div class="empty-ico">🚃</div>Вагоны не найдены</div></td></tr>`;
    return;
  }
  el('NZ_wagonTbody').innerHTML=ws.map((w,i)=>`
    <tr class="${w.isTransition?'transition-row':''}" style="animation-delay:${Math.min(i*25,300)}ms">
      <td class="mono" style="cursor:pointer;color:var(--accent)" data-num="${escH(w.num)}" data-id="${escH(w.id)}" onclick="NZ_openWagonCard(this.dataset.num,this.dataset.id)" title="Открыть карточку вагона">${escH(w.num)}</td>
      <td style="max-width:140px;overflow:hidden;text-overflow:ellipsis;" title="${escH(w.operator)}">${escH(w.operator)}</td>
      <td>${NZ_decadeBadge(w.decade)}</td>
      <td>${NZ_cargoBadge(w.cargoType)}</td>
      <td>${NZ_statusBadge(w.status)}</td>
      <td class="mono" style="font-size:11px;">${fmtIso(w.arrivalDate)}</td>
      <td class="mono" style="font-size:11px;">${w.departureDate?fmtIso(w.departureDate):'<span style="color:var(--muted)">—</span>'}</td>
      <td>${NZ_daysCell(w)}</td>
      <td>${w.isTransition?'<span class="scroll-tag">↗ Переход</span>':'<span style="color:var(--muted);font-size:11px;">—</span>'}</td>
      <td style="max-width:120px;overflow:hidden;text-overflow:ellipsis;" title="${escH(w.comment || '')}">
        ${w.comment?`<span style="font-size:11px;color:var(--muted);">${escH(w.comment.slice(0,28))}${w.comment.length>28?'…':''}</span>`:'<span style="color:var(--muted);font-size:11px;">—</span>'}
      </td>
      <td><div style="display:flex;gap:3px;">
        <button class="btn btn-ghost btn-xs" data-id="${escH(w.id)}" onclick="NZ_toggleStatus(this.dataset.id)" title="Изменить статус">⇄</button>
        <button class="btn btn-ghost btn-xs" data-id="${escH(w.id)}" onclick="NZ_openCommentModal(this.dataset.id)" title="Комментарий">💬</button>
        <button class="btn btn-danger btn-xs" data-id="${escH(w.id)}" onclick="NZ_deleteWagon(this.dataset.id)" title="Удалить">✕</button>
      </div></td>
    </tr>`).join('');
}

// ── KPI ──
function NZ_renderKPI(){
  const ws=NZ_getMonthWagons();
  const { d1, d2, d3 } = NZ.plans;
  const plans = [d1, d2, d3];
  const facts=[1,2,3].map(d => ws.filter(w => w.decade===d&&NZ_isFact(w)).length);
  const tP=plans.reduce((a,b)=>a+b,0), tF=facts.reduce((a,b)=>a+b,0);
  const pct=tP>0?Math.round(tF/tP*100):0;
  const onStNZ=ws.filter(w => w.status==='На ПЛК').length;
  const onStDL=(() => { try { return DL_getWagonStates().filter(w => w.status==='На ПЛК (ожидание погрузки)' && !ws.find(nz=>nz.num===w.wagon)).length; } catch(e){return 0;} })();
  const onSt=onStNZ+onStDL;
  const tr=ws.filter(w => w.isTransition).length;
  const brkCnt=ws.filter(w => w.status==='Отправлен'&&w.cargoType==='Брак').length;
  const sent=ws.filter(w => w.departureDate&&w.arrivalDate);
  const avgD=sent.length?(sent.reduce((a,w)=>a+NZ_calcDays(w),0)/sent.length).toFixed(1):null;
  // Вагоны из DL в движении к ПЛК (подсыл)
  const inWayDL = (() => {
    try {
      return DL_getWagonStates().filter(w =>
        ['Привлечен (в пути порожний)', 'Привлечен (под выгрузкой)'].includes(w.status)
      ).length;
    } catch(e) { return 0; }
  })();
  const kpis=[
    {lbl:'Всего вагонов',  val:ws.length,  color:'var(--accent)', sub:'за месяц'},
    {lbl:'Отправлено (план)', val:tF,      color:'var(--green)',  sub:`из ${tP} план${brkCnt>0?' · брак: '+brkCnt:''}`,
      badge:tP>0?{text:pct+'%',cls:pct>=100?'up':pct>=70?'flat':'down'}:null},
    {lbl:'На ПЛК',           val:onSt,       color:'var(--yellow)', sub:`НЗ: ${onStNZ} · ДЛ: ${onStDL}`},
    {lbl:'Ожидается (подсыл)', val:inWayDL, color:'var(--cyan)',   sub:'в пути / под выгрузкой (DL)'},
    {lbl:'Переходящие',   val:tr,          color:'var(--purple)', sub:'меж декадами/месяцами'},
    {lbl:'Ср. суток на ст.',val:avgD!==null?avgD:'—',color:'var(--orange)',sub:'по отправленным'}
  ];
  el('NZ_kpiGrid').innerHTML = kpis.map(({ lbl, val, sub, color, badge }) => `
    <div class="kpi-card" style="--kpi-c:${color}">
      <div class="kpi-lbl">${lbl}</div>
      <div class="kpi-val">${val}</div>
      <div class="kpi-sub">
        ${badge ? `<span class="kpi-badge ${badge.cls}">${badge.cls === 'up' ? '▲' : badge.cls === 'down' ? '▼' : '='} ${badge.text}</span>` : ''}
        <span>${sub}</span>
      </div>
    </div>`).join('');
}

// ── Аналитика ──
function NZ_renderStats(){
  const ws=NZ_getMonthWagons();
  const { d1, d2, d3 } = NZ.plans;
  const plans = [d1, d2, d3];
  const rows=[1,2,3].map(d => {
    const plan=plans[d-1];
    const fact=ws.filter(w => w.decade===d&&NZ_isFact(w)).length;
    const brkD=ws.filter(w => w.decade===d&&w.status==='Отправлен'&&w.cargoType==='Брак').length;
    const pct=plan>0?Math.round(fact/plan*100):0;
    const bw=Math.min(pct,100);
    const bc=pct>=100?'var(--green)':pct>=70?'var(--yellow)':'var(--red)';
    const dev=fact-plan;
    const devS=dev>0?`<span style="color:var(--green)">+${dev}</span>`:dev<0?`<span style="color:var(--red)">${dev}</span>`:'<span style="color:var(--muted)">0</span>';
    return `<div>
      <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px;">
        <span style="color:var(--muted)">${d}-я декада</span>
        <span class="mono">${fact}/${plan}&nbsp;${devS}${brkD>0?`&nbsp;<span style="color:var(--red);font-size:10px">(+${brkD} брак)</span>`:''}</span>
      </div>
      <div class="dev-bar"><div class="dev-fill" style="width:${bw}%;background:${bc}"></div></div>
    </div>`;
  }).join('');
  const brk=ws.filter(w => w.status==='Отправлен'&&w.cargoType==='Брак').length;
  el('NZ_statsContainer').innerHTML=rows+(brk>0?`
    <div style="padding:7px 10px;background:rgba(248,81,73,.08);border:1px solid rgba(248,81,73,.15);border-radius:6px;font-size:12px;color:var(--red);">
      ⚠ Отправлено в брак: ${brk} вагон(ов) — не учтены в факте плана
    </div>`:'');
}

// ── Графики ──
function NZ_renderBarChart(){
  const ws=NZ_getMonthWagons();
  const { d1, d2, d3 } = NZ.plans;
  const plans = [d1, d2, d3];
  const facts=[1,2,3].map(d => ws.filter(w => w.decade===d&&NZ_isFact(w)).length);
  const braks=[1,2,3].map(d => ws.filter(w => w.decade===d&&w.status==='Отправлен'&&w.cargoType==='Брак').length);
  const xs=['1-я декада','2-я декада','3-я декада'];
  const yMax=Math.max(...plans,...facts,5);
  const data=[
    {x:xs, y:plans, type:'bar', name:'План',
     text:plans.map(String), textposition:'outside', textfont:{size:12,color:'#9aafca'},
     marker:{color:'rgba(47,129,247,0.35)',line:{color:'#2f81f7',width:1.5}}},
    {x:xs, y:facts, type:'bar', name:'Факт',
     text:facts.map(String), textposition:'outside', textfont:{size:12,color:'#f0f6fc'},
     marker:{color:'rgba(63,185,80,0.55)',line:{color:'#3fb950',width:1.5}}},
    {x:xs, y:braks, type:'bar', name:'Брак',
     text:braks.map(v => v>0?String(v):''), textposition:'outside', textfont:{size:11,color:'#f85149'},
     marker:{color:'rgba(248,81,73,0.4)',line:{color:'#f85149',width:1.5}}}
  ];
  const layout={...PLOT_LAYOUT,
    barmode:'group',
    height: 210,
    autosize: false,
    xaxis:{tickfont:{size:10},fixedrange:true},
    yaxis:{gridcolor:'rgba(255,255,255,0.06)',tickfont:{size:10},dtick:1,tick0:0,
           range:[0,yMax+2],fixedrange:true},
    margin:{t:32,r:10,b:36,l:30},
    legend:{orientation:'h',y:-0.18,font:{size:10}}
  };
  const cfg={displayModeBar:false,responsive:false,staticPlot:true};
  const c=document.getElementById('NZ_barChart');
  if((c && c.data)) Plotly.react('NZ_barChart',data,layout,cfg);
  else Plotly.newPlot('NZ_barChart',data,layout,cfg);
}

function NZ_renderPieChart(){
  const ws=NZ_getMonthWagons();
  const onSt=ws.filter(w => w.status==='На ПЛК').length;
  const sent=ws.filter(w => w.status==='Отправлен').length;
  const brk=ws.filter(w => w.cargoType==='Брак').length;
  const other=ws.length-onSt-sent-brk;
  const cfg={displayModeBar:false,responsive:false,staticPlot:true};
  if(!ws.length){
    Plotly.newPlot('NZ_pieChart',[{values:[1],labels:['Нет данных'],type:'pie',marker:{colors:['#21293a']},textinfo:'none'}],
      {...PLOT_LAYOUT,height:210,autosize:false,showlegend:false},cfg); return;
  }
  const all=[sent,onSt,brk,other];
  const lbl=['Отправлен','На ПЛК','Брак','Прочие'];
  const clr=['#3fb950','#d29922','#f85149','#7d8fa3'];
  const vals=all.filter(v => v>0);
  const labels=lbl.filter((_,i)=>all[i]>0);
  const colors=clr.filter((_,i)=>all[i]>0);
  Plotly.newPlot('NZ_pieChart',[{values:vals,labels,type:'pie',hole:0.5,
    marker:{colors,line:{color:'var(--s1)',width:2}},
    textinfo:'label+percent',textfont:{size:10,color:'#e6edf3'},insidetextfont:{color:'#e6edf3'}
  }],{...PLOT_LAYOUT,height:210,autosize:false,showlegend:false},cfg);
}

// ── Новый месяц ──
function NZ_prepareNewMonth(){
  const m=el('NZ_reportMonth').value; if(!m){showToast('Выберите месяц','error');return;}
  const [y,mo]=m.split('-').map(Number);
  const nm=mo===12?`${y+1}-01`:`${y}-${pad(mo+1)}`;
  const pend=NZ.wagons.filter(w => w.reportMonth===m&&w.status==='На ПЛК');
  if(!pend.length){showToast('Нет незавершённых вагонов','warning');return;}
  if(!confirm(`Перенести ${pend.length} вагон(ов) в ${nm}?`)) return;
  const copies = pend.map(w => ({
    ...w,
    id: generateId(),
    reportMonth: nm,
    isTransition: true,
    arrivalDate: w.arrivalDate,
    departureDate: '',
    status: 'На ПЛК'
  }));
  NZ.wagons.push(...copies);
  NZ.currentMonth=nm;
  NZ_sSet(NZ_STORE.MONTH,nm);
  el('NZ_reportMonth').value=nm;
  NZ_saveWagons(); NZ_renderAll();
  showToast(`${copies.length} вагонов перенесено в ${nm}`,'success');
}

// ── Отчёт ──
function NZ_generateReport(){
  const m=el('NZ_reportMonth').value||NZ.currentMonth;
  const ws=NZ_getMonthWagons();
  const { d1, d2, d3 } = NZ.plans;
  const plans = [d1, d2, d3];
  const facts=[1,2,3].map(d => ws.filter(w => w.decade===d&&NZ_isFact(w)).length);
  const braks=[1,2,3].map(d => ws.filter(w => w.decade===d&&w.status==='Отправлен'&&w.cargoType==='Брак').length);
  const tP=plans.reduce((a,b)=>a+b,0), tF=facts.reduce((a,b)=>a+b,0);
  const tBrk=braks.reduce((a,b)=>a+b,0);
  const pct = tP > 0 ? Math.round(tF / tP * 100) : 0;
  const trCnt = ws.filter(w => w.isTransition).length;
  const onSt = ws.filter(w => w.status === 'На ПЛК').length;
  const sent = ws.filter(w => w.status === 'Отправлен').length;
  const nowStr = new Date().toLocaleString('ru-RU', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit'
  });

  const decadeNames = ['1-я декада (1–10 число)', '2-я декада (11–20 число)', '3-я декада (21–конец месяца)'];

  const tRows = ws.map(w => {
    const d = NZ_calcDays(w);
    const stBadge = w.status === 'На ПЛК'
      ? '<span class="rep-badge rep-b-green">🏭 На ПЛК</span>'
      : w.status === 'Отправлен'
        ? '<span class="rep-badge rep-b-blue">✓ Отправлен</span>'
        : `<span class="rep-badge rep-b-gray">${escH(w.status)}</span>`;

    const cgBadge = w.cargoType === 'Груженый'
      ? '<span class="rep-badge rep-b-blue">📦 Груженый</span>'
      : w.cargoType === 'Брак'
        ? '<span class="rep-badge rep-b-red">⚠ Брак</span>'
        : '<span class="rep-badge rep-b-gray">□ Порожний</span>';

    const trBadge = w.isTransition
      ? '<span class="rep-badge rep-b-purple">↗ Переход</span>'
      : '<span style="color:var(--muted)">—</span>';

    const daysHtml = d !== null
      ? (d > 3
          ? `<span style="font-family:var(--mono);font-weight:700;color:var(--orange)">${d} сут</span>`
          : `<span style="font-family:var(--mono)">${d} сут</span>`)
      : '<span style="color:var(--muted)">—</span>';

    return `<tr>
      <td><span class="rep-wag-chip">${escH(w.num)}</span></td>
      <td style="font-weight:600">${escH(w.operator)}</td>
      <td style="text-align:center"><span class="rep-badge rep-b-gray">${w.decade}</span></td>
      <td>${cgBadge}</td>
      <td>${stBadge}</td>
      <td style="font-family:var(--mono);font-size:11px">${fmtIso(w.arrivalDate) || '—'}</td>
      <td style="font-family:var(--mono);font-size:11px">${fmtIso(w.departureDate) || '—'}</td>
      <td style="text-align:center">${daysHtml}</td>
      <td style="text-align:center">${trBadge}</td>
    </tr>`;
  }).join('');

  el('reportContent').innerHTML = `
    <div style="font-family:var(--font)">
      <!-- ШАПКА ДАШБОРДА -->
      <div class="rep-hdr">
        <div class="rep-title-box">
          <div class="rep-badge-pill">📊 Месячный сводный отчёт</div>
          <div class="rep-main-title">${escH(APP_TITLE)}</div>
          <div class="rep-sub-meta">
            <span class="rep-meta-chip">📅 Период: <strong style="color:#fff">${escH(m)}</strong></span>
            <span class="rep-meta-chip">🕒 Сформирован: ${nowStr}</span>
            <span class="rep-meta-chip">🟢 Режим: План / Факт</span>
          </div>
        </div>
        <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;">
          <div style="font-size:10px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.05em">Общее выполнение</div>
          <div style="font-family:var(--mono);font-size:28px;font-weight:800;color:${pct>=100?'var(--green)':pct>=75?'var(--yellow)':'var(--red)'}">
            ${pct}%
          </div>
          <div style="font-size:11px;color:var(--muted)">${tF} из ${tP} ваг.</div>
        </div>
      </div>

      <!-- KPI КАРТОЧКИ -->
      <div class="rep-kpi-grid">
        <div class="rep-kpi-tile" style="border-top:3px solid var(--accent)">
          <div class="rep-kpi-tile-lbl"><span>Итого план</span><span>🎯</span></div>
          <div class="rep-kpi-tile-val" style="color:#fff">${tP}</div>
          <div class="rep-kpi-tile-sub">Вагонов по наряду</div>
        </div>
        <div class="rep-kpi-tile" style="border-top:3px solid var(--green)">
          <div class="rep-kpi-tile-lbl"><span>Итого факт</span><span>🚀</span></div>
          <div class="rep-kpi-tile-val" style="color:var(--green)">${tF}</div>
          <div class="rep-kpi-tile-sub">${pct}% от плана месяца</div>
        </div>
        <div class="rep-kpi-tile" style="border-top:3px solid var(--yellow)">
          <div class="rep-kpi-tile-lbl"><span>На путях ПЛК</span><span>🏭</span></div>
          <div class="rep-kpi-tile-val" style="color:var(--yellow)">${onSt}</div>
          <div class="rep-kpi-tile-sub">Текущий остаток на путях</div>
        </div>
        <div class="rep-kpi-tile" style="border-top:3px solid var(--accent2)">
          <div class="rep-kpi-tile-lbl"><span>Отправлено</span><span>✓</span></div>
          <div class="rep-kpi-tile-val" style="color:#79c0ff">${sent}</div>
          <div class="rep-kpi-tile-sub">Завершено операций</div>
        </div>
        <div class="rep-kpi-tile" style="border-top:3px solid var(--purple)">
          <div class="rep-kpi-tile-lbl"><span>Переходящих</span><span>↗</span></div>
          <div class="rep-kpi-tile-val" style="color:var(--purple)">${trCnt}</div>
          <div class="rep-kpi-tile-sub">С прошлого месяца</div>
        </div>
        ${tBrk > 0 ? `
        <div class="rep-kpi-tile" style="border-top:3px solid var(--red)">
          <div class="rep-kpi-tile-lbl"><span>Брак / Дефекты</span><span>⚠</span></div>
          <div class="rep-kpi-tile-val" style="color:var(--red)">${tBrk}</div>
          <div class="rep-kpi-tile-sub">Вагонов с браком</div>
        </div>` : ''}
      </div>

      <!-- ВЫПОЛНЕНИЕ ПО ДЕКАДАМ -->
      <div style="font-size:12px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.05em;margin-bottom:8px">
        Динамика подачи по декадам
      </div>
      <div class="rep-decades-grid">
        ${[1,2,3].map(d => {
          const p = plans[d-1];
          const f = facts[d-1];
          const decPct = p > 0 ? Math.round(f / p * 100) : 0;
          const isDone = f >= p;
          const barColor = isDone ? 'var(--green)' : decPct >= 75 ? 'var(--yellow)' : 'var(--red)';
          return `
            <div class="rep-decade-card">
              <div class="rep-dec-hdr">
                <span class="rep-dec-name">${decadeNames[d-1]}</span>
                <span class="rep-badge ${isDone ? 'rep-b-green' : 'rep-b-yellow'}">
                  ${isDone ? '✓ План закрыт' : `Остаток: ${Math.max(0, p - f)}`}
                </span>
              </div>
              <div class="rep-dec-numbers">
                <div class="rep-dec-fact">${f}</div>
                <div class="rep-dec-plan">/ ${p} план (${decPct}%)</div>
              </div>
              <div class="rep-pbar-bg">
                <div class="rep-pbar-fill" style="width:${Math.min(100, decPct)}%;background:${barColor}"></div>
              </div>
              <div class="rep-dec-footer">
                <span style="color:var(--muted)">Факт выполнения:</span>
                <strong style="color:${barColor}">${decPct}%</strong>
              </div>
            </div>`;
        }).join('')}
      </div>

      <!-- ТАБЛИЦА ВАГОНОВ -->
      <div class="rep-table-box">
        <div class="rep-table-hdr">
          <span class="rep-table-title">Реестр вагонов отчётного периода (${ws.length} записей)</span>
          <span style="font-size:11px;color:var(--muted)">Показаны все вагоны за месяц ${escH(m)}</span>
        </div>
        <div class="rep-table-scroll">
          <table class="rep-modern-tbl">
            <thead>
              <tr>
                <th>Вагон</th>
                <th>Оператор</th>
                <th style="text-align:center">Дек.</th>
                <th>Груз</th>
                <th>Статус</th>
                <th>Прибытие</th>
                <th>Отправление</th>
                <th style="text-align:center">Суток</th>
                <th style="text-align:center">Переход</th>
              </tr>
            </thead>
            <tbody>
              ${tRows.length ? tRows : '<tr><td colspan="9" style="text-align:center;padding:24px;color:var(--muted)">Нет данных за выбранный месяц</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    </div>`;

  openModal('reportModal');
}

// ── PDF Отчёт (ч/б, русский язык) ──
function NZ_exportPDF(){
  if(typeof window.jspdf === 'undefined' && typeof jspdf === 'undefined'){
    showToast('jsPDF не загружен — проверьте интернет-соединение','error'); return;
  }
  const { jsPDF } = window.jspdf || jspdf;

  const m    = el('NZ_reportMonth').value || NZ.currentMonth;
  const ws   = NZ_getMonthWagons();
  const { d1, d2, d3 } = NZ.plans;
  const plans = [d1, d2, d3];
  const facts = [1,2,3].map(d => ws.filter(w => w.decade===d && NZ_isFact(w)).length);
  const braks = [1,2,3].map(d => ws.filter(w => w.decade===d && w.status==='Отправлен' && w.cargoType==='Брак').length);
  const tP    = plans.reduce((a,b)=>a+b,0);
  const tF    = facts.reduce((a,b)=>a+b,0);
  const tBrk  = braks.reduce((a,b)=>a+b,0);
  const pct   = tP>0 ? Math.round(tF/tP*100) : 0;
  const trCnt = ws.filter(w=>w.isTransition).length;
  const onSt  = ws.filter(w=>w.status==='На ПЛК').length;
  const brkWagons = ws.filter(w=>w.cargoType==='Брак').length;
  const now   = new Date().toLocaleString('ru-RU');

  // Используем ч/б: белый фон, чёрный текст, серые линии
  const BLK  = [0,0,0];
  const DGRY = [60,60,60];
  const MGRY = [120,120,120];
  const LGRY = [200,200,200];
  const XLGRY= [240,240,240];
  const WHT  = [255,255,255];

  const doc  = new jsPDF({ orientation:'portrait', unit:'mm', format:'a4' });
  const W    = doc.internal.pageSize.getWidth();   // 210
  const H    = doc.internal.pageSize.getHeight();  // 297
  const ML   = 14, MR = 14;
  const CW   = W - ML - MR;
  let Y = 0;

  // ─── Вспомогалки ───────────────────────────────
  const hline = (y, lw=0.25, col=LGRY) => {
    doc.setDrawColor(...col); doc.setLineWidth(lw);
    doc.line(ML, y, W-MR, y);
  };
  const txt = (s, x, y, size=9, style='normal', col=BLK) => {
    doc.setFontSize(size); doc.setFont('helvetica', style); doc.setTextColor(...col);
    doc.text(String(s), x, y);
  };
  const box = (x, y, w, h, fillCol, strokeCol=null, lw=0.3) => {
    if(fillCol){ doc.setFillColor(...fillCol); doc.rect(x,y,w,h,'F'); }
    if(strokeCol){ doc.setDrawColor(...strokeCol); doc.setLineWidth(lw); doc.rect(x,y,w,h,'S'); }
  };

  // ─── ШАПКА ─────────────────────────────────────
  box(0, 0, W, 24, BLK);
  txt('ПЛК «ШИПОВКА» — Наряд-заказы КР', ML, 10, 13, 'bold', WHT);
  txt(`Период: ${m}     Сформирован: ${now}`, ML, 17, 8, 'normal', LGRY);
  // Правый верхний угол — только номер стр. потом
  Y = 30;

  // ─── БЛОК ДЕКАД ────────────────────────────────
  txt('ВЫПОЛНЕНИЕ ПЛАНА ПО ДЕКАДАМ', ML, Y+4, 7, 'bold', MGRY);
  Y += 7;

  const decW = (CW - 4) / 3;
  [0,1,2].forEach((i) => {
    const plan = plans[i], fact = facts[i], brk = braks[i];
    const p = plan>0 ? Math.round(fact/plan*100) : 0;
    const x = ML + i*(decW+2);
    // Внешняя рамка
    box(x, Y, decW, 26, XLGRY, LGRY, 0.4);
    // Заголовок декады
    box(x, Y, decW, 7, DGRY);
    txt(`${i+1}-я декада`, x+3, Y+5, 7, 'bold', WHT);
    // Факт крупно
    txt(String(fact), x+3, Y+18, 20, 'bold', BLK);
    // Из плана
    txt(`из ${plan} план`, x+3, Y+24.5, 7, 'normal', MGRY);
    // Процент справа
    const pStr = `${p}%`;
    const pX = x + decW - 3 - doc.getTextWidth(pStr)*9/doc.getFontSize();
    // грубо — выравниваем вручную
    txt(pStr, x+decW-16, Y+18, 12, 'bold', p>=100?DGRY:p>=70?MGRY:BLK);
    // Прогресс-бар
    const barY = Y+20.5, barH=2, barW=decW-6;
    box(x+3, barY, barW, barH, LGRY);
    const fillW = Math.min(p/100,1)*barW;
    if(fillW>0) box(x+3, barY, fillW, barH, p>=100?DGRY:MGRY);
    // Брак
    if(brk>0){
      box(x+3, Y+23, decW-6, 2, [180,180,180]);
      txt(`брак: ${brk}`, x+4, Y+24.5, 6, 'bold', WHT);
    }
  });
  Y += 32;

  // ─── ИТОГОВЫЕ ПОКАЗАТЕЛИ ───────────────────────
  hline(Y, 0.4, DGRY); Y+=3;
  txt('ИТОГОВЫЕ ПОКАЗАТЕЛИ', ML, Y+3, 7, 'bold', MGRY); Y+=6;

  const summItems = [
    { lbl:'Итого план',    val:String(tP)    },
    { lbl:'Итого факт',    val:String(tF)    },
    { lbl:'% выполнения',  val:`${pct}%`     },
    { lbl:'Переходящих',   val:String(trCnt) },
    { lbl:'На ПЛК',        val:String(onSt)  },
    ...(tBrk>0 ? [{ lbl:'Отпр. в брак', val:String(tBrk) }] : []),
  ];
  const scols = summItems.length;
  const scw   = CW / scols;

  // Фон
  box(ML, Y, CW, 18, XLGRY, LGRY, 0.3);
  // Вертикальные разделители
  doc.setDrawColor(...LGRY); doc.setLineWidth(0.25);
  for(let i=1;i<scols;i++){
    const lx = ML + i*scw;
    doc.line(lx, Y, lx, Y+18);
  }

  summItems.forEach(({lbl, val}, i) => {
    const x = ML + i*scw + 3;
    txt(lbl, x, Y+5, 6.5, 'normal', MGRY);
    const bold = i===1||i===2;
    txt(val, x, Y+14, 13, 'bold', BLK);
  });
  Y += 24;
  hline(Y, 0.4, DGRY); Y+=4;

  // ─── СТРУКТУРА ВАГОНОВ ─────────────────────────
  txt('СТРУКТУРА ПАРКА', ML, Y+3, 7, 'bold', MGRY); Y+=6;

  const gruzCnt = ws.filter(w=>w.cargoType==='Груженый').length;
  const porCnt  = ws.filter(w=>w.cargoType==='Порожний').length;
  const sentCnt = ws.filter(w=>w.status==='Отправлен').length;
  const structItems = [
    {lbl:'Всего вагонов', val:String(ws.length)},
    {lbl:'Отправлено',    val:String(sentCnt)},
    {lbl:'На ПЛК',        val:String(onSt)},
    {lbl:'Груженых',      val:String(gruzCnt)},
    {lbl:'Порожних',      val:String(porCnt)},
    ...(brkWagons>0 ? [{lbl:'Брак', val:String(brkWagons)}] : []),
  ];
  const stcols = structItems.length;
  const stcw = CW / stcols;
  box(ML, Y, CW, 14, [250,250,250], LGRY, 0.3);
  doc.setDrawColor(...LGRY); doc.setLineWidth(0.2);
  for(let i=1;i<stcols;i++) doc.line(ML+i*stcw, Y, ML+i*stcw, Y+14);
  structItems.forEach(({lbl,val},i)=>{
    const x = ML + i*stcw + 2;
    txt(lbl, x, Y+5, 6, 'normal', MGRY);
    txt(val,  x, Y+12, 10, 'bold', BLK);
  });
  Y += 19;
  hline(Y, 0.4, DGRY); Y+=4;

  // ─── ТАБЛИЦА ВАГОНОВ ───────────────────────────
  txt('ДЕТАЛЬНЫЙ СПИСОК ВАГОНОВ', ML, Y+3, 7, 'bold', MGRY); Y+=6;

  const avgDs = ws.filter(w=>w.departureDate&&w.arrivalDate);
  const avgD  = avgDs.length ? (avgDs.reduce((a,w)=>a+NZ_calcDays(w),0)/avgDs.length).toFixed(1) : null;
  if(avgD) { txt(`Средний простой: ${avgD} сут.`, W-MR-50, Y-3, 7, 'normal', MGRY); }

  const tableRows = ws.map(w => {
    const d = NZ_calcDays(w);
    return [
      w.num,
      w.operator,
      `${w.decade}-я`,
      w.cargoType,
      w.status,
      fmtIso(w.arrivalDate),
      w.departureDate ? fmtIso(w.departureDate) : '—',
      d !== null ? `${d} сут.` : '—',
      w.isTransition ? 'Да' : '—',
      (w.comment||'').slice(0,30),
    ];
  });

  doc.autoTable({
    startY: Y,
    head: [['№ Вагона','Оператор','Дек.','Тип груза','Статус','Прибытие','Отправка','Простой','Переход','Комментарий']],
    body: tableRows,
    margin: { left: ML, right: MR },
    tableLineColor: LGRY,
    tableLineWidth: 0.2,
    styles: {
      font: 'helvetica',
      fontSize: 7.5,
      cellPadding: { top:2, bottom:2, left:2, right:1 },
      textColor: BLK,
      fillColor: WHT,
      lineColor: LGRY,
      lineWidth: 0.15,
      overflow: 'ellipsize',
    },
    headStyles: {
      fillColor: BLK,
      textColor: WHT,
      fontStyle: 'bold',
      fontSize: 7,
      halign: 'center',
      cellPadding: 3,
    },
    alternateRowStyles: { fillColor: XLGRY },
    columnStyles: {
      0: { font:'courier', halign:'center', fontStyle:'bold', cellWidth:22 },
      2: { halign:'center', cellWidth:10 },
      3: { halign:'center', cellWidth:18 },
      4: { halign:'center', cellWidth:17, fontStyle:'bold' },
      5: { halign:'center', cellWidth:20 },
      6: { halign:'center', cellWidth:20 },
      7: { halign:'center', cellWidth:16, fontStyle:'bold' },
      8: { halign:'center', cellWidth:13 },
    },
    didParseCell(data) {
      if(data.section !== 'body') return;
      // Статус — жирный + подчёркивание через стиль
      if(data.column.index===4){
        const v = String(data.cell.raw);
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.textColor = v==='Отправлен' ? DGRY : BLK;
      }
      // Брак — жирный
      if(data.column.index===3 && String(data.cell.raw)==='Брак'){
        data.cell.styles.fontStyle = 'bold';
      }
      // Простой — маркировка превышения нормы
      if(data.column.index===7){
        const n = parseInt(data.cell.raw);
        if(!isNaN(n) && n>5){
          data.cell.styles.fontStyle = 'bold';
          // Для ч/б: > норма — добавляем серый фон ячейки
          if(n>7) data.cell.styles.fillColor = [210,210,210];
        }
      }
      // Переходящие — жирный
      if(data.column.index===8 && String(data.cell.raw)==='Да'){
        data.cell.styles.fontStyle = 'bold';
      }
    },
    didDrawPage(data) {
      const pageH = doc.internal.pageSize.getHeight();
      // Линия перед футером
      doc.setDrawColor(...LGRY); doc.setLineWidth(0.3);
      doc.line(0, pageH-11, W, pageH-11);
      doc.setFillColor(...XLGRY);
      doc.rect(0, pageH-11, W, 11, 'F');
      txt(`ПЛК «Шиповка»  |  Период: ${m}  |  Сформирован: ${now}`, ML, pageH-4, 7, 'normal', MGRY);
      txt(`Стр. ${data.pageNumber}`, W-MR, pageH-4, 7, 'bold', BLK);
      // Повтор шапки после первой страницы
      if(data.pageNumber > 1){
        box(0, 0, W, 10, BLK);
        txt(`ПЛК «ШИПОВКА» — Наряд-заказы КР  |  Период: ${m} (продолжение)`, ML, 7, 8, 'bold', WHT);
      }
    },
  });

  // ─── ПОДПИСЬ ───────────────────────────────────
  const finalY = doc.lastAutoTable.finalY + 6;
  if(finalY < H - 30){
    hline(finalY, 0.3, LGRY);
    txt('Диспетчер ПЛК:', ML, finalY+8, 8, 'normal', MGRY);
    doc.setDrawColor(...LGRY); doc.setLineWidth(0.3);
    doc.line(ML+30, finalY+8, ML+90, finalY+8);
    txt('Дата:', ML+100, finalY+8, 8, 'normal', MGRY);
    doc.line(ML+115, finalY+8, ML+160, finalY+8);
  }

  const fname = `PLK_НЗ_${m}_${new Date().toISOString().slice(0,10)}.pdf`;
  doc.save(fname);
  showToast('PDF сохранён','success');
}


function NZ_exportCSV(){
  const ws=NZ_getFiltered();
  if(!ws.length){showToast('Нет данных для экспорта','warning');return;}
  const hdr=['Вагон','Оператор','Декада','Тип груза','Статус','Прибытие','Отправка','Суток','Переходящий','Комментарий'];
  const rows=ws.map(w => {const d=NZ_calcDays(w);
    return [w.num,w.operator,w.decade,w.cargoType,w.status,w.arrivalDate,w.departureDate||'',
            d!==null?d:'',w.isTransition?'Да':'',(w.comment || '').replace(/"/g,'""')];});
  const csv=[hdr,...rows].map(r => r.map(v=>`"${v}"`).join(';')).join('\n');
  downloadText('\uFEFF'+csv,`PLK_NZ_${NZ.currentMonth}_${Date.now()}.csv`,'text/csv;charset=utf-8;');
  showToast('CSV экспортирован','success');
}

// ── JSON Backup ──
function NZ_exportJSON(){
  downloadText(JSON.stringify({wagons:NZ.wagons,plans:NZ.plans,currentMonth:NZ.currentMonth,version:8},null,2),
    `PLK_NZ_backup_${Date.now()}.json`,'application/json');
  showToast('Резервная копия создана','success');
}
function NZ_importData(){ el('NZ_importFile').click(); }
function NZ_handleImport(e){
  const file=e.target.files[0]; if(!file) return;
  const r=new FileReader();
  r.onload = (ev) => {
    try{
      const raw=ev.target.result;
      const raw_data = JSON.parse(raw);
      // Поддержка нескольких форматов: {wagons:[...]}, [...], {data:[...]}
      let wagons;
      let meta = {};
      if (Array.isArray(raw_data)) {
        wagons = raw_data;
      } else if (Array.isArray(raw_data.wagons)) {
        wagons = raw_data.wagons;
        meta   = raw_data;
      } else if (Array.isArray(raw_data.data)) {
        wagons = raw_data.data;
        meta   = raw_data;
      } else {
        throw new Error('Не удалось распознать формат файла. Ожидается массив вагонов или объект {wagons:[...]}');
      }
      const data = { ...meta, wagons };
      if(!confirm(`Импортировать ${wagons.length} вагонов? Текущие данные будут заменены.`)) return;
      NZ.wagons = wagons;
      NZ.plans  = data.plans || { d1:0, d2:0, d3:0 };
      NZ.currentMonth   = data.currentMonth   || NZ.currentMonth;
      NZ_saveWagons();
      NZ_sSet(NZ_STORE.PLANS,JSON.stringify(NZ.plans));
      NZ_sSet(NZ_STORE.MONTH,NZ.currentMonth);
      el('NZ_plan1').value=NZ.plans.d1 || 0;
      el('NZ_plan2').value=NZ.plans.d2 || 0;
      el('NZ_plan3').value=NZ.plans.d3 || 0;
      el('NZ_reportMonth').value=NZ.currentMonth;
      NZ_renderAll();
      showToast(`Импортировано ${wagons.length} вагонов`,'success');
    }catch(err){
      showToast(`Ошибка импорта: ${err.message}`, 'error');
      console.error(err);
    }
    e.target.value='';
  };
  r.onerror=()=>showToast('Не удалось прочитать файл','error');
  r.readAsText(file,'UTF-8');
}

function NZ_renderDeficitDetail() {
  const cont = el('NZ_deficitDetail');
  if (!cont) return;
  const m  = NZ.currentMonth;
  const ws = NZ_getMonthWagons();
  const { d1, d2, d3 } = NZ.plans;
  const plans = [d1, d2, d3];
  const facts = [1, 2, 3].map(d =>
    ws.filter(w => w.decade === d && NZ_isFact(w)).length
  );
  const dlInTransit = (() => {
    try {
      return DL_getWagonStates().filter(({ status, planMonth }) =>
        ['Привлечен (в пути порожний)', 'Привлечен (под выгрузкой)'].includes(status) &&
        planMonth === m
      );
    } catch(e) { return []; }
  })();
  const rows = [1, 2, 3].map(d => {
    const plan      = plans[d - 1];
    const fact      = facts[d - 1];
    const inTransit = dlInTransit.filter(({ planDecade }) => planDecade === d).length;
    const needed    = Math.max(0, plan - fact - inTransit);
    const color     = needed === 0 ? 'var(--green)' : needed <= 3 ? 'var(--yellow)' : 'var(--red)';
    return `<div class="deficit-row">
      <div>
        <div style="font-weight:700;font-size:12px">${d}-я декада</div>
        <div style="font-size:10px;color:var(--muted)">П:${plan} Ф:${fact} В пути:${inTransit}</div>
      </div>
      <div class="deficit-need" style="color:${color}">${needed > 0 ? '−'+needed+' нужно' : '✓ OK'}</div>
    </div>`;
  });
  cont.innerHTML = rows.join('');
}

function NZ_renderAll() {
  const _renders = [
    NZ_renderKPI, NZ_renderStats, NZ_renderTable,
    NZ_renderBarChart, NZ_renderPieChart, NZ_renderDeficitDetail,
  ];
  for (const fn of _renders) {
    try { fn(); }
    catch (e) { console.error(`[NZ_renderAll] ${fn.name} failed:`, e); }
  }
}
// Вызывается отдельно — только при изменении списка вагонов или месяца
function NZ_renderAllFull(){
  NZ_refreshOperatorFilter();
  NZ_renderAll();
}

/* ══════════════════════════════════════════════════════════════════
   ███  МОДУЛЬ 2: ДИСЛОКАЦИЯ (DL_*)
══════════════════════════════════════════════════════════════════ */
const DL_PLK_STATION='Шиповка', DL_PLK_ROAD='КЛД', DL_REPAIR_NORM=15;
// Расстояние от Шиповки до узловых станций дорог (км)


const DL_EV_STATUS={
  'ПРИВЛЕЧЕН':'Привлечен (под выгрузкой)',
  'ОТПРАВЛЕН_ПОСЛЕ_ВЫГРУЗКИ':'Привлечен (в пути порожний)',
  'ПРОМЕЖУТОЧНАЯ_ДИСЛОКАЦИЯ':'Привлечен (в пути порожний)',
  'ПРИБЫЛ_НА_ПЛК':'На ПЛК (ожидание погрузки)',
  'ЗАБРАКОВАН':'На ПЛК (ожидание погрузки)',
  'ОТПРАВЛЕН_В_РЕМОНТ':'В ремонте (вне ПЛК)',
  'НАХОЖДЕНИЕ_В_РЕМОНТЕ':'В ремонте (вне ПЛК)',
  'ПРИБЫЛ_ИЗ_РЕМОНТА':'На ПЛК (ожидание погрузки)',
  'ПОГРУЖЕН':'Погружен (ожидание отправления)',
  'ОТПРАВЛЕН_С_ПЛК':'Отправлен с ПЛК',
  'ОБНОВЛЕНИЕ_ДИСЛОКАЦИИ':null // статус определяется из fileStatus
};

// Маппинг состояния вагона из файла КР → статус DL-модуля
const DL_FILE_STATUS_MAP={
  'Под выгрузкой':                   'Привлечен (под выгрузкой)',
  'Порожний ход':                    'Привлечен (в пути порожний)',
  'Под погрузкой':                   'На ПЛК (ожидание погрузки)',   // уточняется по станции в импорте
  'Под погрузкой (не ПЛК)':         'Привлечен (под выгрузкой)',    // внутренний ключ после уточнения
  'Гружёный ход':                    'Отправлен с ПЛК',
  'Гружёный ход (не с ПЛК)':        'Привлечен (под выгрузкой)',    // внутренний ключ после уточнения
  'Ремонт':                          'В ремонте (вне ПЛК)',
  'В ожидании отправления в ремонт': 'В ремонте (вне ПЛК)',
  'На промывке':                     'На ПЛК (ожидание погрузки)',
};

const DL_ST_BADGE = {
  'Привлечен (под выгрузкой)':     'b-blue',
  'Привлечен (в пути порожний)':   'b-blue',
  'На ПЛК (ожидание погрузки)':    'b-yellow',
  'В ремонте (вне ПЛК)':           'b-red',
  'Погружен (ожидание отправления)':'b-green',
  'Отправлен с ПЛК':               'b-muted',
};
// Отображаемые метки: "Привлечен" — без дескриптора
const DL_ST_LABEL = (status) => {
  if (status && status.startsWith('Привлечен')) return 'Привлечен';
  const map = {
    'На ПЛК (ожидание погрузки)':    'На ПЛК',
    'В ремонте (вне ПЛК)':           'В ремонте',
    'Погружен (ожидание отправления)':'Погружен',
    'Отправлен с ПЛК':               'Отправлен',
  };
  return map[status] || status || '—';
};
const DL_ST_SHORT = {
  'Привлечен (под выгрузкой)':     'Привлечен',
  'Привлечен (в пути порожний)':   'Привлечен',
  'На ПЛК (ожидание погрузки)':    'На ПЛК',
  'В ремонте (вне ПЛК)':           'В ремонте',
  'Погружен (ожидание отправления)':'Погружен',
  'Отправлен с ПЛК':               'Отправлен',
};
const DL_EV_LBL={
  'ПРИВЛЕЧЕН':'Привлечен','ОТПРАВЛЕН_ПОСЛЕ_ВЫГРУЗКИ':'Отпр. после выгрузки',
  'ПРОМЕЖУТОЧНАЯ_ДИСЛОКАЦИЯ':'Промежут. дислокация','ПРИБЫЛ_НА_ПЛК':'Прибыл на ПЛК',
  'ЗАБРАКОВАН':'Забракован','ОТПРАВЛЕН_В_РЕМОНТ':'Отпр. в ремонт',
  'НАХОЖДЕНИЕ_В_РЕМОНТЕ':'В ремонте','ПРИБЫЛ_ИЗ_РЕМОНТА':'Прибыл из ремонта',
  'ПОГРУЖЕН':'Погружен','ОТПРАВЛЕН_С_ПЛК':'Отправлен с ПЛК',
  'ОБНОВЛЕНИЕ_ДИСЛОКАЦИИ':'📂 Файл КР'
};

const DL_STORE_KEY='plk_dislo_v1';
let DL_DB={ events:[] };

function DL_saveDB(){try{localStorage.setItem(DL_STORE_KEY,JSON.stringify(DL_DB));}catch(e){}}
function DL_loadDB(){try{const s=localStorage.getItem(DL_STORE_KEY);if(s)DL_DB=JSON.parse(s);}catch(e){}}

// ── Состояние вагонов ──
function DL_getWagonStates(){
  const map={};
  [...DL_DB.events].sort((a,b)=>new Date(a.dt)-new Date(b.dt)).forEach(ev => {
    if(!map[ev.wagon]) map[ev.wagon]={wagon:ev.wagon,history:[],planDate:null,operator:''};
    const w=map[ev.wagon];
    w.history.push(ev); w.lastEvent=ev;
    // Для ОБНОВЛЕНИЕ_ДИСЛОКАЦИИ статус берётся из fileStatus-поля события
    if(ev.type==='ОБНОВЛЕНИЕ_ДИСЛОКАЦИИ'){
      w.status = DL_FILE_STATUS_MAP[ev.fileStatus] || w.status;
    } else {
      w.status = DL_EV_STATUS[ev.type] || w.status;
    }
    w.road=ev.road; w.station=ev.station; w.state=ev.state||'Порожний'; w.lastDt=ev.dt;
    if(ev.hoursAtStation!=null) w.hoursAtStation=ev.hoursAtStation;
    if(ev.daysAtStation!=null)  w.daysAtStation=ev.daysAtStation;
    if(ev.distanceLeft!=null)   w.distanceLeft=ev.distanceLeft;
    if(ev.fileLastOpDt)         w.fileLastOpDt=ev.fileLastOpDt;
    if(ev.owner)                w.owner=ev.owner;
    if(ev.fileStatusRaw)        w.fileStatusRaw=ev.fileStatusRaw;
    if(ev.destStation)          w.destStation=ev.destStation;
    if(ev.destRoad)             w.destRoad=ev.destRoad;
    if(ev.calcArrival)          w.calcArrival=ev.calcArrival;
    if(ev.type==='ПРИВЛЕЧЕН'&&ev.planDate) w.planDate=ev.planDate;
    if(ev.operator) w.operator=ev.operator;
  });
  return Object.values(map);
}

function DL_planLabel(w){
  // Показываем декаду и месяц, если есть; иначе дату
  const ev=w.history.find(e => e.type==='ПРИВЛЕЧЕН'&&e.planDecade&&e.planMonth);
  if(ev) return `${ev.planDecade}-я дек. ${ev.planMonth}`;
  if(w.planDate) return w.planDate;
  return '<span style="color:var(--muted)">—</span>';
}

function DL_calcSignal({ planDate, lastDt, status } = {}) {
  if (!planDate || status === 'Отправлен с ПЛК') return null;
  if (lastDt) {
    const hr = (new Date() - new Date(lastDt)) / 3600000;
    const onPlk = ['На ПЛК (ожидание погрузки)', 'Погружен (ожидание отправления)'].includes(status);
    if (hr > 12 && !onPlk) return 'grey';
  }
  const daysLeft = Math.round((new Date(planDate) - new Date()) / 86400000);
  if (daysLeft >= 5)  return 'green';
  if (daysLeft >= 2)  return 'yellow';
  if (daysLeft >= 0)  return 'orange';
  return 'red';
}

function DL_signalHtml(sig){
  if(!sig) return '<span style="color:var(--muted);font-size:11px;">—</span>';
  const map={green:{cls:'sig-green',ico:'🟢'},yellow:{cls:'sig-yellow',ico:'🟡'},
             orange:{cls:'sig-orange',ico:'🟠'},red:{cls:'sig-red',ico:'🔴'},grey:{cls:'sig-grey',ico:'⚫'}};
  const m=map[sig];
  const titles={green:'Запас времени достаточный',yellow:'Минимальный запас',
                orange:'Высокий риск срыва',red:'Срыв подачи',grey:'Потеря контроля >12ч'};
  return `<span class="signal ${m.cls}" title="${titles[sig]||''}">${m.ico}</span>`;
}

// ── Форматирование дат: дд.мм.гггг ──
function fmtIso(iso){ // 'YYYY-MM-DD' → 'дд.мм.гггг'
  if(!iso) return '—';
  const p=iso.slice(0,10).split('-');
  if(p.length<3) return iso;
  return p[2]+'.'+p[1]+'.'+p[0];
}
function fmtD(dt){ // Date|string → 'дд.мм.гггг'
  if(!dt) return '—';
  const d=new Date(dt);
  return pad(d.getDate())+'.'+pad(d.getMonth()+1)+'.'+d.getFullYear();
}
function fmtDT(dt){ // Date|string → 'дд.мм.гггг чч:мм'
  if(!dt) return '—';
  const d=new Date(dt);
  return pad(d.getDate())+'.'+pad(d.getMonth()+1)+'.'+d.getFullYear()+' '+pad(d.getHours())+':'+pad(d.getMinutes());
}
function fmtDs(dt){ // короткий дд.мм для гант
  const d=new Date(dt);
  return pad(d.getDate())+'.'+pad(d.getMonth()+1);
}
// Алиасы для совместимости с кодом дислокации
const DL_fmtDT = fmtDT;
const DL_fmtD  = fmtD;
const DL_fmtDs = fmtDs;

// ── KPI ──
// ── Хелпер: Set номеров вагонов, зарегистрированных в НЗ за текущий месяц ──
function DL_getNZWagonNums() {
  return new Set(
    NZ.wagons
      .filter(w => w.reportMonth === NZ.currentMonth)
      .map(w => w.num)
  );
}

// ── Вагоны для контура ДЛ: не исключаем тех, кто принят в НЗ ──
function DL_getContourWagons() {
  return DL_getWagonStates().filter(w => {
    if (w.status === 'Отправлен с ПЛК') return false;
    return true;
  });
}

function DL_renderKPI(){
  const ws = DL_getContourWagons();
  const underUnload = ws.filter(w => w.status === 'Привлечен (под выгрузкой)').length;
  const inWay       = ws.filter(w => w.status === 'Привлечен (в пути порожний)').length;
  const inRep       = ws.filter(w => w.status === 'В ремонте (вне ПЛК)').length;
  const loaded      = ws.filter(w => w.status === 'Погружен (ожидание отправления)').length;
  const onPlkDL     = ws.filter(w => ['На ПЛК (ожидание погрузки)', 'Погружен (ожидание отправления)'].includes(w.status)).length;
  const nzOnPlk     = NZ_getMonthWagons().filter(w => w.status === 'На ПЛК').length;
  const onPlkTotal  = onPlkDL;
  const totalContour = ws.length;

  el('DL_kpiRow').innerHTML=[
    {lbl:'Всего в контуре',   val:totalContour, color:'var(--accent)', ico:'🚃', sub:'вагонов в контуре'},
    {lbl:'Привлечен',         val:underUnload,  color:'var(--accent2)',ico:'📋', sub:'под выгрузкой у оператора'},
    {lbl:'В пути (подсыл)',   val:inWay,        color:'var(--cyan)',   ico:'🔀', sub:'порожние следуют к ПЛК'},
    {lbl:'На ПЛК',            val:onPlkTotal,   color:'var(--yellow)', ico:'🏭', sub:`ДЛ: ${onPlkDL} · НЗ: ${nzOnPlk}`},
    {lbl:'В ремонте',         val:inRep,        color:'var(--red)',    ico:'🔧', sub:'вне ПЛК'},
    {lbl:'Погружено',         val:loaded,       color:'var(--green)',  ico:'📦', sub:'ожидают отправления'}
  ].map(({ lbl, val, sub, color, ico }) => `<div class="kpi-card" style="--kpi-c:${color}">
    <div class="kpi-icon">${ico}</div>
    <div class="kpi-lbl">${lbl}</div>
    <div class="kpi-val" style="color:${color}">${val}</div>
    <div class="kpi-sub">${sub}</div>
  </div>`).join('');
}

// ── Таблица контура ──
const DL_debouncedContour = debounce(() => {
  DL_renderContour();
}, 150);

function DL_resetContourFilters(){
  ['DL_fltStatus','DL_fltOwner','DL_fltKRState','DL_fltRoad',
   'DL_thStatus','DL_thOwner','DL_thRoad','DL_thState','DL_thDecade','DL_thNZ','DL_thRisk'].forEach(id=>{
    const e=el(id); if(e) e.value='';
  });
  ['DL_fltSearch','DL_thWagon','DL_thStation','DL_thArrival'].forEach(id=>{
    const e=el(id); if(e) e.value='';
  });
  DL_renderContour();
}

function DL_renderContour(){
  let ws=DL_getContourWagons();

  // ── Заполняем дропдауны (шапка карточки + thead) ──
  const roads=[...new Set(ws.map(w => w.road).filter(Boolean))].sort();
  const owners=[...new Set(ws.map(w => w.owner).filter(Boolean))].sort();
  const krStates=[...new Set(ws.map(w => w.fileStatusRaw).filter(Boolean))].sort();

  const fillSelect = (id, items, cur) => {
    const s = el(id); if(!s) return;
    const prev = cur !== undefined ? cur : s.value;
    s.innerHTML = '<option value="">Все</option>' +
      items.map(v=>`<option value="${escH(v)}"${v===prev?' selected':''}>${escH(v)}</option>`).join('');
  };

  fillSelect('DL_fltRoad',   roads);
  fillSelect('DL_fltOwner',  owners);
  fillSelect('DL_fltKRState',krStates);
  fillSelect('DL_thRoad',    roads);
  fillSelect('DL_thOwner',   owners);

  // ── Читаем все фильтры (шапка + thead) ──
  const gv = id => { const e=el(id); return e?e.value:''; };
  const gi = id => { const e=el(id); return e?(e.value||'').toLowerCase().trim():''; };

  // Из шапки карточки
  const fSt  = gv('DL_fltStatus');
  const fRd  = gv('DL_fltRoad');
  const fOw  = gv('DL_fltOwner');
  const fKr  = gv('DL_fltKRState');
  const fTxt = gi('DL_fltSearch');

  // Из thead строки фильтров
  const thWagon   = gi('DL_thWagon');
  const thStatus  = gv('DL_thStatus');
  const thOwner   = gv('DL_thOwner');
  const thRoad    = gv('DL_thRoad');
  const thStation = gi('DL_thStation');
  const thState   = gv('DL_thState');
  const thArrival = gi('DL_thArrival');
  const thDecade  = gv('DL_thDecade');
  const thNZ      = gv('DL_thNZ');
  const thRisk    = gv('DL_thRisk');

  // ── Применяем фильтры ──
  if(fSt)      ws=ws.filter(w => w.status===fSt);
  if(fRd)      ws=ws.filter(w => w.road===fRd);
  if(fOw)      ws=ws.filter(w => w.owner===fOw);
  if(fKr)      ws=ws.filter(w => w.fileStatusRaw===fKr);
  if(fTxt)     ws=ws.filter(w =>
    w.wagon.toLowerCase().includes(fTxt) ||
    (w.road||'').toLowerCase().includes(fTxt) ||
    (w.station||'').toLowerCase().includes(fTxt) ||
    (w.owner||'').toLowerCase().includes(fTxt)
  );
  if(thWagon)  ws=ws.filter(w => w.wagon.toLowerCase().includes(thWagon));
  if(thStatus) ws=ws.filter(w => w.status===thStatus);
  if(thOwner)  ws=ws.filter(w => w.owner===thOwner);
  if(thRoad)   ws=ws.filter(w => w.road===thRoad);
  if(thStation)ws=ws.filter(w => (w.station||'').toLowerCase().includes(thStation));
  if(thState)  ws=ws.filter(w => w.state===thState);
  if(thArrival)ws=ws.filter(w => (w.calcArrival||'').includes(thArrival) ||
    (w.calcArrival ? fmtIso(w.calcArrival).includes(thArrival) : false));
  if(thDecade) ws=ws.filter(w => {
    const ev=w.history&&w.history.find(e=>e.type==='ПРИВЛЕЧЕН'&&e.planDecade);
    return ev && String(ev.planDecade)===thDecade;
  });
  if(thNZ) ws=ws.filter(w => {
    const inNZ = !!(NZ.wagons.find(({num,reportMonth})=>num===w.wagon&&reportMonth===NZ.currentMonth)
      || NZ.wagons.find(({num})=>num===w.wagon));
    return thNZ==='yes' ? inNZ : !inNZ;
  });
  if(thRisk) ws=ws.filter(w => DL_calcSignal(w)===thRisk);

  el('DL_contourCount').textContent=ws.length+' вагонов';
  if(!ws.length){
    el('DL_contourTbody').innerHTML=`<tr><td colspan="14"><div class="empty"><div class="empty-ico">🚃</div>Вагонов не найдено</div></td></tr>`;
    return;
  }

  el('DL_contourTbody').innerHTML = ws.map((w, i) => {
    const sig = DL_calcSignal(w);
    const rc  = sig === 'orange' ? 'row-orange' : sig === 'red' ? 'row-red' : '';
    const statusCell = `<span class="badge ${DL_ST_BADGE[w.status]||'b-muted'}">${DL_ST_LABEL(w.status)}</span>`
      + (w.fileStatusRaw ? `<br><span style="font-size:10px;color:var(--muted);line-height:1.2">${escH(w.fileStatusRaw)}</span>` : '');
    const nzW = NZ.wagons.find(({num,reportMonth})=>num===w.wagon&&reportMonth===NZ.currentMonth)
      || NZ.wagons.slice().reverse().find(nw=>nw.num===w.wagon);
    const nzBadge = nzW
      ? `<span class="badge ${nzW.status==='Отправлен'?'b-green':'b-yellow'}">В НЗ: ${escH(nzW.status)}</span>`
      : '<span style="color:var(--muted);font-size:11px">—</span>';
    return `<tr class="${rc}" style="animation-delay:${Math.min(i*18,350)}ms">
      <td class="mono">${escH(w.wagon)}</td>
      <td style="line-height:1.6">${statusCell}</td>
      <td style="font-size:11px;max-width:120px;overflow:hidden;text-overflow:ellipsis" title="${escH(w.owner||'—')}">${escH(w.owner||'—')}</td>
      <td style="font-size:11px">${escH(w.road||'—')}</td>
      <td style="font-size:11px">${escH(w.station||'—')}</td>
      <td>${w.state==='Груженый'?'<span class="badge b-blue">Груж.</span>':'<span class="badge b-muted">Пор.</span>'}</td>
      <td class="mono" style="font-size:11px">${w.daysAtStation!=null?w.daysAtStation+' сут':'—'}</td>
      <td class="mono" style="font-size:11px">${w.distanceLeft!=null?w.distanceLeft+' км':'—'}</td>
      <td style="font-size:11px">${w.destRoad||w.destStation?escH((w.destRoad||'')+(w.destRoad&&w.destStation?' · ':'')+( w.destStation||'')):'—'}</td>
      <td class="mono" style="font-size:11px">${w.calcArrival?fmtIso(w.calcArrival):'—'}</td>
      <td class="mono" style="font-size:11px">${DL_planLabel(w)}</td>
      <td>${nzBadge}</td>
      <td>${DL_signalHtml(sig)}</td>
      <td><div style="display:flex;gap:3px;">
        <button class="btn btn-ghost btn-xs" data-wagon="${escH(w.wagon)}" onclick="DL_showHistory(this.dataset.wagon)">📋</button>
        <button class="btn btn-ghost btn-xs" data-wagon="${escH(w.wagon)}" onclick="DL_addEvFor(this.dataset.wagon)">＋</button>
      </div></td>
    </tr>`;
  }).join('');
}

// ── Матрица дорог ──
function DL_renderRoadMatrix(){
  const ws=DL_getContourWagons();
  const rm={};
  ws.forEach(w => {
    const rd=w.road||'Неизвестно', stn=w.station||'Неизвестно';
    if(!rm[rd]) rm[rd]={total:0,stations:{},sc:{}};
    rm[rd].total++;
    rm[rd].stations[stn]=(rm[rd].stations[stn]||0)+1;
    rm[rd].sc[w.status]=(rm[rd].sc[w.status]||0)+1;
  });
  const sorted=Object.entries(rm).sort((a,b)=>b[1].total-a[1].total);
  el('DL_roadCount').textContent=sorted.length+' дорог';
  if(!sorted.length){el('DL_roadMatrix').innerHTML=`<div class="empty"><div class="empty-ico">🗺</div>Нет данных</div>`;return;}
  el('DL_roadMatrix').innerHTML=sorted.map(([road,data],ri)=>{
    const chips=Object.entries(data.sc).map(([st,cnt])=>
      `<span class="badge ${DL_ST_BADGE[st]||'b-muted'}" style="font-size:10px">${cnt} — ${escH(DL_ST_SHORT[st]||st)}</span>`).join('');
    const stRows=Object.entries(data.stations).sort((a,b)=>b[1]-a[1]).map(([stn,cnt])=>
      `<div class="stn-row"><span class="stn-name">${escH(stn)}</span><span class="mono">${cnt}</span><span style="font-size:10px;color:var(--muted);margin-left:4px">ваг.</span></div>`).join('');
    return `<div>
      <div class="road-row" onclick="DL_toggleRd(${ri})">
        <span class="road-name">🛤 ${escH(road)}</span>
        <span style="display:flex;gap:4px;flex-wrap:wrap;flex:1">${chips}</span>
        <span class="mono" style="font-size:13px;font-weight:700;margin-left:auto;flex-shrink:0">${data.total}</span>
        <span style="color:var(--muted);font-size:12px;margin-left:4px">▾</span>
      </div>
      <div class="road-stations" id="DL_rd_${ri}" style="margin:2px 0 5px 8px;border-left:2px solid var(--border);padding-left:11px;display:none">${stRows}</div>
    </div>`;
  }).join('');
}
function DL_toggleRd(i){const d=el('DL_rd_'+i);if(d)d.style.display=d.style.display==='block'?'none':'block';}

// ── Декада (KPI) ──
function DL_getDecadeWagons(baseDate){
  const base=baseDate?new Date(baseDate):new Date();
  const from=new Date(base);from.setDate(from.getDate()-10);
  const to=new Date(base);to.setDate(to.getDate()+1);
  // Исключаем уже отправленные и вагоны в ремонте — они не требуют контроля подсыла
  const excluded=['Отправлен с ПЛК','В ремонте (вне ПЛК)'];
  return DL_getWagonStates().filter(w => {
    if(excluded.includes(w.status)) return false;
    if(!w.planDate) return false;
    const pd=new Date(w.planDate); return pd>=from&&pd<=to;
  });
}

function DL_renderDecadeKPI(){
  const base=el('DL_ganttDate').value||null;
  const ws=DL_getDecadeWagons(base);
  const sigs=ws.map(w => DL_calcSignal(w));
  const cnt=s => sigs.filter(x => x===s).length;
  // Уже доставленные (Отправлен с ПЛК) с planeDate в окне декады
  const baseD=base?new Date(base):new Date();
  const from=new Date(baseD);from.setDate(from.getDate()-10);
  const to=new Date(baseD);to.setDate(to.getDate()+1);
  const delivered=DL_getWagonStates().filter(w=>
    w.status==='Отправлен с ПЛК'&&w.planDate&&
    new Date(w.planDate)>=from&&new Date(w.planDate)<=to
  ).length;
  el('DL_decadeKpiRow').innerHTML=[
    {lbl:'Ожидается в декаде', val:ws.length,              color:'var(--accent)'},
    {lbl:'🟢 С запасом',       val:cnt('green'),            color:'var(--green)'},
    {lbl:'🟡🟠 На грани',      val:cnt('yellow')+cnt('orange'), color:'var(--yellow)'},
    {lbl:'🔴 Срыв / ⚫ Потеря',val:cnt('red')+cnt('grey'),  color:'var(--red)'},
    {lbl:'✅ Уже подано',       val:delivered,               color:'var(--muted)'}
  ].map(({ lbl, val, color }) => `<div class="kpi-card" style="--kpi-c:${color}">
    <div class="kpi-lbl">${lbl}</div>
    <div class="kpi-val" style="color:${color}">${val}</div>
  </div>`).join('');

  // Дефицит
  const deficit=DL_getWagonStates().filter(w=>!w.planDate&&!['Отправлен с ПЛК','На ПЛК (ожидание погрузки)','Погружен (ожидание отправления)'].includes(w.status)).length;
  const bannerH=deficit>0?`<div class="deficit-banner"><span>❗</span><span>Дефицит подсыла: ${deficit} вагон(ов) без плановой даты подачи</span></div>`:'';
  ['DL_deficitBanner1','DL_deficitBanner2'].forEach(id => {
    const b=el(id); if(b){b.innerHTML=bannerH;b.style.display=deficit>0?'block':'none';}
  });
}

// ── Гант ──
function DL_renderGantt(){
  const base=el('DL_ganttDate').value?new Date(el('DL_ganttDate').value):new Date();
  const ws=DL_getDecadeWagons(el('DL_ganttDate').value||null);
  const days=[];
  for(let i=-10;i<=0;i++){const d=new Date(base);d.setDate(d.getDate()+i);days.push({lbl:'Д'+(i===0?'0':i),date:d});}
  const hdrCells=days.map(d=>`<div class="gantt-day"><span class="gantt-dhdr">${escH(d.lbl)}<br><span style="font-size:8px">${DL_fmtDs(d.date)}</span></span></div>`).join('');
  if(!ws.length){
    el('DL_ganttWrap').innerHTML=`<div class="empty"><div class="empty-ico">📅</div>Нет вагонов в декаде</div>`;
    el('DL_decadeTbody').innerHTML=`<tr><td colspan="5"><div class="empty">Нет данных</div></td></tr>`;
    return;
  }
  const rs=el('DL_ganttWrap');
  const rStart=days[0].date.getTime(), rEnd=days[days.length-1].date.getTime()+86400000, rLen=rEnd-rStart;
  const barColors={green:'rgba(63,185,80,.5)',yellow:'rgba(210,153,34,.5)',orange:'rgba(240,136,62,.6)',red:'rgba(248,81,73,.5)',grey:'rgba(125,143,163,.28)'};
  const rows=ws.map(w => {
    const sig = DL_calcSignal(w);
    const plan = w.planDate ? parseLocalDate(w.planDate) : null;
    let barL = 0, barW = 100;
    let pmk = '', emk = '';
    if (plan) {
      const pp = Math.max(0, Math.min((plan.getTime()-rStart)/rLen*100, 100));
      pmk = `<div class="gantt-mplan" style="left:${pp}%"></div>`;
      // Закрасить полосу от начала до плановой даты
      barW = Math.min(pp, 100);
    }
    const ico={green:'🟢',yellow:'🟡',orange:'🟠',red:'🔴',grey:'⚫'}[sig||'grey']||'';
    return `<div class="gantt-row">
      <div class="gantt-lbl">${escH(w.wagon)}</div>
      <div class="gantt-tl">
        <div class="gantt-grid">${days.map(()=>'<div class="gantt-day"></div>').join('')}</div>
        ${pmk}${emk}
        <div class="gantt-bar" style="left:${barL}%;width:${barW}%;background:${barColors[sig||'grey']}">${escH(w.wagon)} ${ico}</div>
      </div>
    </div>`;
  }).join('');
  rs.innerHTML=`
    <div class="gantt-row" style="background:var(--s2);border-bottom:1px solid var(--border)">
      <div class="gantt-lbl" style="font-size:10px;color:var(--muted);font-weight:700">ВАГОН</div>
      <div class="gantt-tl"><div class="gantt-grid">${hdrCells}</div></div>
    </div>${rows}
    <div style="display:flex;gap:14px;padding:8px 12px;font-size:10px;color:var(--muted);border-top:1px solid var(--border)">
      <span>▐ Полоса — ход до ПЛК</span>
      <span>│ Белый маркер — плановая дата</span>
      
    </div>`;
  // Таблица декады
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  el('DL_decadeTbody').innerHTML=ws.map(w => {
    const sig = DL_calcSignal(w);
    const delta = w.planDate ? Math.round((today - parseLocalDate(w.planDate)) / 86400000) : null;
    const dS=delta!==null?`<span style="color:${delta>0?'var(--red)':delta<0?'var(--green)':'var(--muted)'};font-family:var(--mono)">${delta>0?'+':''}${delta}</span>`:'—';
    return `<tr><td class="mono">${escH(w.wagon)}</td>
      <td class="mono" style="font-size:11px">${fmtIso(w.planDate)}</td>
      <td>${dS}</td><td>${DL_signalHtml(sig)}</td></tr>`;
  }).join('');
}

// ── Ремонт ──
function DL_renderRepair(){
  const ws=DL_getWagonStates().filter(w => w.status==='В ремонте (вне ПЛК)');
  el('DL_repairCount').textContent=ws.length+' вагонов';
  const byRoad={};
  ws.forEach(w => {const r=w.road||'Неизвестно';byRoad[r]=(byRoad[r]||0)+1;});
  const overdue=ws.filter(w => {
    // Ищем ПЕРВОЕ событие ОТПРАВЛЕН_В_РЕМОНТ (начало текущей ремонтной серии)
    const s=w.history.filter(e => e.type==='ОТПРАВЛЕН_В_РЕМОНТ')[0];
    if(!s) return false;
    return (new Date()-new Date(s.dt))/86400000>DL_REPAIR_NORM;
  }).length;
  el('DL_repairKpiRow').innerHTML=[
    {lbl:'Всего в ремонте',val:ws.length,color:'var(--red)',ico:'🔧'},
    {lbl:'Дорог ремонта',val:Object.keys(byRoad).length,color:'var(--muted)',ico:'🛤'},
    {lbl:'Просрочено',val:overdue,color:'var(--orange)',ico:'⚠'},
    {lbl:'В норме',val:ws.length-overdue,color:'var(--green)',ico:'✓'}
  ].map(({ lbl, val, color, ico }) => `<div class="kpi-card" style="--kpi-c:${color}">
    <div class="kpi-icon">${ico}</div>
    <div class="kpi-lbl">${lbl}</div>
    <div class="kpi-val" style="color:${color}">${val}</div>
  </div>`).join('');
  if(!ws.length){el('DL_repairTbody').innerHTML=`<tr><td colspan="9"><div class="empty"><div class="empty-ico">🔧</div>Вагонов в ремонте нет</div></td></tr>`;return;}
  el('DL_repairTbody').innerHTML=ws.map(w => {
    // Начало ремонта — первое событие ОТПРАВЛЕН_В_РЕМОНТ
    const sent=w.history.filter(e => e.type==='ОТПРАВЛЕН_В_РЕМОНТ')[0];
    const sentDt=sent?new Date(sent.dt):null;
    const daysIn=sentDt?Math.round((new Date()-sentDt)/86400000):null;
    const over=daysIn!==null&&daysIn>DL_REPAIR_NORM;
    const forecast=sentDt?(() => {const d=new Date(sentDt);d.setDate(d.getDate()+DL_REPAIR_NORM);return DL_fmtD(d);})():'—';
    // Последняя известная дислокация из НАХОЖДЕНИЕ_В_РЕМОНТЕ, иначе из ОТПРАВЛЕН_В_РЕМОНТ
    const lastRepEv=[...w.history].reverse().find(e=>['НАХОЖДЕНИЕ_В_РЕМОНТЕ','ОТПРАВЛЕН_В_РЕМОНТ'].includes(e.type));
    const repRoad   = (lastRepEv && lastRepEv.road)    || w.road || '—';
    const repStation= (lastRepEv && lastRepEv.station) || w.station || '—';
    const lastNote  = (w.lastEvent && w.lastEvent.note)  || (sent && sent.note) || '—';
    return `<tr style="${over?'background:rgba(248,81,73,.04)!important':''}">
      <td class="mono">${escH(w.wagon)}</td>
      <td style="font-size:11px">${escH(repRoad)}</td>
      <td style="font-size:11px">${escH(repStation)}</td>
      <td class="mono" style="font-size:11px">${sentDt?DL_fmtDT(sent.dt):'—'}</td>
      <td class="mono" style="color:${over?'var(--red)':'var(--text)'}">${daysIn!==null?daysIn:'—'}</td>
      <td class="mono">${DL_REPAIR_NORM}</td>
      <td>${over?`<span class="badge b-red">+${daysIn-DL_REPAIR_NORM} сут.</span>`:'<span class="badge b-green">В норме</span>'}</td>
      <td class="mono" style="font-size:11px">${forecast}</td>
      <td style="font-size:11px;color:var(--muted)">${escH(lastNote)}</td>
    </tr>`;
  }).join('');
}

// ── Журнал событий ──
function DL_renderEventsTable(){
  let evs=[...DL_DB.events].sort((a,b)=>new Date(b.dt)-new Date(a.dt));
  const fT=el('DL_evFltType').value, fW=(el('DL_evFltWagon').value||'').trim();
  if(fT) evs=evs.filter(e => e.type===fT);
  if(fW) evs=evs.filter(e => e.wagon.includes(fW));
  el('DL_evCount').textContent=evs.length+' записей';
  const evClr={'ПРИВЛЕЧЕН':'b-blue','ОТПРАВЛЕН_ПОСЛЕ_ВЫГРУЗКИ':'b-cyan','ПРОМЕЖУТОЧНАЯ_ДИСЛОКАЦИЯ':'b-muted',
    'ПРИБЫЛ_НА_ПЛК':'b-yellow','ЗАБРАКОВАН':'b-red','ОТПРАВЛЕН_В_РЕМОНТ':'b-orange',
    'НАХОЖДЕНИЕ_В_РЕМОНТЕ':'b-orange','ПРИБЫЛ_ИЗ_РЕМОНТА':'b-yellow','ПОГРУЖЕН':'b-green','ОТПРАВЛЕН_С_ПЛК':'b-muted'};
  if(!evs.length){el('DL_eventsTbody').innerHTML=`<tr><td colspan="8"><div class="empty"><div class="empty-ico">📋</div>Событий нет</div></td></tr>`;return;}
  el('DL_eventsTbody').innerHTML=evs.map((e,i)=>`
    <tr style="animation-delay:${Math.min(i*12,280)}ms">
      <td class="mono">${escH(e.wagon)}</td>
      <td><span class="badge ${evClr[e.type]||'b-muted'}">${escH(DL_EV_LBL[e.type]||e.type)}</span></td>
      <td class="mono" style="font-size:11px">${DL_fmtDT(e.dt)}</td>
      <td style="font-size:11px">${escH(e.road || '—')}</td>
      <td style="font-size:11px">${escH(e.station || '—')}</td>
      <td>${e.state==='Груженый'?'<span class="badge b-blue">Груженый</span>':'<span class="badge b-muted">Порожний</span>'}</td>
      <td style="font-size:11px;color:var(--muted)">${escH(e.operator|| '—')}</td>
      <td style="font-size:11px;color:var(--muted)">${escH(e.note|| '—')}</td>
      <td><button class="btn btn-danger btn-xs" data-evid="${escH(e._id)}" onclick="DL_deleteEvent(this.dataset.evid)">✕</button></td>
    </tr>`).join('');
}
function DL_deleteEvent(id){
  DL_DB.events=DL_DB.events.filter(e => String(e._id)!==String(id));
  DL_saveDB();DL_renderAll();
}

// ── История вагона ──
function DL_showHistory(wagon){
  const evs=DL_DB.events
    .filter(e => e.wagon === wagon)
    .sort((a, b) => new Date(a.dt) - new Date(b.dt));
  el('historyTitle').textContent='История вагона '+wagon;
  if(!evs.length){el('historyContent').innerHTML=`<div class="empty">Событий не найдено</div>`;openModal('historyModal');return;}
  const colors=['b-blue','b-cyan','b-yellow','b-orange','b-green','b-muted'];
  el('historyContent').innerHTML=`<div style="max-height:420px;overflow-y:auto;">${evs.map((e,i)=>{
    const isFile = e.type==='ОБНОВЛЕНИЕ_ДИСЛОКАЦИИ';
    let extra='';
    if(isFile){
      const rawLabel = e.fileStatusRaw && e.fileStatusRaw !== e.fileStatus
        ? `<span style="color:var(--orange)">📋 ${escH(e.fileStatusRaw)} → ${escH(e.fileStatus)}</span> `
        : e.fileStatus ? `<span style="color:var(--cyan)">📋 ${escH(e.fileStatus)}</span> ` : '';
      extra += rawLabel;
      if(e.hoursAtStation!=null) extra+=`⏱ ${e.hoursAtStation.toFixed(1)} ч/ст `;
      if(e.distanceLeft!=null)   extra+=`📐 ${e.distanceLeft} км `;
      if(e.fileLastOpDt)         extra+=`🕐 Посл.оп: ${DL_fmtDT(e.fileLastOpDt)} `;
    }
    return `
    <div style="display:flex;gap:10px;padding:8px 0;border-bottom:1px solid rgba(33,41,58,.5)${isFile?';background:rgba(57,208,216,.04)':''}">
      <div style="width:22px;height:22px;border-radius:50%;background:var(--s2);border:2px solid var(--border);display:flex;align-items:center;justify-content:center;flex-shrink:0;font-size:11px;font-weight:700;color:var(--muted)">${i+1}</div>
      <div style="flex:1">
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <span class="badge ${isFile?'b-cyan':colors[i%6]}">${escH(DL_EV_LBL[e.type]||e.type)}</span>
          <span class="mono" style="font-size:11px;color:var(--muted)">${DL_fmtDT(e.dt)}</span>
        </div>
        <div style="font-size:11px;color:var(--muted);margin-top:3px">
          ${e.road?'🛤 '+escH(e.road):''}${e.station?' / 📍 '+escH(e.station):''}
          ${e.state?' · '+escH(e.state):''}${e.note?' · <em>'+escH(e.note)+'</em>':''}
          ${extra?`<br><span style="font-size:10px;color:var(--cyan)">${extra}</span>`:''}
        </div>
      </div>
    </div>`; }).join('')}</div>`;
  openModal('historyModal');
}

// ── Форма событий ──
function DL_onEvTypeChange() {
  const t = el('ev-type').value;
  // Декада+месяц — только для ПРИВЛЕЧЕН
  el('ev-plan-row').style.display = t === 'ПРИВЛЕЧЕН' ? 'grid' : 'none';
  // Авто-заполнение дороги/станции для ПЛК-событий
  if (['ПРИБЫЛ_НА_ПЛК','ЗАБРАКОВАН','ПРИБЫЛ_ИЗ_РЕМОНТА','ПОГРУЖЕН','ОТПРАВЛЕН_С_ПЛК'].includes(t)) {
    el('ev-road').value    = DL_PLK_ROAD;
    el('ev-station').value = DL_PLK_STATION;
  }
}

// Авто-расчёт плановой даты из декады + месяца
function DL_onPlanDecadeChange() {
  const dec = parseInt(el('ev-plan-decade').value) || 1;
  const mon = el('ev-plan-month').value;
  const date = DL_decadeToDate(dec, mon);
  if (date && el('ev-plan-date')) el('ev-plan-date').value = date;
}
function DL_addEvFor(wagon){el('ev-wagon').value=wagon;openModal('eventModal');}

function DL_decadeToDate(decade, monthStr) {
  // Возвращает последний день декады как ISO date string
  if(!monthStr) return null;
  const [y,m]=monthStr.split('-').map(Number);
  // Последний день декады: 1→10, 2→20, 3→последний день месяца
  let day;
  if(decade===1) day=10;
  else if(decade===2) day=20;
  else { day=new Date(y, m, 0).getDate(); } // последний день месяца
  return `${String(y)}-${String(m).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
}

function DL_saveEvent(){
  const wagon=el('ev-wagon').value.trim();
  const type=el('ev-type').value;
  const dt=el('ev-dt').value;
  if(!wagon||!type||!dt){showToast('Заполните обязательные поля','error');return;}
  if(wagon.length<6){showToast('Номер вагона некорректен','error');return;}

  // Плановая дата — явная или из декады+месяца
  let planDate = null;
  if (type === 'ПРИВЛЕЧЕН') {
    const explicitDate = el('ev-plan-date') && el('ev-plan-date').value;
    if (explicitDate) {
      planDate = explicitDate;
    } else {
      const dec = parseInt(el('ev-plan-decade').value) || 1;
      const mon = el('ev-plan-month').value;
      planDate = DL_decadeToDate(dec, mon);
    }
  }

  DL_DB.events.push({
    _id:generateId(), wagon, type, dt,
    road:el('ev-road').value.trim(), station:el('ev-station').value.trim(),
    state:el('ev-state').value,
    planDate,
    planDecade: type === 'ПРИВЛЕЧЕН' ? parseInt(el('ev-plan-decade').value) || null : null,
    planMonth:  type === 'ПРИВЛЕЧЕН' ? el('ev-plan-month').value || null : null,
    operator:   el('ev-operator').value.trim() || null,
    note:el('ev-note').value.trim()||null
  });
  DL_saveDB();

  // Пункт 9: если ПРИБЫЛ_НА_ПЛК — синхронизировать с модулем НЗ
  if(type==='ПРИБЫЛ_НА_ПЛК') DL_syncArrivalToNZ(wagon, dt);

  DL_renderAll();
  closeModal('eventModal');
  ['ev-wagon','ev-type','ev-road','ev-station','ev-note','ev-plan-month','ev-operator','ev-plan-date'].forEach(id => { const e = el(id); if (e) e.value = ''; });
  el('ev-state').value='Порожний';
  el('ev-plan-decade').value='1';
  el('ev-plan-row').style.display='none';
  el('ev-dt').value=new Date().toISOString().slice(0,16);
  showToast('Событие зарегистрировано','success');
}


/* ══════════════════════════════════════════════════════════════════
   НОВЫЕ ФУНКЦИИ v8
══════════════════════════════════════════════════════════════════ */

// ── [2] Экспорт НЗ в Excel ──
function NZ_exportXLSX(){
  if (typeof XLSX === 'undefined') {
    showToast('Библиотека XLSX не загружена', 'error');
    return;
  }
  const ws=NZ_getMonthWagons();
  if(!ws.length){showToast('Нет данных для экспорта','warning');return;}
  const m=el('NZ_reportMonth').value||NZ.currentMonth;
  const { d1, d2, d3 } = NZ.plans;
  const plans = [d1, d2, d3];
  const facts=[1,2,3].map(d => ws.filter(w => w.decade===d&&NZ_isFact(w)).length);
  const braks=[1,2,3].map(d => ws.filter(w => w.decade===d&&w.status==='Отправлен'&&w.cargoType==='Брак').length);
  const tP=plans.reduce((a,b)=>a+b,0), tF=facts.reduce((a,b)=>a+b,0);
  const pct=tP>0?Math.round(tF/tP*100):0;
  const today=new Date().toLocaleString('ru-RU');

  // Лист 1 — Сводка
  const summaryAOA=[
    [`${APP_TITLE} — Наряд-заказы КР`,'','',''],
    ['Период:',m,'',''],
    ['Сформирован:',today,'',''],
    ['','','',''],
    ['Декада','План','Факт','% вып.'],
    ['1-я декада',plans[0],facts[0],plans[0]>0?Math.round(facts[0]/plans[0]*100)+'%':'—'],
    ['2-я декада',plans[1],facts[1],plans[1]>0?Math.round(facts[1]/plans[1]*100)+'%':'—'],
    ['3-я декада',plans[2],facts[2],plans[2]>0?Math.round(facts[2]/plans[2]*100)+'%':'—'],
    ['','','',''],
    ['ИТОГО',tP,tF,pct+'%'],
    ['','','',''],
    ['Отправлено в брак',braks.reduce((a,b)=>a+b,0),'',''],
    ['Переходящих',ws.filter(w => w.isTransition).length,'',''],
    ['На ПЛК',ws.filter(w => w.status==='На ПЛК').length,'',''],
  ];

  // Лист 2 — Вагоны
  const hdr=['Вагон','Оператор','Декада','Тип груза','Статус','Дата прибытия','Дата отправки','Суток на ст.','Переходящий','Комментарий'];
  const wagonRows=ws.map(w => {
    const d=NZ_calcDays(w);
    return [w.num,w.operator,w.decade,w.cargoType,w.status,
            w.arrivalDate,w.departureDate||'',d!==null?d:'',w.isTransition?'Да':'',w.comment || ''];
  });

  const wb=XLSX.utils.book_new();
  const wsSummary=XLSX.utils.aoa_to_sheet(summaryAOA);
  const wsWagons=XLSX.utils.aoa_to_sheet([hdr,...wagonRows]);
  wsSummary['!cols']=[{wch:28},{wch:16},{wch:10},{wch:10}];
  wsWagons['!cols']=[14,28,8,12,14,14,14,10,10,32].map(w=>({wch:w}));
  XLSX.utils.book_append_sheet(wb,wsSummary,'Сводка');
  XLSX.utils.book_append_sheet(wb,wsWagons,'Вагоны');
  XLSX.writeFile(wb,`PLK_НЗ_${m}_${new Date().toISOString().slice(0,10)}.xlsx`);
  showToast('Excel-файл создан','success');
}

// ── [3] Обновление фильтра по оператору ──
function NZ_refreshOperatorFilter(){
  const sel=el('NZ_filterOperator'); if(!sel) return;
  const m=el('NZ_reportMonth').value||NZ.currentMonth;
  const ops=[...new Set(NZ.wagons.filter(w => w.reportMonth===m).map(w => w.operator).filter(Boolean))].sort();
  // Сброс к "Все операторы" при каждом обновлении — защита от застрявшего состояния фильтра
  sel.innerHTML='<option value="">Все операторы</option>'+
    ops.map(o=>`<option value="${escH(o)}">${escH(o)}</option>`).join('');
  sel.value='';
}

// ── [4] Суточный оперативный отчёт ──
function switchDailyView(view) {
  const vis = el('dailyReportVisual');
  const txt = el('dailyReportTextView');
  const bV = el('btnDailyVisual');
  const bT = el('btnDailyText');
  if (!vis || !txt) return;
  if (view === 'visual') {
    vis.style.display = 'block';
    txt.style.display = 'none';
    if (bV) bV.classList.add('active');
    if (bT) bT.classList.remove('active');
  } else {
    vis.style.display = 'none';
    txt.style.display = 'block';
    if (bV) bV.classList.remove('active');
    if (bT) bT.classList.add('active');
  }
}

function copyDailyReport() {
  const ta = el('dailyReportText');
  if (!ta || !ta.value) return;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(ta.value)
      .then(() => showToast('Сводка скопирована в буфер обмена', 'success'))
      .catch(() => {
        ta.select();
        document.execCommand('copy');
        showToast('Сводка скопирована', 'success');
      });
  } else {
    ta.select();
    document.execCommand('copy');
    showToast('Сводка скопирована', 'success');
  }
}

function NZ_generateDailyReport() {
  const m   = el('NZ_reportMonth').value || NZ.currentMonth;
  const ws  = NZ_getMonthWagons();
  const now = new Date();
  const day = now.getDate();
  const dec = day <= 10 ? 1 : day <= 20 ? 2 : 3;

  const { d1, d2, d3 } = NZ.plans;
  const plans = [d1, d2, d3];
  const facts = [1, 2, 3].map(d =>
    ws.filter(w => w.decade === d && NZ_isFact(w)).length
  );

  // НЗ: вагоны «На ПЛК» = уже на ПЛК Шиповка
  const onStNZ  = ws.filter(w => w.status === 'На ПЛК').length;
  const brkNZ   = ws.filter(w => w.cargoType === 'Брак').length;

  const dlStates    = DL_getWagonStates();
  const inWay       = dlStates.filter(w => w.status === 'Привлечен (в пути порожний)').length;
  const underUnload = dlStates.filter(w => w.status === 'Привлечен (под выгрузкой)').length;
  const onPlkDL     = dlStates.filter(w => w.status === 'На ПЛК (ожидание погрузки)' && !ws.find(nz=>nz.num===w.wagon)).length;
  const loaded      = dlStates.filter(w => w.status === 'Погружен (ожидание отправления)').length;

  // Суммируем без дублей: НЗ «На ПЛК» + ДЛ «На ПЛК» (не в НЗ)
  const onPlkTotal = onStNZ + onPlkDL;

  const todayStr = now.toISOString().slice(0, 10);
  const expectedToday = dlStates
    .filter(({ planDate }) => planDate && planDate <= todayStr)
    .map(({ wagon }) => wagon);

  const decPlan   = plans[dec - 1];
  const decFact   = facts[dec - 1];
  const decRemain = Math.max(0, decPlan - decFact);
  const decPct    = decPlan > 0 ? Math.round(decFact / decPlan * 100) : 0;

  const dateStr = now.toLocaleString('ru-RU', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });

  const frozen = dlStates.filter(w => {
    if (['На ПЛК (ожидание погрузки)', 'Погружен (ожидание отправления)',
         'Отправлен с ПЛК', 'В ремонте (вне ПЛК)'].includes(w.status)) return false;
    return w.hoursAtStation != null && w.hoursAtStation > 72;
  });

  // Вспомогательная функция: процент выполнения
  const pct = (f, p) => p > 0 ? `${Math.round(f / p * 100)}%` : '—';

  const report = [
    `${APP_TITLE} | ${dateStr}`,
    `${dec}-я декада | Период: ${m}`,
    '─'.repeat(32),
    '📊 ВЫПОЛНЕНИЕ ПЛАНА (план → факт)',
    `  1-я дек.: план ${plans[0]} → факт ${facts[0]} (${pct(facts[0], plans[0])})`,
    `  2-я дек.: план ${plans[1]} → факт ${facts[1]} (${pct(facts[1], plans[1])})`,
    `  3-я дек.: план ${plans[2]} → факт ${facts[2]} (${pct(facts[2], plans[2])})`,
    '─'.repeat(32),
    '🚃 ДИСЛОКАЦИЯ',
    `  На ПЛК (ожид. погр.): ${onPlkTotal}  |  Погружено: ${loaded}`,
    `  В пути (подсыл): ${inWay}  |  Под выгрузкой: ${underUnload}`,
    brkNZ > 0 ? `  ⚠ Брак (НЗ): ${brkNZ}` : '',
    '─'.repeat(32),
    `📋 ТЕКУЩАЯ ДЕКАДА (${dec}-я)`,
    `  План: ${decPlan}  |  Факт: ${decFact}  |  Остаток: ${decRemain}`,
    expectedToday.length > 0
      ? `  🔔 Ожид. прибытие сегодня: ${expectedToday.join(', ')}`
      : '  Прибытий на сегодня не ожидается',
    frozen.length > 0
      ? `  ⚠ Замерли в пути (>72 ч): ${frozen.map(w => w.wagon).join(', ')}`
      : '',
    '─'.repeat(32),
    `Диспетчер ${APP_TITLE}`,
  ].filter(l => l !== '');

  el('dailyReportText').value = report.join('\n');

  // Формируем современный интерактивный дашборд
  if (el('dailyReportVisual')) {
    el('dailyReportVisual').innerHTML = `
      <div style="font-family:var(--font)">
        <!-- Шапка -->
        <div class="rep-hdr">
          <div class="rep-title-box">
            <div class="rep-badge-pill">📋 Оперативная суточная сводка</div>
            <div class="rep-main-title">${escH(APP_TITLE)}</div>
            <div class="rep-sub-meta">
              <span class="rep-meta-chip">🕒 Сформировано: <strong>${dateStr}</strong></span>
              <span class="rep-meta-chip">📅 Текущая декада: <strong>${dec}-я</strong></span>
              <span class="rep-meta-chip">🗓 Месяц: <strong>${escH(m)}</strong></span>
            </div>
          </div>
          <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px">
            <span class="rep-badge ${decPct>=100?'rep-b-green':decPct>=70?'rep-b-yellow':'rep-b-red'}" style="font-size:12px;padding:4px 10px">
              ${dec}-я декада: ${decPct}% выполнения
            </span>
            <span style="font-size:11px;color:var(--muted)">Остаток к подаче: <strong>${decRemain} ваг.</strong></span>
          </div>
        </div>

        <!-- Ключевые блоки -->
        <div class="rep-kpi-grid">
          <div class="rep-kpi-tile" style="border-top:3px solid var(--accent)">
            <div class="rep-kpi-tile-lbl"><span>План ${dec}-й дек.</span><span>🎯</span></div>
            <div class="rep-kpi-tile-val" style="color:#fff">${decPlan}</div>
            <div class="rep-kpi-tile-sub">Факт: <strong style="color:var(--green);margin-left:3px">${decFact}</strong></div>
          </div>
          <div class="rep-kpi-tile" style="border-top:3px solid var(--yellow)">
            <div class="rep-kpi-tile-lbl"><span>На ПЛК (всего)</span><span>🏭</span></div>
            <div class="rep-kpi-tile-val" style="color:var(--yellow)">${onPlkTotal}</div>
            <div class="rep-kpi-tile-sub">Ожидают погрузки</div>
          </div>
          <div class="rep-kpi-tile" style="border-top:3px solid var(--cyan)">
            <div class="rep-kpi-tile-lbl"><span>Погружено</span><span>📦</span></div>
            <div class="rep-kpi-tile-val" style="color:var(--cyan)">${loaded}</div>
            <div class="rep-kpi-tile-sub">Готовы к отправке</div>
          </div>
          <div class="rep-kpi-tile" style="border-top:3px solid var(--accent2)">
            <div class="rep-kpi-tile-lbl"><span>В пути (подсыл)</span><span>🛤</span></div>
            <div class="rep-kpi-tile-val" style="color:#79c0ff">${inWay}</div>
            <div class="rep-kpi-tile-sub">Порожние на подходе</div>
          </div>
          <div class="rep-kpi-tile" style="border-top:3px solid var(--purple)">
            <div class="rep-kpi-tile-lbl"><span>Под выгрузкой</span><span>🔄</span></div>
            <div class="rep-kpi-tile-val" style="color:var(--purple)">${underUnload}</div>
            <div class="rep-kpi-tile-sub">Операции выгрузки</div>
          </div>
        </div>

        <!-- Предупреждения и списки -->
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px;margin-bottom:16px;">
          <!-- Прибытие сегодня -->
          <div style="background:var(--s2);border:1px solid var(--border);border-radius:var(--r);padding:14px;">
            <div style="font-size:11px;font-weight:700;color:var(--cyan);text-transform:uppercase;letter-spacing:.05em;margin-bottom:8px;display:flex;align-items:center;gap:6px">
              <span>🔔 Ожидаемое прибытие сегодня</span>
              <span class="rep-badge rep-b-blue">${expectedToday.length}</span>
            </div>
            ${expectedToday.length > 0
              ? `<div style="display:flex;flex-wrap:wrap;gap:6px">
                  ${expectedToday.map(w => `<span class="rep-wag-chip" style="cursor:pointer" onclick="DL_showHistory('${escH(w)}')">${escH(w)}</span>`).join('')}
                 </div>`
              : '<div style="font-size:12px;color:var(--muted)">На сегодня прибытий не запланировано</div>'}
          </div>

          <!-- Замерли в пути -->
          <div style="background:var(--s2);border:1px solid ${frozen.length?'rgba(240,136,62,.3)':'var(--border)'};border-radius:var(--r);padding:14px;">
            <div style="font-size:11px;font-weight:700;color:${frozen.length?'var(--orange)':'var(--muted)'};text-transform:uppercase;letter-spacing:.05em;margin-bottom:8px;display:flex;align-items:center;gap:6px">
              <span>⚠️ Замерли в пути (>72 ч)</span>
              <span class="rep-badge ${frozen.length?'rep-b-yellow':'rep-b-gray'}">${frozen.length}</span>
            </div>
            ${frozen.length > 0
              ? `<div style="display:flex;flex-wrap:wrap;gap:6px">
                  ${frozen.map(w => `<span class="rep-wag-chip" style="color:var(--orange);border-color:rgba(240,136,62,.3);cursor:pointer" onclick="DL_showHistory('${escH(w.wagon)}')">${escH(w.wagon)} (${w.hoursAtStation}ч)</span>`).join('')}
                 </div>`
              : '<div style="font-size:12px;color:var(--muted)">Вагонов с задержкой более 72 часов нет</div>'}
          </div>
        </div>

        ${brkNZ > 0 ? `
        <div style="background:rgba(248,81,73,.08);border:1px solid rgba(248,81,73,.25);border-radius:var(--r);padding:12px 16px;margin-bottom:14px;display:flex;align-items:center;gap:10px">
          <span style="font-size:16px">🚫</span>
          <div style="font-size:12px;color:var(--red);font-weight:600">
            В текущем месяце выявлено бракованных вагонов: ${brkNZ} ваг.
          </div>
        </div>` : ''}

        <!-- Подпись -->
        <div style="display:flex;justify-content:space-between;align-items:center;padding:12px 16px;background:var(--s1);border:1px solid var(--border);border-radius:var(--r);font-size:11px;color:var(--muted);flex-wrap:wrap;gap:8px">
          <div>Сводка сформирована автоматически для смены дежурного диспетчера</div>
          <div style="font-weight:700;color:var(--text)">Диспетчер: ${escH(APP_TITLE)}</div>
        </div>
      </div>`;
  }

  // Переключаем по умолчанию на визуальный вид
  switchDailyView('visual');

  openModal('dailyReportModal');
}

// ── [5] Детализация дефицита декады ──



// ── [7] Карточка вагона (НЗ + Дислокация) ──
function NZ_openWagonCard(wagNum, nzId) {
  el('wagonCardTitle').textContent = `🚃 Вагон ${wagNum}`;
  const nzW     = NZ.wagons.find(({ id }) => String(id) === String(nzId));
  const dlEvs   = DL_DB.events.filter(e => e.wagon === wagNum).sort((a, b) => new Date(a.dt) - new Date(b.dt));
  const dlState = DL_getWagonStates().find(({ wagon }) => wagon === wagNum);
  let html = '';

  // НЗ блок
  if (nzW) {
    const { operator, decade, status, cargoType, arrivalDate, departureDate, isTransition, comment } = nzW;
    const d = NZ_calcDays(nzW);
    const statusHtml = status === 'Отправлен'
      ? '<span style="color:var(--green)">✓ Отправлен</span>'
      : '<span style="color:var(--yellow)">🏭 На ПЛК</span>';
    html += `<div class="wagon-card-section">
      <div class="wagon-card-section-title">📋 Наряд-заказ</div>
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:4px">
        ${[
          ['Оператор',    escH(operator)],
          ['Декада',      `${decade}-я`],
          ['Статус',      statusHtml],
          ['Тип груза',   escH(cargoType)],
          ['Прибытие',    fmtIso(arrivalDate)],
          ['Отправка',    departureDate ? fmtIso(departureDate) : '—'],
          ['Суток на ст.', d !== null ? `${d} сут.` : '—'],
          ['Переходящий', isTransition ? '<span style="color:var(--purple)">↗ Да</span>' : '—'],
          ['Комментарий', comment ? escH(comment) : '—'],
        ].map(([k, v]) => `<div style="background:var(--s2);border:1px solid var(--border);border-radius:var(--r);padding:8px 10px;">
          <div style="font-size:10px;color:var(--muted);text-transform:uppercase;letter-spacing:.04em;margin-bottom:3px">${k}</div>
          <div style="font-size:12px;font-weight:600">${v}</div>
        </div>`).join('')}
      </div>
    </div>`;
  }

  // Дислокация: текущий статус
  if(dlState){
html+=`<div class="wagon-card-section">
      <div class="wagon-card-section-title">🗺 Текущая дислокация</div>
      <div style="display:flex;flex-wrap:wrap;gap:8px;font-size:12px">
        <span class="badge ${DL_ST_BADGE[dlState.status]||'b-muted'}">${escH(dlState.status)}</span>
        <span style="color:var(--muted)">🛤 ${escH(dlState.road || '—')}</span>
        <span style="color:var(--muted)">📍 ${escH(dlState.station || '—')}</span>
        ${dlState.hoursAtStation!=null?`<span style="color:${dlState.hoursAtStation>48?'var(--red)':'var(--muted)'}">⏱ ${dlState.hoursAtStation.toFixed(1)} ч/ст</span>`:''}
        ${dlState.distanceLeft!=null?`<span style="color:var(--muted)">📐 ${dlState.distanceLeft} км</span>`:''}
        ${DL_signalHtml(DL_calcSignal(dlState))}
      </div>
    </div>`;
  }

  // Журнал событий
  if(dlEvs.length){
    const evClr={'ПРИВЛЕЧЕН':'b-blue','ОТПРАВЛЕН_ПОСЛЕ_ВЫГРУЗКИ':'b-cyan','ПРОМЕЖУТОЧНАЯ_ДИСЛОКАЦИЯ':'b-muted',
      'ПРИБЫЛ_НА_ПЛК':'b-yellow','ЗАБРАКОВАН':'b-red','ОТПРАВЛЕН_В_РЕМОНТ':'b-orange',
      'НАХОЖДЕНИЕ_В_РЕМОНТЕ':'b-orange','ПРИБЫЛ_ИЗ_РЕМОНТА':'b-yellow','ПОГРУЖЕН':'b-green',
      'ОТПРАВЛЕН_С_ПЛК':'b-muted','ОБНОВЛЕНИЕ_ДИСЛОКАЦИИ':'b-cyan'};
    html+=`<div class="wagon-card-section">
      <div class="wagon-card-section-title">📋 Журнал событий дислокации (${dlEvs.length})</div>
      <div style="max-height:260px;overflow-y:auto;">
        ${dlEvs.map((e,i)=>{
          const isFile=e.type==='ОБНОВЛЕНИЕ_ДИСЛОКАЦИИ';
          return `<div style="display:flex;gap:8px;padding:7px 0;border-bottom:1px solid rgba(33,41,58,.5)${isFile?';background:rgba(57,208,216,.03)':''}">
            <div style="width:20px;height:20px;border-radius:50%;background:var(--s2);border:2px solid var(--border);
              display:flex;align-items:center;justify-content:center;flex-shrink:0;font-size:10px;color:var(--muted)">${i+1}</div>
            <div style="flex:1;font-size:11px">
              <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
                <span class="badge ${evClr[e.type]||'b-muted'}">${escH(DL_EV_LBL[e.type]||e.type)}</span>
                <span class="mono" style="font-size:10px;color:var(--muted)">${DL_fmtDT(e.dt)}</span>
              </div>
              <div style="color:var(--muted);margin-top:2px">
                ${e.road?'🛤 '+escH(e.road):''}${e.station?' · 📍 '+escH(e.station):''}
                ${e.note?' · <em>'+escH(e.note)+'</em>':''}
              </div>
            </div>
          </div>`;
        }).join('')}
      </div>
    </div>`;
  } else {
    html+=`<div class="wagon-card-section">
      <div class="wagon-card-section-title">📋 Журнал событий дислокации</div>
      <div style="color:var(--muted);font-size:12px">События не зарегистрированы</div>
    </div>`;
  }

  el('wagonCardContent').innerHTML=html;
  openModal('wagonCardModal');
}

// ── [8] Алерт: замерли в пути ──
function DL_renderFrozenAlert(){
  const cont=el('DL_frozenAlert'); if(!cont) return;
  const states=DL_getWagonStates().filter(w => {
    if(['На ПЛК (ожидание погрузки)','Погружен (ожидание отправления)',
        'Отправлен с ПЛК','В ремонте (вне ПЛК)'].includes(w.status)) return false;
    return w.hoursAtStation!=null&&w.hoursAtStation>72;
  });
  if(!states.length){cont.style.display='none';cont.innerHTML='';return;}
  cont.style.display='block';
  cont.innerHTML=`<div class="frozen-banner">
    <div style="font-size:12px;font-weight:700;color:var(--orange);margin-bottom:8px">
      ⚠ Замерли в пути — стоят на станции более 72 часов: ${states.length} вагон(ов)
    </div>
    <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center">
      ${[...states].sort((a, b) => b.hoursAtStation - a.hoursAtStation).map(({ wagon, station, hoursAtStation }) => `
        <span class="badge b-orange" style="cursor:pointer" data-wagon="${escH(wagon)}" onclick="DL_addEvFor(this.dataset.wagon)"
          title="${escH(station || '—')} · ${(hoursAtStation || 0).toFixed(0)} ч · нажмите для добавления события">
          ${escH(wagon)}
          <span style="opacity:.75;font-size:9px">${(hoursAtStation || 0).toFixed(0)}ч</span>
        </span>`).join('')}
    </div>
    <div style="font-size:10px;color:var(--muted);margin-top:6px">
      Нажмите на вагон → добавить событие / запрос информации по ГУ-23
    </div>
  </div>`;
}

// ── [9] Авто-проверка сдвига декады после импорта ──
function DL_checkDecadeShift(){
  const states=DL_getWagonStates();
  const m=NZ.currentMonth;
  const parts=m.split('-');
  if(!parts||parts.length<2) return;
  const y=parseInt(parts[0]),mo=parseInt(parts[1]);
  const suggestions=[];

  NZ.wagons
    .filter(({ reportMonth, status }) => reportMonth === m && status === 'На ПЛК')
    .forEach(({ num, decade, id: wId }) => {
      const dlW = states.find(({ wagon }) => wagon === num);
      if (!dlW || !dlW.planMonth || dlW.planMonth !== m) return;
      const planDec = dlW.planDecade || 0;
      if (planDec && planDec !== decade) {
        suggestions.push({ wagon: num, cur: decade, sug: planDec, id: wId });
      }
    });

  if(!suggestions.length) return;

  // Собираем тост с деталями
  const detail=suggestions.map(s=>`${s.wagon}: ${s.cur}→${s.sug} дек. ()`).join(', ');
  showToast(`📅 Сдвиг ETA у ${suggestions.length} вагон(ов): ${detail.slice(0,80)}${detail.length>80?'…':''}. Открыть НЗ для переноса?`,'warning',9000);

  // Предлагаем перенос декады
  setTimeout(() => {
    if(suggestions.length===0) return;
    const lines2 = ['📅 Плановая декада изменилась — предлагается перенос:', ''];
    suggestions.forEach(({ wagon, cur, sug }) => lines2.push(`• ${wagon}: ${cur}-я → ${sug}-я дек.`));
    lines2.push('','Перенести декады?');
    if(confirm(lines2.join('\n'))){
      suggestions.forEach(({ id, sug }) => {
        const w = NZ.wagons.find(({ id: wId }) => wId === id);
        if (w) w.decade = sug;
      });
      NZ_saveWagons();
      NZ_renderAll();
      showToast(`Перенесено ${suggestions.length} вагон(ов)`, 'success');
    }
  },400);
}

// ── [10] Оборот по операторам ──
function DL_renderTurnover(){
  const cont=document.getElementById('DL_turnoverContent'); if(!cont) return;
  const states=DL_getWagonStates();
  const turnovers={};

  states.forEach(({ wagon, history, operator: wOp }) => {
    if (!(history && history.length)) return;
    const sorted = [...history].sort((a, b) => new Date(a.dt) - new Date(b.dt));
    let currentAttracted = null;
    sorted.forEach(ev => {
      if (ev.type === 'ПРИВЛЕЧЕН') {
        if (!currentAttracted) {
          currentAttracted = ev;
        }
      } else if (ev.type === 'ОТПРАВЛЕН_С_ПЛК') {
        if (currentAttracted) {
          const days = Math.round((new Date(ev.dt) - new Date(currentAttracted.dt)) / 86400000);
          if (days >= 0 && days <= 180) {
            const op = currentAttracted.operator || wOp || 'Неизвестно';
            if (!turnovers[op]) turnovers[op] = [];
            turnovers[op].push({ wagon, days });
          }
          currentAttracted = null;
        }
      }
    });
  });


  const rows = Object.entries(turnovers).map(([op, arr]) => {
    const daysList = arr.map(({ days }) => days);
    return {
      op,
      count: arr.length,
      avg:   (daysList.reduce((s, d) => s + d, 0) / daysList.length).toFixed(1),
      min:   Math.min(...daysList),
      max:   Math.max(...daysList),
    };
  }).sort((a, b) => parseFloat(a.avg) - parseFloat(b.avg));

  // KPI
  const allDays    = Object.values(turnovers).flat().map(({ days }) => days);
  const totalCycles = allDays.length;
  const avgAll = totalCycles > 0 ? (allDays.reduce((a, b) => a + b, 0) / totalCycles).toFixed(1) : '—';
  const minAll = totalCycles > 0 ? Math.min(...allDays) : '—';
  const maxAll = totalCycles > 0 ? Math.max(...allDays) : '—';

  const kpiItems = [
    { lbl: 'Операторов',       val: rows.length,                                           color: 'var(--accent)' },
    { lbl: 'Циклов (вагонов)', val: totalCycles,                                           color: 'var(--cyan)'   },
    { lbl: 'Ср. оборот',       val: avgAll !== '—' ? `${avgAll} сут` : '—',               color: 'var(--yellow)' },
    { lbl: 'Лучший / Худший',  val: totalCycles > 0 ? `${minAll} / ${maxAll} сут` : '—', color: 'var(--muted)'  },
  ];
  el('DL_turnoverKpiRow').innerHTML = kpiItems.map(({ lbl, val, color }) => `
    <div class="kpi-card" style="--kpi-c:${color}">
      <div class="kpi-lbl">${lbl}</div>
      <div class="kpi-val" style="color:${color};font-size:${String(val).length > 6 ? '16px' : '22px'}">${val}</div>
    </div>`).join('');

  if (!rows.length) {
    cont.innerHTML = '<div class="empty"><div class="empty-ico">⏱</div>Недостаточно данных<br><span style="font-size:11px">Нужны события ПРИВЛЕЧЕН + ОТПРАВЛЕН С ПЛК для одного вагона</span></div>';
    return;
  }

  const maxAvg = Math.max(...rows.map(({ avg }) => parseFloat(avg)));
  cont.innerHTML = `<table><thead><tr>
    <th>Оператор</th><th>Вагонов</th><th>Ср. оборот, сут.</th>
    <th>Мин., сут.</th><th>Макс., сут.</th><th style="min-width:120px">Относительно</th>
  </tr></thead><tbody>
    ${rows.map(({ op, count, avg, min, max }) => {
      const avgNum = parseFloat(avg);
      const pct    = maxAvg > 0 ? Math.round(avgNum / maxAvg * 100) : 0;
      const col    = avgNum <= 20 ? 'var(--green)' : avgNum <= 35 ? 'var(--yellow)' : 'var(--red)';
      return `<tr>
        <td style="max-width:200px;overflow:hidden;text-overflow:ellipsis" title="${escH(op)}">${escH(op)}</td>
        <td class="mono">${count}</td>
        <td class="mono" style="color:${col};font-weight:700">${avg}</td>
        <td class="mono" style="color:var(--green)">${min}</td>
        <td class="mono" style="color:var(--red)">${max}</td>
        <td><div class="turnover-bar-wrap">
          <div class="turnover-bar-fill" style="background:${col};width:${pct}%"></div>
        </div></td>
      </tr>`;
    }).join('')}
  </tbody></table>`;
}


// ── Импорт дислокации из файла КР (xlsx) ──
function DL_importDislo(event){
  if (typeof XLSX === 'undefined') {
    showToast('Библиотека XLSX не загружена', 'error');
    return;
  }
  const file = event.target.files[0];
  if(!file){ return; }
  event.target.value=''; // сброс, чтобы можно было загружать тот же файл повторно
  const reader = new FileReader();
  reader.onload = (e) => {
    try{
      // Разбор Excel через SheetJS
      const wb = XLSX.read(e.target.result, {type:'array'});
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(ws, {defval:''});

      if(!rows.length){ showToast('Файл пуст или не распознан','error'); return; }

      // Заголовки — допускаем небольшую вариативность (trim)
      const get = (row, ...keys) => {
        for(const k of keys){
          const found = Object.keys(row).find(h => h.trim()===k.trim());
          if(found) return row[found];
        }
        return '';
      };

      // Конвертация Excel-сериала даты → читаемая строка datetime
      const xlDateToStr = (serial) => {
        if(!serial || isNaN(serial)) return null;
        const d = new Date(Math.round((Number(serial) - 25569) * 86400000));
        return d.toISOString().slice(0,16);
      };

      // Текущие вагоны в контуре (только те, что уже внесены вручную)
      const knownWagons = new Set(DL_DB.events.map(e => String(e.wagon).trim()));

      // Определяем новые вагоны из файла
      const newWagonNums = new Set();
      rows.forEach(row => {
        const wagNum = String(get(row, 'Номер вагона') || '').trim();
        if (wagNum && !knownWagons.has(wagNum)) {
          newWagonNums.add(wagNum);
        }
      });

      let importNew = true;
      if (newWagonNums.size > 0) {
        importNew = confirm(`Импортировать новые вагоны в контур? (Найдено новых: ${newWagonNums.size})`);
      }

      const now = new Date().toISOString().slice(0,16);
      let updated=0, newAdded=0, notFound=0, arrivals=[];

      rows.forEach(row => {
        const wagNum = String(get(row,'Номер вагона')||'').trim();
        if(!wagNum){ return; }

        const fileStatus   = String(get(row,'Состояние вагона')||'').trim();
        const station      = String(get(row,'Станция дислокации')||'').trim().toUpperCase();
        const road         = String(get(row,'Дорога дислокации')||'').trim();
        const departSt     = String(get(row,'Станция отправления')||'').trim().toUpperCase();
        const hoursRaw     = get(row,'Время нахождения на станции дислокации');
        const hoursAtSt    = hoursRaw !== '' ? parseFloat(hoursRaw) : null;
        const daysAtSt     = hoursAtSt !== null ? Math.round(hoursAtSt / 24 * 10) / 10 : null;
        const distRaw      = get(row,'Расстояние осталось (от текущей станции)');
        const distanceLeft = distRaw !== '' ? parseInt(distRaw) : null;
        const lastOpSerial = get(row,'Дата и время последней операции');
        const fileLastOpDt = xlDateToStr(lastOpSerial);
        const loadedFlag   = String(get(row,'Груж\\Порож','Груж/Порож')||'').trim();
        const state        = loadedFlag === 'ГРУЖ' ? 'Груженый' : 'Порожний';
        const opName       = String(get(row,'Операция(полное наименование)')||'').trim();
        // Новые поля
        const owner        = String(get(row,'Собственник','Владелец','Оператор')||'').trim();
        const destStation  = String(get(row,'Станция назначения','Станция выгрузки','Станция получателя')||'').trim().toUpperCase();
        const destRoad     = String(get(row,'Дорога назначения','Дорога получателя')||'').trim();
        // Расчётная дата прибытия: сегодня + км/250 км·сут
        const calcArrival  = distanceLeft > 0
          ? new Date(Date.now() + (distanceLeft / 250) * 86400000).toISOString().slice(0,10)
          : null;

        if(!knownWagons.has(wagNum)){
          if(!importNew){
            notFound++;
            return;
          }
          // Инициализируем вагон в контуре: создаём первичное событие ПРИВЛЕЧЕН
          const arrD = calcArrival ? parseLocalDate(calcArrival) : new Date();
          const day = arrD ? arrD.getDate() : 1;
          const dec = day <= 10 ? 1 : day <= 20 ? 2 : 3;
          const mon = calcArrival ? calcArrival.slice(0, 7) : now.slice(0, 7);

          const initEv = {
            _id:        generateId(),
            wagon:      wagNum,
            type:       'ПРИВЛЕЧЕН',
            dt:         fileLastOpDt || now,
            road:       road || '—',
            station:    station || '—',
            state,
            planDate:   calcArrival || null,
            planDecade: dec,
            planMonth:  mon,
            operator:   owner || null,
            owner:      owner || '',
            note:       'Авто-инициализация из файла дислокации'
          };
          DL_DB.events.push(initEv);
          knownWagons.add(wagNum);
          newAdded++;
        }

        // ── Полная логика маппинга статуса по станции/отправлению ──
        let effectiveFileStatus = fileStatus;
        let statusNote = opName || null;

        if(fileStatus === 'Гружёный ход'){
          const fromPLK = departSt.includes('ШИПОВКА');
          if(fromPLK){
            effectiveFileStatus = 'Гружёный ход';          // → Отправлен с ПЛК
          } else {
            effectiveFileStatus = 'Гружёный ход (не с ПЛК)'; // → Привлечен (под выгрузкой)
            statusNote = (opName ? opName + ' · ' : '') +
                         'Груж.ход от ' + (departSt || '—') + ' → на выгрузку';
          }
        } else if(fileStatus === 'Под погрузкой'){
          const atPLK = station.includes('ШИПОВКА');
          if(atPLK){
            effectiveFileStatus = 'Под погрузкой';          // → На ПЛК (ожидание погрузки)
          } else {
            effectiveFileStatus = 'Под погрузкой (не ПЛК)'; // → Привлечен (под выгрузкой)
            statusNote = (opName ? opName + ' · ' : '') +
                         'Погрузка на ' + (station || '—') + ' (не ПЛК)';
          }
        }

        // Если вагон уже на Шиповке по файлу — сигнал для НЗ
        const atShipovka = station.includes('ШИПОВКА');
        if(atShipovka && fileStatus==='Под погрузкой'){
          arrivals.push(wagNum);
        }

        // Создаём событие обновления дислокации
        const ev = {
          _id:          generateId(),
          wagon:        wagNum,
          type:         'ОБНОВЛЕНИЕ_ДИСЛОКАЦИИ',
          dt:           now,
          road:         road        || '—',
          station:      station     || '—',
          state,
          fileStatus:        effectiveFileStatus,
          fileStatusRaw:     fileStatus,
          hoursAtStation:    hoursAtSt,
          daysAtStation:     daysAtSt,
          distanceLeft,
          destStation:  destStation || '',
          destRoad:     destRoad    || '',
          owner:        owner       || '',
          calcArrival,
          fileLastOpDt,
          note:         statusNote,
          operator:     owner       || null,
        };

        // Удаляем предыдущее авто-обновление если было — оставляем только последнее
        DL_DB.events = DL_DB.events.filter(e=>
          !(e.wagon===wagNum && e.type==='ОБНОВЛЕНИЕ_ДИСЛОКАЦИИ')
        );
        DL_DB.events.push(ev);
        updated++;
      });

      DL_saveDB();
      DL_renderAll();
      setTimeout(DL_checkDecadeShift, 600);

      // Сводка
      let msg = `📂 Обновлено: ${updated} вагонов`;
      if(newAdded>0) msg += ` (новых в контуре: ${newAdded})`;
      if(notFound>0) msg += ` · не в контуре: ${notFound}`;
      showToast(msg, updated>0?'success':'warning');

      // Уведомление о прибытии на Шиповку
      if(arrivals.length>0){
        setTimeout(() => {
          showToast(
            `🚃 Прибыли на Шиповку: ${arrivals.join(', ')} — проверьте Наряд-заказы`,
            'info', 7000
          );
        }, 800);
      }

    } catch(err){
      console.error('DL_importDislo:', err);
      showToast(`Ошибка чтения файла: ${err.message}`, 'error');
    }
  };
  reader.readAsArrayBuffer(file);
}

// ── Бэкап ──
function DL_exportJSON(){
  downloadText(JSON.stringify(DL_DB,null,2),`PLK_DL_backup_${Date.now()}.json`,'application/json');
  showToast('Бэкап дислокации сохранён','success');
}

// ── Импорт бэкапа ──
function DL_importJSON(){ el('DL_jsonInput').click(); }

function DL_handleImport(e){
  const file = e.target.files[0];
  if(!file) return;
  const r = new FileReader();
  r.onload = (ev) => {
    try{
      const raw = ev.target.result;
      const data = JSON.parse(raw);

      // Поддержка форматов: {events:[...]}, [...], {data:{events:[...]}}, {wagons:[...]} (на всякий случай)
      let events;
      let meta = {};
      if (Array.isArray(data)) {
        events = data;
      } else if (Array.isArray(data.events)) {
        events = data.events;
        meta   = data;
      } else if (data && Array.isArray(data.data && data.data.events)) {
        events = data.data.events;
        meta   = data.data;
      } else if (data && Array.isArray(data.wagons)) {
        // На случай, если кто-то подсунет бэкап НЗ — вежливо отказываем
        throw new Error('Похоже, это бэкап Наряд-заказов, а не Дислокации. Ожидается файл PLK_DL_backup_*.json');
      } else {
        throw new Error('Не удалось распознать формат файла. Ожидается объект {events:[...]} или массив событий.');
      }

      if(!confirm(`Импортировать бэкап дислокации (${events.length} событий)? Текущий журнал будет заменён.`)) {
        e.target.value = '';
        return;
      }

      DL_DB = { ...DL_DB, ...meta, events };
      DL_saveDB();
      DL_renderAll();
      setTimeout(DL_checkDecadeShift, 600);
      showToast(`Импортировано ${events.length} событий дислокации`,'success');
    }catch(err){
      showToast(`Ошибка импорта: ${err.message}`,'error');
      console.error('DL_handleImport:', err);
    }
    e.target.value = '';
  };
  r.onerror = () => showToast('Не удалось прочитать файл','error');
  r.readAsText(file, 'UTF-8');
}

// ── Пункт 9: синхронизация ПРИБЫЛ_НА_ПЛК → Наряд-заказы ──
function DL_syncArrivalToNZ(wagon, dt) {
  // Не добавлять дубликат, если вагон уже есть в НЗ за этот месяц
  const arrDate = dt ? dt.slice(0,10) : new Date().toISOString().slice(0,10);
  const month   = arrDate.slice(0,7);
  const already = NZ.wagons.find(w => w.num===wagon && w.reportMonth===month);
  if(already){ showToast(`Вагон ${wagon} уже есть в Наряд-заказах за `+month,'info'); return; }

  // Найти данные вагона из событий дислокации
  const states = DL_getWagonStates();
  const ws = states.find(s => s.wagon===wagon);
  const op = (ws && ws.operator) || '';
  const arrD = parseLocalDate(arrDate) || new Date();
  const day = arrD.getDate();
  const dec = day<=10 ? 1 : day<=20 ? 2 : 3;

  const nw = {
    id: generateId(),
    num: wagon,
    operator: op,
    reportMonth: month,
    decade: dec,
    cargoType: 'Порожний',
    arrivalDate: arrDate,
    departureDate: '',
    status: 'На ПЛК',
    isTransition: false,
    comment: 'Авто: из дислокации'
  };
  NZ.wagons.push(nw);
  NZ_saveWagons();
  NZ_renderAllFull();
  showToast(`Вагон ${wagon} добавлен в Наряд-заказы (`+month+`, ${dec}-я дек.)`,'success');
}

// ── renderAll ──
function DL_renderAll() {
  setProgress(15);
  const _renders = [
    DL_renderKPI, DL_renderContour, DL_renderRoadMatrix,
    DL_renderDecadeKPI, DL_renderGantt, DL_renderRepair,
    DL_renderEventsTable, DL_renderFrozenAlert,
  ];
  for (const fn of _renders) {
    try { fn(); }
    catch (e) { console.error(`[DL_renderAll] ${fn.name} failed:`, e); }
  }
  setProgress(100);
  setTimeout(() => setProgress(0), 400);
}

/* ══════════════════════════════════════════════════
   LIQUID GLASS INTERACTIVE ENGINE & THEME CONTROL
══════════════════════════════════════════════════ */
function initLiquidGlass() {
  try {
    const saved = localStorage.getItem('PLK_GLASS_MODE');
    if (saved === 'classic') {
      document.body.classList.add('glass-reduced');
    }
    updateGlassBtnState();

    // Mouse specular reflection tracking (dynamic cursor-following lens highlight)
    let ticking = false;
    document.addEventListener('mousemove', (e) => {
      if (ticking || document.body.classList.contains('glass-reduced')) return;
      ticking = true;
      requestAnimationFrame(() => {
        const card = e.target.closest('.card, .kpi-card, .btn, .rep-decade-card, .rep-kpi-tile');
        if (card) {
          const rect = card.getBoundingClientRect();
          card.style.setProperty('--mouse-x', `${e.clientX - rect.left}px`);
          card.style.setProperty('--mouse-y', `${e.clientY - rect.top}px`);
        }
        ticking = false;
      });
    }, { passive: true });
  } catch (err) {
    console.warn('[LiquidGlass] Init error:', err);
  }
}

function toggleLiquidGlassMode() {
  const isReduced = document.body.classList.toggle('glass-reduced');
  try {
    localStorage.setItem('PLK_GLASS_MODE', isReduced ? 'classic' : 'liquid');
  } catch (e) {}
  updateGlassBtnState();
  if (typeof toast === 'function') {
    toast(isReduced ? 'Режим: Классический интерфейс' : 'Режим: Liquid Glass активирован ✨', 'info');
  }
}

function updateGlassBtnState() {
  const btn = el('btnToggleGlass');
  if (!btn) return;
  const isReduced = document.body.classList.contains('glass-reduced');
  if (isReduced) {
    btn.innerHTML = '◻ Classic';
    btn.style.borderColor = 'var(--border)';
    btn.style.color = 'var(--muted)';
    btn.style.background = 'rgba(255,255,255,0.05)';
  } else {
    btn.innerHTML = '✨ Liquid Glass';
    btn.style.borderColor = 'rgba(56, 139, 253, 0.4)';
    btn.style.color = 'var(--cyan)';
    btn.style.background = 'rgba(56, 139, 253, 0.12)';
  }
}

/* ══════════════════════════════════════════════════
   INIT
══════════════════════════════════════════════════ */
document.addEventListener('DOMContentLoaded', () => {
  // Загружаем данные
  DL_loadDB();
  NZ_init();

  // Дефолтные даты
  const now = new Date();
  el('DL_ganttDate').value = now.toISOString().slice(0,10);
  el('ev-dt').value        = now.toISOString().slice(0,16);

  // Инициализация Liquid Glass движка
  initLiquidGlass();

  // Первый рендер активного модуля
  NZ_renderAll();
});