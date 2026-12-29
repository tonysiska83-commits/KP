'use strict';

/* ══════════════════════════════════════════════════════════════════
   ПЛК «СВЕТЛЫЙ» — КОНТРОЛЬ ДИСЛОКАЦИИ КР (СТ. ШИПОВКА, КЛГ)
   Единая модель: Заказ по декаде + Парсинг Excel + Даты + Отчётность
══════════════════════════════════════════════════════════════════ */

const APP_TITLE = 'ПЛК «Светлый»';
const TARGET_STATION = 'ШИПОВКА';
const TARGET_ROAD = 'КЛГ';
const STORE_KEY = 'plk_svetly_v1';
const LEGACY_KEYS = {
  NZ: 'plk_wagons_v8',
  PLANS: 'plk_plans_v8',
  MONTH: 'plk_month_v8',
  DL: 'plk_dislo_v1',
  DISMISSED: 'plk_svetly_legacy_dismissed',
};

const STAGE_META = {
  ON_PLK:            { label: 'На ПЛК (Шиповка)',      badge: 'b-green',  order: 1 },
  EN_ROUTE_SHIPOVKA: { label: 'В пути на Шиповку',     badge: 'b-cyan',   order: 2 },
  UNLOADING_KLG:     { label: 'Выгрузка / ход КЛГ',    badge: 'b-blue',   order: 3 },
  PLANNED:           { label: 'Заказан (ожидаем)',     badge: 'b-purple', order: 4 },
  DEPARTED:          { label: 'Отправлен с ПЛК',       badge: 'b-muted',  order: 5 },
  REPAIR:            { label: 'Ремонт / Брак',         badge: 'b-red',    order: 6 },
};

const IMPORT_CAT_META = {
  ON_SHIPOVKA:       { label: 'На ст. Шиповка',        badge: 'b-green' },
  EN_ROUTE_SHIPOVKA: { label: 'Порожние → Шиповка',    badge: 'b-cyan'  },
  KLG_APPROACH:      { label: 'Выгрузка / ход КЛГ',    badge: 'b-blue'  },
  REPAIR:            { label: 'В ремонте',             badge: 'b-red'   },
  OTHER:             { label: 'Прочие дороги',         badge: 'b-muted' },
};

const OPERATOR_ALIASES = {
  'талтэктранс': 'ТАЛТЭК ТРАНС',
  'талтэк транс': 'ТАЛТЭК ТРАНС',
  'комэкспо': 'КОМЭКСПО',
  'инкомтранс': 'Инком Транс',
  'инком транс': 'Инком Транс',
  'тб': 'ТБ',
  'утк': 'УТК',
  'отк': 'ОТК',
  'еврологистик': 'Еврологистик',
  'втк логистик': 'ВТК ЛОГИСТИК',
  'европа-калининград ао': 'Европа-Калининград АО',
  'транзит ооо': 'Транзит ООО',
  'транзит сервис': 'ТРАНЗИТ СЕРВИС',
  'ооо "секвойя"': 'ООО "СЕКВОЙЯ"',
};

let STATE = {
  wagons: [],
  plansByMonth: {},
  currentMonth: '',
  lastImportMeta: null,
};

let UI = {
  activeTab: 'main',
  sortBy: 'stage',
  sortDir: 'asc',
  importPreview: null,
  importCategory: 'ALL',
};

/* ══════════════════════════════════════════════════════════════════
   УТИЛИТЫ
══════════════════════════════════════════════════════════════════ */
const isBrowser = typeof document !== 'undefined';
const el = (id) => (isBrowser ? document.getElementById(id) : null);
const pad = (n) => String(n).padStart(2, '0');

function generateId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return String(Date.now()) + '_' + Math.floor(Math.random() * 1000000);
}

function escH(s) {
  if (s == null) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function parseLocalDate(dateStr) {
  if (!dateStr || typeof dateStr !== 'string') return null;
  const m = dateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function fmtIso(iso) {
  if (!iso) return '—';
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : String(iso);
}

function dateToDecade(iso) {
  const d = parseLocalDate(iso);
  if (!d) return 1;
  const day = d.getDate();
  return day <= 10 ? 1 : day <= 20 ? 2 : 3;
}

function normalizeOperator(raw) {
  const cleaned = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  return OPERATOR_ALIASES[cleaned.toLowerCase()] || cleaned;
}

function debounce(fn, ms) {
  let t;
  return function (...args) {
    clearTimeout(t);
    t = setTimeout(() => fn.apply(null, args), ms);
  };
}

function showToast(msg, type = 'info', duration = 3400) {
  if (!isBrowser) return;
  const box = el('toastBox');
  if (!box) return;
  const icons = { success: '✓', error: '✕', warning: '⚠', info: 'ℹ' };
  const t = document.createElement('div');
  t.className = 'toast t-' + type;
  t.innerHTML = `<span>${icons[type] || 'ℹ'}</span><span>${escH(msg)}</span>`;
  box.appendChild(t);
  setTimeout(() => {
    t.style.transition = 'all .25s ease';
    t.style.opacity = '0';
    t.style.transform = 'translateX(110%)';
    setTimeout(() => t.remove(), 260);
  }, duration);
}

function setProgress(p) {
  const b = el('pbar');
  if (b) b.style.width = p + '%';
}

function openModal(id) {
  const m = el(id);
  if (m) m.classList.add('active');
}

function closeModal(id) {
  const m = el(id);
  if (m) m.classList.remove('active');
}

function downloadText(text, name, mime) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: mime }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(a.href);
}

/* ══════════════════════════════════════════════════════════════════
   ЧИСТАЯ БИЗНЕС-ЛОГИКА И ПАРСЕР EXCEL (ТЕСТИРУЕМАЯ В NODE И БРАУЗЕРЕ)
══════════════════════════════════════════════════════════════════ */

function parseExcelDateCell(val) {
  if (val == null || val === '') return null;
  if (val instanceof Date && !isNaN(val.getTime())) {
    return `${val.getUTCFullYear()}-${pad(val.getUTCMonth() + 1)}-${pad(val.getUTCDate())}`;
  }
  if (typeof val === 'number' && isFinite(val) && val > 20000 && val < 100000) {
    const d = new Date(Math.round((val - 25569) * 86400000));
    if (!isNaN(d.getTime())) {
      return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
    }
  }
  const s = String(val).trim();
  // DD/MM/YYYY or DD.MM.YYYY (with optional time)
  const dm = s.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})/);
  if (dm) {
    return `${dm[3]}-${pad(Number(dm[2]))}-${pad(Number(dm[1]))}`;
  }
  // YYYY-MM-DD
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) {
    return `${iso[1]}-${iso[2]}-${iso[3]}`;
  }
  return null;
}

/**
 * Вычисляет дату прибытия на станцию Шиповка из столбца F
 * (Время нахождения на станции дислокации, в сутках).
 */
function computeArrivalFromColF(fileDateStr, daysAtStation) {
  const base = parseLocalDate(fileDateStr);
  if (!base || daysAtStation == null || isNaN(daysAtStation) || daysAtStation < 0) return null;
  // Считаем от 15:00 дня среза (стандартное время выгрузки рассылки в примере — 15:21),
  // чтобы 0.5 сут. давали тот же день (03:00), а 1.5 сут. — предыдущий день.
  const baseTs = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 15, 0, 0).getTime();
  const arr = new Date(baseTs - Number(daysAtStation) * 86400000);
  return `${arr.getFullYear()}-${pad(arr.getMonth() + 1)}-${pad(arr.getDate())}`;
}

function classifyDisloRow(row) {
  const statusUpper = (row.fileStatus || '').toUpperCase();
  const stUpper = (row.station || '').toUpperCase();
  const destUpper = (row.destStation || '').toUpperCase();
  const roadUpper = (row.road || '').toUpperCase();
  const destRoadUpper = (row.destRoad || '').toUpperCase();
  const isEmpty = row.loadedFlag === 'ПОР' || statusUpper.includes('ПОРОЖ');

  if (statusUpper.includes('РЕМОНТ')) return 'REPAIR';
  if (stUpper.includes(TARGET_STATION)) return 'ON_SHIPOVKA';
  if (destUpper.includes(TARGET_STATION) && isEmpty) return 'EN_ROUTE_SHIPOVKA';
  if (roadUpper === TARGET_ROAD || destRoadUpper === TARGET_ROAD) return 'KLG_APPROACH';
  return 'OTHER';
}

/**
 * Разбирает массив сырых JSON-строк (из XLSX.utils.sheet_to_json) в нормализованные записи дислокации.
 */
function parseExcelRows(rawRows) {
  if (!Array.isArray(rawRows)) return [];

  const getCell = (row, ...keys) => {
    const entries = Object.keys(row);
    for (const k of keys) {
      const target = k.trim().toLowerCase();
      const found = entries.find((h) => h.trim().toLowerCase() === target);
      if (found !== undefined && row[found] !== '' && row[found] != null) return row[found];
    }
    return '';
  };

  const parsed = [];
  for (const row of rawRows) {
    const rawNum = String(getCell(row, 'Номер вагона', 'Вагон', '№ вагона')).replace(/\s+/g, '');
    // Отсеиваем итоговую строку (например "176") и пустые строки: ж/д номер вагона — ровно 8 цифр
    if (!/^\d{8}$/.test(rawNum)) continue;

    const wagonType = String(getCell(row, 'Тип вагона') || 'КР').trim();
    const ownerRaw = String(getCell(row, 'Собственник', 'Оператор', 'Владелец')).replace(/\s+/g, ' ').trim();
    const fileStatus = String(getCell(row, 'Состояние вагона')).trim();
    const daysRaw = getCell(row, 'Время нахождения на станции дислокации');
    const daysNum = daysRaw !== '' && !isNaN(Number(daysRaw)) ? Math.round(Number(daysRaw) * 100) / 100 : null;
    const station = String(getCell(row, 'Станция дислокации')).trim().toUpperCase();
    const road = String(getCell(row, 'Дорога дислокации')).trim().toUpperCase();
    const operation = String(getCell(row, 'Операция', 'Операция(полное наименование)')).trim().toUpperCase();
    const destStation = String(getCell(row, 'Станция назначения', 'Станция выгрузки')).trim().toUpperCase();
    const destRoad = String(getCell(row, 'Дорога назначения', 'Дорога получателя')).trim().toUpperCase();
    const distRaw = getCell(row, 'Расстояние осталось (от текущей станции)', 'Расстояние осталось');
    const distanceLeft = distRaw !== '' && !isNaN(Number(distRaw)) ? Math.round(Number(distRaw)) : null;
    const loadedRaw = String(getCell(row, 'Груж\\Порож', 'Груж/Порож')).trim().toUpperCase();
    const loadedFlag = loadedRaw === 'ГРУЖ' ? 'ГРУЖ' : loadedRaw === 'ПОР' ? 'ПОР' : '';
    const calcArrivalRaw = getCell(row, 'Расчетная дата приб.', 'Расчетная дата прибытия');
    const calcArrival = parseExcelDateCell(calcArrivalRaw);

    const item = {
      num: rawNum,
      wagonType,
      ownerRaw,
      operator: normalizeOperator(ownerRaw),
      fileStatus,
      daysAtStation: daysNum,
      station,
      road,
      operation,
      destStation,
      destRoad,
      distanceLeft,
      loadedFlag,
      calcArrival,
    };
    item.category = classifyDisloRow(item);
    parsed.push(item);
  }
  return parsed;
}

function computeStage(w) {
  if (w.stageOverride) return w.stageOverride;
  if (w.defect) return 'REPAIR';
  if (w.departureDate) return 'DEPARTED';

  const d = w.dislo;
  if (d) {
    const cat = classifyDisloRow(d);
    if (cat === 'REPAIR') return 'REPAIR';
    if (cat === 'ON_SHIPOVKA') return 'ON_PLK';
    if (cat === 'EN_ROUTE_SHIPOVKA') return 'EN_ROUTE_SHIPOVKA';
    if (cat === 'KLG_APPROACH' || (d.fileStatus || '').toUpperCase().includes('ВЫГРУЗ')) {
      return 'UNLOADING_KLG';
    }
    if (w.arrivalDate) return 'ON_PLK';
    return 'UNLOADING_KLG';
  }
  if (w.arrivalDate) return 'ON_PLK';
  return 'PLANNED';
}

function calcDwellDays(w, refDateStr = null) {
  if (!w.arrivalDate) return null;
  const start = parseLocalDate(w.arrivalDate);
  const endStr = w.departureDate || refDateStr || (w.dislo && w.dislo.fileDate) || todayISO();
  const end = parseLocalDate(endStr);
  if (!start || !end) return null;
  const diff = Math.round((end.getTime() - start.getTime()) / 86400000);
  return diff >= 0 ? diff : 0;
}

function isFrozenWagon(w) {
  const st = computeStage(w);
  if (st === 'DEPARTED' || st === 'REPAIR' || st === 'PLANNED' || st === 'ON_PLK') return false;
  return Boolean(w.dislo && w.dislo.daysAtStation != null && w.dislo.daysAtStation > 3);
}

/**
 * Определяет, в какую декаду указанного месяца вагон засчитывается как выполненный по прибытию.
 * Возвращает 1|2|3 или null, если вагон не прибыл / брак / не относится к этому месяцу.
 */
function getFulfilledDecadeInMonth(w, month) {
  if (w.defect || !w.arrivalDate) return null;
  const arrMonth = w.arrivalDate.slice(0, 7);
  if (arrMonth === month) return dateToDecade(w.arrivalDate);
  // Переходящий с предыдущего месяца, числящийся в заказах текущего месяца
  if (arrMonth < month && w.reportMonth === month) return Number(w.decade) || 1;
  return null;
}

function getMonthPlans(state, month) {
  const p = (state.plansByMonth && state.plansByMonth[month]) || { d1: 0, d2: 0, d3: 0 };
  return { d1: Number(p.d1) || 0, d2: Number(p.d2) || 0, d3: Number(p.d3) || 0 };
}

function computeMonthSummary(state, month) {
  const plans = getMonthPlans(state, month);
  const monthWagons = state.wagons.filter((w) => w.reportMonth === month || (w.arrivalDate && w.arrivalDate.slice(0, 7) === month));
  // Дедупликация по id (если оба условия сработали — это та же запись)
  const uniqueWagons = Array.from(new Map(monthWagons.map((w) => [w.id, w])).values());

  const decades = [1, 2, 3].map((d) => {
    const plan = plans['d' + d] || 0;
    const arrivedWagons = uniqueWagons.filter((w) => getFulfilledDecadeInMonth(w, month) === d);
    const orderedUnarrived = uniqueWagons.filter(
      (w) => w.reportMonth === month && Number(w.decade) === d && !w.arrivalDate && !w.defect
    );
    const inApproach = orderedUnarrived.filter((w) => {
      const st = computeStage(w);
      return st === 'EN_ROUTE_SHIPOVKA' || st === 'UNLOADING_KLG';
    });
    const plannedOnly = orderedUnarrived.filter((w) => computeStage(w) === 'PLANNED');

    const arrived = arrivedWagons.length;
    const approaching = inApproach.length;
    const orderedOnly = plannedOnly.length;
    const pct = plan > 0 ? Math.round((arrived / plan) * 100) : 0;
    const deficit = Math.max(0, plan - arrived);
    const uncovered = Math.max(0, plan - arrived - approaching);

    return {
      decade: d,
      plan,
      arrived,
      approaching,
      orderedOnly,
      pct,
      deficit,
      uncovered,
    };
  });

  const totalPlan = decades.reduce((s, x) => s + x.plan, 0);
  const totalArrived = decades.reduce((s, x) => s + x.arrived, 0);
  const totalApproaching = uniqueWagons.filter((w) => {
    const st = computeStage(w);
    return st === 'EN_ROUTE_SHIPOVKA' || st === 'UNLOADING_KLG';
  }).length;
  const totalEnRouteShipovka = uniqueWagons.filter((w) => computeStage(w) === 'EN_ROUTE_SHIPOVKA').length;
  const totalUnloadingKlg = uniqueWagons.filter((w) => computeStage(w) === 'UNLOADING_KLG').length;
  const onPlkNow = uniqueWagons.filter((w) => computeStage(w) === 'ON_PLK').length;
  const departed = uniqueWagons.filter((w) => computeStage(w) === 'DEPARTED').length;
  const repairOrDefect = uniqueWagons.filter((w) => computeStage(w) === 'REPAIR').length;

  const dwellList = uniqueWagons
    .filter((w) => w.arrivalDate)
    .map((w) => calcDwellDays(w))
    .filter((d) => d !== null);
  const avgDwell = dwellList.length > 0
    ? (dwellList.reduce((a, b) => a + b, 0) / dwellList.length).toFixed(1)
    : null;

  return {
    month,
    wagons: uniqueWagons,
    decades,
    totalPlan,
    totalArrived,
    totalPct: totalPlan > 0 ? Math.round((totalArrived / totalPlan) * 100) : 0,
    totalApproaching,
    totalEnRouteShipovka,
    totalUnloadingKlg,
    onPlkNow,
    departed,
    repairOrDefect,
    avgDwell,
  };
}

/**
 * Оценивает обновления известных вагонов и кандидатов на отправку / добавление из распарсенного Excel.
 */
function buildImportPlan(parsedRows, existingWagons, fileDateStr) {
  const existingByNum = new Map();
  // При совпадении номера в нескольких месяцах берём самую свежую запись
  for (const w of existingWagons) {
    const prev = existingByNum.get(w.num);
    if (!prev || w.reportMonth >= prev.reportMonth) {
      existingByNum.set(w.num, w);
    }
  }

  const parsedByNum = new Map(parsedRows.map((r) => [r.num, r]));
  const updates = [];
  const newRows = [];

  for (const row of parsedRows) {
    const existing = existingByNum.get(row.num);
    const computedArrival = row.category === 'ON_SHIPOVKA'
      ? computeArrivalFromColF(fileDateStr, row.daysAtStation)
      : null;

    if (existing) {
      const wasOnPlk = computeStage(existing) === 'ON_PLK' && !existing.departureDate;
      const leftShipovkaLoaded = wasOnPlk && row.category !== 'ON_SHIPOVKA' && row.loadedFlag === 'ГРУЖ';
      updates.push({
        wagonId: existing.id,
        num: row.num,
        row,
        computedArrival,
        willSetArrival: Boolean(computedArrival && !existing.arrivalDate),
        suggestDeparture: leftShipovkaLoaded,
      });
    } else {
      newRows.push({
        ...row,
        computedArrival,
        selected: false,
        assignedDecade: computedArrival
          ? dateToDecade(computedArrival)
          : (row.calcArrival ? dateToDecade(row.calcArrival) : dateToDecade(fileDateStr)),
      });
    }
  }

  // Вагоны, которые были ON_PLK, но вообще пропали из свежего Excel-файла — кандидаты на отправку
  const departureCandidates = [];
  for (const u of updates) {
    if (u.suggestDeparture) {
      departureCandidates.push({
        wagonId: u.wagonId,
        num: u.num,
        reason: `Ушёл в гружёном состоянии (${u.row.station} → ${u.row.destStation || '—'})`,
        checked: true,
      });
    }
  }
  for (const w of existingWagons) {
    if (computeStage(w) === 'ON_PLK' && !w.departureDate && !parsedByNum.has(w.num)) {
      departureCandidates.push({
        wagonId: w.id,
        num: w.num,
        reason: 'Исчез с Шиповки в новом файле рассылки',
        checked: false, // пользователь решает галочкой
      });
    }
  }

  return { updates, newRows, departureCandidates };
}

/**
 * Конвертирует старые данные (NZ_wagons + DL_events) в единый массив WagonRecord.
 */
function convertLegacyData({ nzWagons = [], nzPlans = null, nzMonth = '', dlEvents = [] }) {
  const byNum = new Map();

  // Сначала из DL_events вытащим последнее состояние и плановую декаду
  const dlMap = new Map();
  const sortedDl = [...dlEvents].sort((a, b) => new Date(a.dt || 0) - new Date(b.dt || 0));
  for (const ev of sortedDl) {
    if (!ev.wagon) continue;
    const cur = dlMap.get(ev.wagon) || { history: [] };
    cur.history.push({
      dt: String(ev.dt || '').slice(0, 10),
      type: ev.type || 'LEGACY',
      station: (ev.station || '').toUpperCase(),
      road: (ev.road || '').toUpperCase(),
      status: ev.fileStatusRaw || ev.fileStatus || ev.type || '',
      note: ev.note || '',
    });
    if (ev.operator || ev.owner) cur.operator = normalizeOperator(ev.operator || ev.owner);
    if (ev.planMonth) cur.planMonth = ev.planMonth;
    if (ev.planDecade) cur.planDecade = Number(ev.planDecade);
    if (ev.type === 'ОБНОВЛЕНИЕ_ДИСЛОКАЦИИ' || ev.station) {
      cur.dislo = {
        fileDate: String(ev.dt || '').slice(0, 10),
        station: (ev.station || '').toUpperCase(),
        road: (ev.road || '').toUpperCase(),
        destStation: (ev.destStation || '').toUpperCase(),
        destRoad: (ev.destRoad || '').toUpperCase(),
        fileStatus: ev.fileStatusRaw || ev.fileStatus || '',
        operation: '',
        daysAtStation: ev.daysAtStation != null ? Number(ev.daysAtStation) : null,
        distanceLeft: ev.distanceLeft != null ? Number(ev.distanceLeft) : null,
        loadedFlag: ev.state === 'Груженый' ? 'ГРУЖ' : 'ПОР',
        calcArrival: ev.calcArrival || null,
        updatedAt: ev.dt || '',
      };
    }
    dlMap.set(ev.wagon, cur);
  }

  for (const nw of nzWagons) {
    const num = String(nw.num || '').trim();
    if (!num) continue;
    const dlInfo = dlMap.get(num);
    const key = `${num}_${nw.reportMonth || nzMonth || todayISO().slice(0, 7)}`;
    byNum.set(key, {
      id: nw.id ? String(nw.id) : generateId(),
      num,
      operator: normalizeOperator(nw.operator || (dlInfo && dlInfo.operator) || ''),
      ownerRaw: nw.operator || '',
      reportMonth: nw.reportMonth || nzMonth || todayISO().slice(0, 7),
      decade: Number(nw.decade) || 1,
      arrivalDate: nw.arrivalDate || '',
      departureDate: nw.departureDate || '',
      arrivalSource: nw.arrivalDate ? 'manual' : '',
      departureSource: nw.departureDate ? 'manual' : '',
      defect: nw.cargoType === 'Брак',
      stageOverride: '',
      comment: nw.comment || '',
      dislo: dlInfo ? dlInfo.dislo : null,
      history: dlInfo ? dlInfo.history : [],
    });
  }

  // Добавляем вагоны, которые были только в DL
  const existingNums = new Set(Array.from(byNum.values()).map((w) => w.num));
  for (const [num, dlInfo] of dlMap.entries()) {
    if (existingNums.has(num)) continue;
    const mon = dlInfo.planMonth || nzMonth || todayISO().slice(0, 7);
    byNum.set(`${num}_${mon}`, {
      id: generateId(),
      num,
      operator: dlInfo.operator || '',
      ownerRaw: dlInfo.operator || '',
      reportMonth: mon,
      decade: dlInfo.planDecade || 1,
      arrivalDate: '',
      departureDate: '',
      arrivalSource: '',
      departureSource: '',
      defect: false,
      stageOverride: '',
      comment: '',
      dislo: dlInfo.dislo || null,
      history: dlInfo.history || [],
    });
  }

  const plansByMonth = {};
  if (nzPlans && nzMonth) {
    plansByMonth[nzMonth] = {
      d1: Number(nzPlans.d1) || 0,
      d2: Number(nzPlans.d2) || 0,
      d3: Number(nzPlans.d3) || 0,
    };
  }

  return {
    wagons: Array.from(byNum.values()),
    plansByMonth,
    currentMonth: nzMonth || '',
  };
}

/* ══════════════════════════════════════════════════════════════════
   ХРАНЕНИЕ И МИГРАЦИЯ
══════════════════════════════════════════════════════════════════ */
function loadState() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      STATE.wagons = Array.isArray(parsed.wagons) ? parsed.wagons : [];
      STATE.plansByMonth = parsed.plansByMonth && typeof parsed.plansByMonth === 'object' ? parsed.plansByMonth : {};
      STATE.currentMonth = parsed.currentMonth || todayISO().slice(0, 7);
      STATE.lastImportMeta = parsed.lastImportMeta || null;
    } else {
      STATE.currentMonth = todayISO().slice(0, 7);
    }
  } catch (e) {
    console.error('loadState error:', e);
    STATE.currentMonth = todayISO().slice(0, 7);
  }
}

function saveState() {
  if (!isBrowser) return;
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(STATE));
  } catch (e) {
    showToast('Не удалось сохранить данные в localStorage', 'warning');
  }
}

function checkLegacyBanner() {
  const banner = el('legacyMigrateBanner');
  if (!banner) return;
  try {
    if (localStorage.getItem(LEGACY_KEYS.DISMISSED) === '1') {
      banner.style.display = 'none';
      return;
    }
    const hasNZ = Boolean(localStorage.getItem(LEGACY_KEYS.NZ));
    const hasDL = Boolean(localStorage.getItem(LEGACY_KEYS.DL));
    banner.style.display = (hasNZ || hasDL) && STATE.wagons.length === 0 ? 'flex' : 'none';
  } catch (e) {
    banner.style.display = 'none';
  }
}

function migrateFromLegacyStorage() {
  try {
    const nzWagons = JSON.parse(localStorage.getItem(LEGACY_KEYS.NZ) || '[]');
    const nzPlans = JSON.parse(localStorage.getItem(LEGACY_KEYS.PLANS) || 'null');
    const nzMonth = localStorage.getItem(LEGACY_KEYS.MONTH) || '';
    const dl = JSON.parse(localStorage.getItem(LEGACY_KEYS.DL) || '{"events":[]}');

    const res = convertLegacyData({ nzWagons, nzPlans, nzMonth, dlEvents: dl.events || [] });
    STATE.wagons = res.wagons;
    Object.assign(STATE.plansByMonth, res.plansByMonth);
    if (res.currentMonth) STATE.currentMonth = res.currentMonth;
    saveState();
    localStorage.setItem(LEGACY_KEYS.DISMISSED, '1');
    el('reportMonth').value = STATE.currentMonth;
    checkLegacyBanner();
    renderAll();
    showToast(`Перенесено ${res.wagons.length} вагонов из старой версии`, 'success');
  } catch (e) {
    showToast('Ошибка миграции: ' + e.message, 'error');
  }
}

function dismissLegacyBanner() {
  try { localStorage.setItem(LEGACY_KEYS.DISMISSED, '1'); } catch (e) {}
  const b = el('legacyMigrateBanner');
  if (b) b.style.display = 'none';
}

/* ══════════════════════════════════════════════════════════════════
   НАВИГАЦИЯ И РЕНДЕР ДАШБОРДА
══════════════════════════════════════════════════════════════════ */
function switchTab(tab) {
  UI.activeTab = tab;
  document.querySelectorAll('.sub-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });
  document.querySelectorAll('.sub-panel').forEach((p) => {
    p.classList.toggle('active', p.id === 'tab-' + tab);
  });
  renderAll();
}

function changeMonth() {
  const m = el('reportMonth').value;
  if (!m) return;
  STATE.currentMonth = m;
  saveState();
  renderAll();
}

function updateDecadePlan(decade, value) {
  const m = STATE.currentMonth;
  if (!STATE.plansByMonth[m]) STATE.plansByMonth[m] = { d1: 0, d2: 0, d3: 0 };
  STATE.plansByMonth[m]['d' + decade] = Math.max(0, parseInt(value, 10) || 0);
  saveState();
  renderKPI();
  renderDecades();
  renderCharts();
}

function renderKPI() {
  const sum = computeMonthSummary(STATE, STATE.currentMonth);
  const frozenCnt = sum.wagons.filter(isFrozenWagon).length;

  const cards = [
    {
      lbl: 'В заказе / контуре',
      val: sum.wagons.length,
      color: 'var(--accent)',
      ico: '🚃',
      sub: `На ПЛК: ${sum.onPlkNow} · Отправлено: ${sum.departed}`,
    },
    {
      lbl: 'Прибыло (Факт плана)',
      val: sum.totalArrived,
      color: 'var(--green)',
      ico: '✅',
      badge: sum.totalPlan > 0 ? {
        text: `${sum.totalPct}%`,
        cls: sum.totalPct >= 100 ? 'up' : sum.totalPct >= 70 ? 'flat' : 'down',
      } : null,
      sub: `из ${sum.totalPlan} по плану месяца`,
    },
    {
      lbl: 'В пути на Шиповку',
      val: sum.totalEnRouteShipovka,
      color: 'var(--cyan)',
      ico: '🔀',
      sub: 'порожний ход с назн. Шиповка',
    },
    {
      lbl: 'Выгрузка / ход КЛГ',
      val: sum.totalUnloadingKlg,
      color: 'var(--accent2)',
      ico: '📦',
      sub: 'выгрузка до подсыла на Шиповку',
    },
    {
      lbl: 'Ср. простой на ПЛК',
      val: sum.avgDwell !== null ? `${sum.avgDwell} сут` : '—',
      color: 'var(--yellow)',
      ico: '⏱',
      sub: 'от прибытия до отправки / среза',
    },
    {
      lbl: 'Ремонт / Брак / >72ч',
      val: sum.repairOrDefect,
      color: sum.repairOrDefect > 0 || frozenCnt > 0 ? 'var(--red)' : 'var(--muted)',
      ico: '🔧',
      sub: `Застряли >72ч в пути: ${frozenCnt}`,
    },
  ];

  el('kpiRow').innerHTML = cards.map((c) => `
    <div class="kpi-card" style="--kpi-c:${c.color}">
      <div class="kpi-icon">${c.ico}</div>
      <div class="kpi-lbl">${c.lbl}</div>
      <div class="kpi-val" style="color:${c.color}">${c.val}</div>
      <div class="kpi-sub">
        ${c.badge ? `<span class="kpi-badge ${c.badge.cls}">${c.badge.text}</span>` : ''}
        <span>${c.sub}</span>
      </div>
    </div>`).join('');

  const frozen = sum.wagons.filter(isFrozenWagon);
  const fb = el('frozenBanner');
  if (frozen.length > 0) {
    fb.style.display = 'flex';
    fb.innerHTML = `<span>⚠ Внимание: ${frozen.length} вагон(ов) в пути/под выгрузкой стоят на станции более 72 ч: ${frozen.slice(0, 8).map((w) => `<strong class="mono">${escH(w.num)}</strong> (${escH(w.dislo.station)}, ${w.dislo.daysAtStation} сут.)`).join(', ')}${frozen.length > 8 ? '…' : ''}</span>`;
  } else {
    fb.style.display = 'none';
  }

  const metaEl = el('lastUploadMeta');
  if (metaEl && STATE.lastImportMeta) {
    metaEl.innerHTML = `Последний загруженный файл: <strong>${escH(STATE.lastImportMeta.fileName)}</strong> (срез на <strong>${fmtIso(STATE.lastImportMeta.fileDate)}</strong>, строк КР: ${STATE.lastImportMeta.totalRows}). Перетащите новый файл сюда для обновления.`;
  }
}

function renderDecades() {
  const sum = computeMonthSummary(STATE, STATE.currentMonth);
  const ranges = ['1–10 число', '11–20 число', '21–конец мес.'];

  el('decadeCards').innerHTML = sum.decades.map((d, idx) => {
    const fillCol = d.pct >= 100 ? 'var(--green)' : d.pct >= 70 ? 'var(--yellow)' : 'var(--red)';
    return `
      <div class="dec-card">
        <div class="dec-card-hdr">
          <div>
            <div class="dec-card-title">${d.decade}-я декада</div>
            <div style="font-size:10.5px;color:var(--muted);">${ranges[idx]}</div>
          </div>
          <div style="display:flex;align-items:center;gap:4px;">
            <span style="font-size:10px;color:var(--muted);">План:</span>
            <input type="number" min="0" class="dec-plan-inp" value="${d.plan}" onchange="updateDecadePlan(${d.decade}, this.value)">
          </div>
        </div>
        <div class="dec-nums">
          <div>
            <span class="dec-fact" style="color:${fillCol}">${d.arrived}</span>
            <span class="dec-meta">/ ${d.plan} (${d.pct}%)</span>
          </div>
          <span class="badge ${d.deficit === 0 && d.plan > 0 ? 'b-green' : d.uncovered === 0 && d.plan > 0 ? 'b-cyan' : 'b-orange'}">
            ${d.deficit === 0 && d.plan > 0 ? '✓ Закрыта' : `Дефицит: ${d.deficit}`}
          </span>
        </div>
        <div class="dev-bar"><div class="dev-fill" style="width:${Math.min(100, d.pct)}%;background:${fillCol}"></div></div>
        <div style="font-size:11px;color:var(--muted);display:flex;justify-content:space-between;">
          <span>В подходе: <strong style="color:var(--cyan)">${d.approaching}</strong></span>
          <span>Не покрыто: <strong style="color:${d.uncovered > 0 ? 'var(--red)' : 'var(--green)'}">${d.uncovered}</strong></span>
        </div>
      </div>`;
  }).join('');
}

function renderCharts() {
  if (typeof Plotly === 'undefined') return;
  const sum = computeMonthSummary(STATE, STATE.currentMonth);
  const baseLayout = {
    paper_bgcolor: 'transparent',
    plot_bgcolor: 'transparent',
    font: { family: 'Manrope, sans-serif', color: '#9ab0cd', size: 11 },
    margin: { t: 24, r: 10, b: 36, l: 28 },
  };
  const cfg = { displayModeBar: false, responsive: true };

  // 1. Bar chart: План vs Прибыло vs В подходе
  const xs = ['1-я декада', '2-я декада', '3-я декада'];
  const plans = sum.decades.map((d) => d.plan);
  const arrived = sum.decades.map((d) => d.arrived);
  const approaching = sum.decades.map((d) => d.approaching);
  const yMax = Math.max(...plans, ...arrived, ...approaching, 4);

  Plotly.react('chartDecades', [
    { x: xs, y: plans, type: 'bar', name: 'План', text: plans.map(String), textposition: 'outside', marker: { color: 'rgba(47,129,247,0.45)', line: { color: '#2f81f7', width: 1.5 } } },
    { x: xs, y: arrived, type: 'bar', name: 'Прибыло', text: arrived.map(String), textposition: 'outside', marker: { color: 'rgba(63,185,80,0.65)', line: { color: '#3fb950', width: 1.5 } } },
    { x: xs, y: approaching, type: 'bar', name: 'В подходе', text: approaching.map(String), textposition: 'outside', marker: { color: 'rgba(57,208,216,0.55)', line: { color: '#39d0d8', width: 1.5 } } },
  ], {
    ...baseLayout,
    barmode: 'group',
    height: 210,
    yaxis: { gridcolor: 'rgba(255,255,255,0.06)', range: [0, yMax + 2] },
    legend: { orientation: 'h', y: -0.2, font: { size: 10 } },
  }, cfg);

  // 2. Pie chart: Структура парка
  const counts = {};
  for (const w of sum.wagons) {
    const st = computeStage(w);
    counts[st] = (counts[st] || 0) + 1;
  }
  const stageColors = {
    ON_PLK: '#3fb950',
    EN_ROUTE_SHIPOVKA: '#39d0d8',
    UNLOADING_KLG: '#388bfd',
    PLANNED: '#bc8cff',
    DEPARTED: '#7d8fa3',
    REPAIR: '#f85149',
  };
  const keys = Object.keys(counts);
  if (keys.length === 0) {
    Plotly.react('chartStages', [{
      values: [1], labels: ['Нет вагонов'], type: 'pie', hole: 0.55,
      marker: { colors: ['#1f2a40'] }, textinfo: 'none',
    }], { ...baseLayout, height: 210, showlegend: false, margin: { t: 10, r: 10, b: 10, l: 10 } }, cfg);
  } else {
    Plotly.react('chartStages', [{
      values: keys.map((k) => counts[k]),
      labels: keys.map((k) => STAGE_META[k].label),
      type: 'pie',
      hole: 0.52,
      marker: { colors: keys.map((k) => stageColors[k]), line: { color: '#0b101b', width: 2 } },
      textinfo: 'value+percent',
      textfont: { size: 10, color: '#fff' },
    }], {
      ...baseLayout,
      height: 210,
      margin: { t: 10, r: 10, b: 30, l: 10 },
      legend: { orientation: 'h', y: -0.15, font: { size: 9.5 } },
    }, cfg);
  }
}

/* ══════════════════════════════════════════════════════════════════
   ФИЛЬТРЫ, СОРТИРОВКА И РЕНДЕР ТАБЛИЦЫ
══════════════════════════════════════════════════════════════════ */
const debouncedRenderTable = debounce(() => renderTable(), 140);

function setSort(col) {
  if (UI.sortBy === col) {
    UI.sortDir = UI.sortDir === 'asc' ? 'desc' : 'asc';
  } else {
    UI.sortBy = col;
    UI.sortDir = 'asc';
  }
  renderTable();
}

function resetFilters() {
  ['fltStage', 'fltDecade', 'fltOperator', 'fltRoad', 'fltAlert', 'fltSearch'].forEach((id) => {
    const e = el(id);
    if (e) e.value = '';
  });
  renderTable();
}

function refreshFilterOptions(wagons) {
  const fill = (id, vals, defaultLbl) => {
    const s = el(id);
    if (!s) return;
    const prev = s.value;
    s.innerHTML = `<option value="">${defaultLbl}</option>` +
      vals.map((v) => `<option value="${escH(v)}"${v === prev ? ' selected' : ''}>${escH(v)}</option>`).join('');
  };
  const ops = [...new Set(wagons.map((w) => w.operator).filter(Boolean))].sort();
  const roads = [...new Set(wagons.map((w) => w.dislo && w.dislo.road).filter(Boolean))].sort();
  fill('fltOperator', ops, 'Все операторы');
  fill('fltRoad', roads, 'Все дороги');

  const dl = el('operatorsDatalist');
  if (dl) {
    const allOps = [...new Set([...Object.values(OPERATOR_ALIASES), ...ops])].sort();
    dl.innerHTML = allOps.map((o) => `<option value="${escH(o)}">`).join('');
  }
}

function getFilteredWagons() {
  const sum = computeMonthSummary(STATE, STATE.currentMonth);
  let ws = sum.wagons;
  refreshFilterOptions(ws);

  const fStage = el('fltStage')?.value || '';
  const fDec = el('fltDecade')?.value || '';
  const fOp = el('fltOperator')?.value || '';
  const fRoad = el('fltRoad')?.value || '';
  const fAlert = el('fltAlert')?.value || '';
  const fSearch = (el('fltSearch')?.value || '').trim().toLowerCase();

  if (fStage) ws = ws.filter((w) => computeStage(w) === fStage);
  if (fDec) ws = ws.filter((w) => String(w.decade) === fDec);
  if (fOp) ws = ws.filter((w) => w.operator === fOp);
  if (fRoad) ws = ws.filter((w) => w.dislo && w.dislo.road === fRoad);
  if (fAlert === 'frozen') ws = ws.filter(isFrozenWagon);
  if (fAlert === 'no_arr') ws = ws.filter((w) => !w.arrivalDate);
  if (fAlert === 'on_plk_no_dep') ws = ws.filter((w) => computeStage(w) === 'ON_PLK' && !w.departureDate);
  if (fSearch) {
    ws = ws.filter((w) =>
      w.num.toLowerCase().includes(fSearch) ||
      (w.operator || '').toLowerCase().includes(fSearch) ||
      (w.comment || '').toLowerCase().includes(fSearch) ||
      (w.dislo && (
        (w.dislo.station || '').toLowerCase().includes(fSearch) ||
        (w.dislo.destStation || '').toLowerCase().includes(fSearch)
      ))
    );
  }

  const dir = UI.sortDir === 'asc' ? 1 : -1;
  ws.sort((a, b) => {
    const sa = computeStage(a);
    const sb = computeStage(b);
    switch (UI.sortBy) {
      case 'num': return a.num.localeCompare(b.num) * dir;
      case 'operator': return (a.operator || '').localeCompare(b.operator || '') * dir;
      case 'decade': return (a.decade - b.decade) * dir;
      case 'station': return ((a.dislo?.station || '')).localeCompare(b.dislo?.station || '') * dir;
      case 'calcArrival': return ((a.dislo?.calcArrival || '9999')).localeCompare(b.dislo?.calcArrival || '9999') * dir;
      case 'arrivalDate': return ((a.arrivalDate || '9999')).localeCompare(b.arrivalDate || '9999') * dir;
      case 'departureDate': return ((a.departureDate || '9999')).localeCompare(b.departureDate || '9999') * dir;
      case 'dwell': return ((calcDwellDays(a) ?? -1) - (calcDwellDays(b) ?? -1)) * dir;
      case 'stage':
      default:
        return ((STAGE_META[sa]?.order || 9) - (STAGE_META[sb]?.order || 9)) * dir || a.num.localeCompare(b.num);
    }
  });
  return ws;
}

function renderTable() {
  const ws = getFilteredWagons();
  el('tableCountBadge').textContent = `${ws.length} ваг.`;

  if (!ws.length) {
    el('wagonTbody').innerHTML = `<tr><td colspan="12"><div class="empty"><div class="empty-ico">🚃</div>Вагонов по текущим фильтрам нет. Загрузите Excel-файл или добавьте вагон вручную.</div></td></tr>`;
    return;
  }

  el('wagonTbody').innerHTML = ws.map((w) => {
    const st = computeStage(w);
    const sm = STAGE_META[st] || STAGE_META.PLANNED;
    const d = w.dislo;
    const dwell = calcDwellDays(w);
    const frozen = isFrozenWagon(w);
    const rowCls = w.defect || st === 'REPAIR' ? 'row-defect' : frozen ? 'row-warn' : '';

    const actualDec = w.arrivalDate && w.arrivalDate.slice(0, 7) === STATE.currentMonth
      ? dateToDecade(w.arrivalDate)
      : null;
    const shiftBadge = actualDec && actualDec !== Number(w.decade)
      ? `<br><span style="font-size:10px;color:var(--purple);">приб. в ${actualDec}-й</span>`
      : '';

    const disloHtml = d
      ? `<span class="badge b-muted" style="font-size:10px;">${escH(d.road || '—')}</span> <strong>${escH(d.station || '—')}</strong><br><span style="font-size:10.5px;color:var(--muted);">${escH(d.fileStatus || '—')}${d.daysAtStation != null ? ` · ${d.daysAtStation} сут` : ''}</span>`
      : '<span style="color:var(--muted);">Нет дислокации</span>';

    const destHtml = d
      ? `${d.operation ? `<span class="badge b-blue" style="font-size:9.5px;">${escH(d.operation)}</span> ` : ''}${d.destStation ? `${escH(d.destRoad || '')} · ${escH(d.destStation)}` : '—'}${d.distanceLeft != null && d.distanceLeft > 0 ? `<br><span style="font-size:10.5px;color:var(--cyan);">ост. ${d.distanceLeft} км (${d.loadedFlag || '—'})</span>` : ''}`
      : '—';

    const arrTitle = w.arrivalSource === 'auto_col_f' ? 'Рассчитано автоматически из столбца F' : 'Введено вручную';
    const arrHtml = w.arrivalDate
      ? `<span class="mono" title="${arrTitle}">${fmtIso(w.arrivalDate)}</span>${w.arrivalSource === 'auto_col_f' ? ' <span style="font-size:9.5px;color:var(--cyan);" title="Из столбца F">(F)</span>' : ''}`
      : '<span style="color:var(--muted);">—</span>';

    const dwellHtml = dwell !== null
      ? `<span class="mono" style="font-weight:700;color:${dwell > 7 ? 'var(--red)' : dwell > 4 ? 'var(--yellow)' : 'var(--green)'}">${dwell} сут.</span>`
      : '<span style="color:var(--muted);">—</span>';

    return `
      <tr class="${rowCls}">
        <td><span class="wag-link" data-id="${escH(w.id)}" onclick="openWagonModal(this.dataset.id)">${escH(w.num)}</span></td>
        <td style="max-width:155px;overflow:hidden;text-overflow:ellipsis;" title="${escH(w.operator)}">${escH(w.operator || '—')}</td>
        <td><span class="badge b-purple">${w.decade}-я</span>${shiftBadge}</td>
        <td>
          <span class="badge ${sm.badge}">${sm.label}</span>
          ${w.defect ? '<br><span class="badge b-red" style="margin-top:2px;font-size:9.5px;">⚠ Брак</span>' : ''}
          ${frozen ? '<br><span style="font-size:10px;color:var(--orange);">⏱ &gt;72ч</span>' : ''}
        </td>
        <td>${disloHtml}</td>
        <td style="font-size:11.5px;">${destHtml}</td>
        <td class="mono" style="font-size:11.5px;">${d && d.calcArrival ? fmtIso(d.calcArrival) : '—'}</td>
        <td>${arrHtml}</td>
        <td class="mono">${w.departureDate ? fmtIso(w.departureDate) : '<span style="color:var(--muted);">—</span>'}</td>
        <td>${dwellHtml}</td>
        <td style="max-width:140px;overflow:hidden;text-overflow:ellipsis;color:var(--muted);" title="${escH(w.comment)}">${escH(w.comment || '—')}</td>
        <td>
          <div style="display:flex;gap:4px;">
            <button class="btn btn-ghost btn-xs" data-id="${escH(w.id)}" onclick="openWagonModal(this.dataset.id)" title="Карточка / Редактировать">✎</button>
            <button class="btn btn-danger btn-xs" data-id="${escH(w.id)}" onclick="quickDeleteWagon(this.dataset.id)" title="Удалить">✕</button>
          </div>
        </td>
      </tr>`;
  }).join('');
}

/* ══════════════════════════════════════════════════════════════════
   ВКЛАДКА 2 И 3: ПОДХОД ПО КЛГ / ОПЕРАТОРЫ / РЕМОНТ
══════════════════════════════════════════════════════════════════ */
function renderApproachTab() {
  const sum = computeMonthSummary(STATE, STATE.currentMonth);
  const ws = sum.wagons;

  // Операторы
  const opMap = {};
  for (const w of ws) {
    const op = w.operator || 'Не указан';
    if (!opMap[op]) opMap[op] = { total: 0, arrived: 0, onPlk: 0, approach: 0, departed: 0, dwells: [] };
    const st = computeStage(w);
    opMap[op].total++;
    if (w.arrivalDate && !w.defect) opMap[op].arrived++;
    if (st === 'ON_PLK') opMap[op].onPlk++;
    if (st === 'EN_ROUTE_SHIPOVKA' || st === 'UNLOADING_KLG') opMap[op].approach++;
    if (st === 'DEPARTED') opMap[op].departed++;
    const dw = calcDwellDays(w);
    if (dw !== null) opMap[op].dwells.push(dw);
  }
  const opRows = Object.entries(opMap).sort((a, b) => b[1].total - a[1].total);
  el('operatorSummaryCount').textContent = `${opRows.length} операторов`;
  el('operatorSummaryTbody').innerHTML = opRows.length
    ? opRows.map(([op, d]) => {
        const avg = d.dwells.length ? (d.dwells.reduce((x, y) => x + y, 0) / d.dwells.length).toFixed(1) + ' сут.' : '—';
        return `<tr>
          <td><strong>${escH(op)}</strong></td>
          <td class="mono">${d.total}</td>
          <td class="mono" style="color:var(--green);font-weight:700;">${d.arrived}</td>
          <td class="mono" style="color:var(--yellow);">${d.onPlk}</td>
          <td class="mono" style="color:var(--cyan);">${d.approach}</td>
          <td class="mono" style="color:var(--muted);">${d.departed}</td>
          <td class="mono">${avg}</td>
        </tr>`;
      }).join('')
    : '<tr><td colspan="7"><div class="empty">Нет данных за месяц</div></td></tr>';

  // Матрица дорог и станций (активные без отправленных)
  const active = ws.filter((w) => computeStage(w) !== 'DEPARTED' && w.dislo);
  const rm = {};
  for (const w of active) {
    const rd = w.dislo.road || 'НЕИЗВЕСТНО';
    const stn = w.dislo.station || 'НЕИЗВЕСТНО';
    if (!rm[rd]) rm[rd] = { total: 0, stations: {}, stages: {} };
    rm[rd].total++;
    rm[rd].stations[stn] = (rm[rd].stations[stn] || 0) + 1;
    const st = computeStage(w);
    rm[rd].stages[st] = (rm[rd].stages[st] || 0) + 1;
  }
  // Дорога КЛГ всегда наверху
  const roadList = Object.entries(rm).sort((a, b) => {
    if (a[0] === TARGET_ROAD) return -1;
    if (b[0] === TARGET_ROAD) return 1;
    return b[1].total - a[1].total;
  });
  el('roadMatrixCount').textContent = `${roadList.length} дорог`;
  el('roadMatrixBody').innerHTML = roadList.length
    ? roadList.map(([road, data], idx) => {
        const chips = Object.entries(data.stages).map(([st, cnt]) =>
          `<span class="badge ${STAGE_META[st]?.badge || 'b-muted'}" style="font-size:10px;">${cnt} ${escH(STAGE_META[st]?.label || st)}</span>`
        ).join('');
        const stRows = Object.entries(data.stations).sort((a, b) => b[1] - a[1]).map(([stn, cnt]) =>
          `<div class="stn-row"><span>${escH(stn)}</span><span class="mono"><strong>${cnt}</strong> ваг.</span></div>`
        ).join('');
        return `
          <div>
            <div class="road-row" onclick="toggleRoadGroup(${idx})">
              <strong style="width:72px;color:${road === TARGET_ROAD ? 'var(--cyan)' : '#fff'}">🛤 ${escH(road)}</strong>
              <div style="display:flex;gap:4px;flex-wrap:wrap;flex:1;">${chips}</div>
              <span class="mono"><strong>${data.total}</strong> ▾</span>
            </div>
            <div class="road-stations" id="roadGrp_${idx}">${stRows}</div>
          </div>`;
      }).join('')
    : '<div class="empty">Нет активной дислокации</div>';
}

function toggleRoadGroup(idx) {
  const d = el('roadGrp_' + idx);
  if (d) d.style.display = d.style.display === 'block' ? 'none' : 'block';
}

function renderRepairTab() {
  const sum = computeMonthSummary(STATE, STATE.currentMonth);
  const bad = sum.wagons.filter((w) => computeStage(w) === 'REPAIR' || w.defect);
  const repairCnt = bad.filter((w) => !w.defect).length;
  const defectCnt = bad.filter((w) => w.defect).length;
  const over7 = bad.filter((w) => (w.dislo?.daysAtStation || 0) > 7).length;

  el('repairKpiRow').innerHTML = [
    { lbl: 'Всего в ремонте / браке', val: bad.length, color: 'var(--red)' },
    { lbl: 'В ремонте по КР', val: repairCnt, color: 'var(--orange)' },
    { lbl: 'Помечено как Брак', val: defectCnt, color: 'var(--purple)' },
    { lbl: 'Простой > 7 сут.', val: over7, color: 'var(--yellow)' },
  ].map((c) => `
    <div class="kpi-card" style="--kpi-c:${c.color}">
      <div class="kpi-lbl">${c.lbl}</div>
      <div class="kpi-val" style="color:${c.color}">${c.val}</div>
    </div>`).join('');

  el('repairCountBadge').textContent = `${bad.length} ваг.`;
  el('repairTbody').innerHTML = bad.length
    ? bad.map((w) => `
      <tr>
        <td><span class="wag-link" data-id="${escH(w.id)}" onclick="openWagonModal(this.dataset.id)">${escH(w.num)}</span></td>
        <td>${escH(w.operator || '—')}</td>
        <td><span class="badge b-purple">${w.decade}-я</span></td>
        <td>${w.defect ? '<span class="badge b-red">Брак</span>' : '<span class="badge b-orange">Ремонт</span>'}</td>
        <td>${w.dislo ? `${escH(w.dislo.road)} · ${escH(w.dislo.station)}` : '—'}</td>
        <td>${escH(w.dislo?.fileStatus || '—')}</td>
        <td class="mono">${w.dislo?.daysAtStation != null ? w.dislo.daysAtStation + ' сут.' : '—'}</td>
        <td style="color:var(--muted);">${escH(w.comment || '—')}</td>
        <td><button class="btn btn-ghost btn-xs" data-id="${escH(w.id)}" onclick="openWagonModal(this.dataset.id)">✎</button></td>
      </tr>`).join('')
    : '<tr><td colspan="9"><div class="empty"><div class="empty-ico">🔧</div>Вагонов в ремонте или браке нет</div></td></tr>';
}

function renderAll() {
  if (!isBrowser) return;
  setProgress(20);
  renderKPI();
  renderDecades();
  renderCharts();
  renderTable();
  if (UI.activeTab === 'approach') renderApproachTab();
  if (UI.activeTab === 'repair') renderRepairTab();
  setProgress(100);
  setTimeout(() => setProgress(0), 300);
}

/* ══════════════════════════════════════════════════════════════════
   ПАРСИНГ EXCEL И ПРЕДПРОСМОТР ИМПОРТА
══════════════════════════════════════════════════════════════════ */
function handleExcelFileSelect(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  event.target.value = '';
  processExcelFile(file);
}

function processExcelFile(file) {
  if (typeof XLSX === 'undefined') {
    showToast('Библиотека XLSX не загружена', 'error');
    return;
  }
  const reader = new FileReader();
  reader.onload = (e) => {
    try {
      const wb = XLSX.read(e.target.result, { type: 'array' });
      const sheetName = wb.SheetNames[0];
      const rawRows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { defval: '', raw: true });
      const parsedRows = parseExcelRows(rawRows);

      if (!parsedRows.length) {
        showToast('В файле не найдено ни одного вагона (ожидается колонка «Номер вагона» с 8-значным номером)', 'error');
        return;
      }

      // Определяем дату среза файла: из метаданных Excel или file.lastModified
      let defaultDate = todayISO();
      const modProp = wb.Props && (wb.Props.ModifiedDate || wb.Props.CreatedDate);
      if (modProp instanceof Date && !isNaN(modProp.getTime())) {
        defaultDate = `${modProp.getFullYear()}-${pad(modProp.getMonth() + 1)}-${pad(modProp.getDate())}`;
      } else if (file.lastModified) {
        const fd = new Date(file.lastModified);
        defaultDate = `${fd.getFullYear()}-${pad(fd.getMonth() + 1)}-${pad(fd.getDate())}`;
      }

      UI.importPreview = {
        fileName: file.name,
        fileDate: defaultDate,
        parsedRows,
        plan: null,
      };
      UI.importCategory = 'ALL';

      el('impFileName').textContent = file.name;
      el('impFileDate').value = defaultDate;
      el('impTargetMonth').value = STATE.currentMonth || defaultDate.slice(0, 7);
      el('impTargetDecade').value = String(dateToDecade(defaultDate));
      el('impSearch').value = '';

      recomputeImportPreview();
      openModal('importModal');
    } catch (err) {
      console.error('processExcelFile:', err);
      showToast('Ошибка разбора Excel: ' + err.message, 'error');
    }
  };
  reader.readAsArrayBuffer(file);
}

function recomputeImportPreview() {
  if (!UI.importPreview) return;
  const fileDate = el('impFileDate').value || UI.importPreview.fileDate;
  UI.importPreview.fileDate = fileDate;

  const plan = buildImportPlan(UI.importPreview.parsedRows, STATE.wagons, fileDate);
  // При дефолтной загрузке сразу отмечаем вагоны, которые уже стоят на Шиповке или идут порожними на Шиповку,
  // только если это не повторный выбор пользователя (при первом открытии plan === null)
  if (!UI.importPreview.plan) {
    plan.newRows.forEach((r) => {
      if (r.category === 'ON_SHIPOVKA' || r.category === 'EN_ROUTE_SHIPOVKA') {
        r.selected = true;
      }
    });
  } else {
    // Сохраняем выбор пользователя по номерам вагонов при смене даты среза
    const prevSel = new Map(UI.importPreview.plan.newRows.map((r) => [r.num, { selected: r.selected, assignedDecade: r.assignedDecade }]));
    plan.newRows.forEach((r) => {
      const p = prevSel.get(r.num);
      if (p) {
        r.selected = p.selected;
        r.assignedDecade = p.assignedDecade;
      }
    });
  }
  UI.importPreview.plan = plan;

  const total = UI.importPreview.parsedRows.length;
  const autoArr = plan.updates.filter((u) => u.willSetArrival).length;
  el('impFileStats').textContent = `Распознано вагонов КР: ${total} · Уже в отчёте: ${plan.updates.length} · Новых в файле: ${plan.newRows.length}`;

  el('impAutoSummary').innerHTML = `
    <div class="alert-banner alert-info" style="margin-bottom:0;">
      <span>🔄 Для <strong>${plan.updates.length}</strong> вагонов, уже состоящих в отчёте, обновится дислокация${autoArr > 0 ? `, а для <strong>${autoArr}</strong> из них автоматически заполнится дата прибытия на Шиповку (из столбца F)` : ''}.</span>
    </div>`;

  const depBox = el('impDeparturesBox');
  if (plan.departureCandidates.length > 0) {
    depBox.style.display = 'block';
    depBox.innerHTML = `
      <div style="background:rgba(240,136,62,0.08);border:1px solid rgba(240,136,62,0.3);border-radius:var(--r);padding:10px 14px;">
        <div style="font-size:11.5px;font-weight:700;color:#ffa657;margin-bottom:6px;">
          🚀 Обнаружены вагоны, покинувшие ст. Шиповка — проставить дату отправления (${fmtIso(fileDate)})?
        </div>
        <div style="display:flex;flex-direction:column;gap:4px;max-height:110px;overflow-y:auto;">
          ${plan.departureCandidates.map((c) => `
            <label style="display:flex;align-items:center;gap:8px;font-size:11.5px;cursor:pointer;">
              <input type="checkbox" ${c.checked ? 'checked' : ''} data-num="${escH(c.num)}" onchange="toggleDepartureCandidate(this.dataset.num, this.checked)">
              <strong class="mono">${escH(c.num)}</strong>
              <span style="color:var(--muted);">— ${escH(c.reason)}</span>
            </label>`).join('')}
        </div>
      </div>`;
  } else {
    depBox.style.display = 'none';
  }

  renderImportCategoryTabs();
  renderImportNewTable();
}

function toggleDepartureCandidate(num, checked) {
  const c = UI.importPreview?.plan?.departureCandidates.find((x) => x.num === num);
  if (c) c.checked = checked;
}

function renderImportCategoryTabs() {
  const rows = UI.importPreview?.plan?.newRows || [];
  const counts = { ALL: rows.length };
  for (const r of rows) counts[r.category] = (counts[r.category] || 0) + 1;

  const tabs = [
    { key: 'ALL', label: `Все новые (${counts.ALL || 0})` },
    { key: 'ON_SHIPOVKA', label: `На Шиповке (${counts.ON_SHIPOVKA || 0})` },
    { key: 'EN_ROUTE_SHIPOVKA', label: `Порожние → Шиповка (${counts.EN_ROUTE_SHIPOVKA || 0})` },
    { key: 'KLG_APPROACH', label: `Выгрузка / ход КЛГ (${counts.KLG_APPROACH || 0})` },
    { key: 'REPAIR', label: `Ремонт (${counts.REPAIR || 0})` },
    { key: 'OTHER', label: `Прочие (${counts.OTHER || 0})` },
  ];

  el('impCategoryTabs').innerHTML = tabs.map((t) => `
    <button class="cat-pill ${UI.importCategory === t.key ? 'active' : ''}" onclick="setImportCategory('${t.key}')">${t.label}</button>
  `).join('');
}

function setImportCategory(cat) {
  UI.importCategory = cat;
  renderImportCategoryTabs();
  renderImportNewTable();
}

function getVisibleImportNewRows() {
  const rows = UI.importPreview?.plan?.newRows || [];
  const q = (el('impSearch')?.value || '').trim().toLowerCase();
  return rows.filter((r) => {
    if (UI.importCategory !== 'ALL' && r.category !== UI.importCategory) return false;
    if (q) {
      return r.num.toLowerCase().includes(q) ||
        (r.station || '').toLowerCase().includes(q) ||
        (r.operator || '').toLowerCase().includes(q) ||
        (r.destStation || '').toLowerCase().includes(q);
    }
    return true;
  });
}

function renderImportNewTable() {
  const allNew = UI.importPreview?.plan?.newRows || [];
  el('impSelectedCount').textContent = allNew.filter((r) => r.selected).length;

  const vis = getVisibleImportNewRows();
  const checkAll = el('impCheckAllVisible');
  if (checkAll) {
    checkAll.checked = vis.length > 0 && vis.every((r) => r.selected);
  }

  if (!vis.length) {
    el('impNewTbody').innerHTML = `<tr><td colspan="10"><div class="empty">Нет новых вагонов в этой категории</div></td></tr>`;
    return;
  }

  el('impNewTbody').innerHTML = vis.map((r) => {
    const cm = IMPORT_CAT_META[r.category] || IMPORT_CAT_META.OTHER;
    const arrPreview = r.computedArrival
      ? `<span style="color:var(--green);font-weight:700;">Приб: ${fmtIso(r.computedArrival)}</span>`
      : r.calcArrival
        ? `<span style="color:var(--cyan);">Прогноз: ${fmtIso(r.calcArrival)}</span>`
        : '—';
    return `
      <tr>
        <td><input type="checkbox" ${r.selected ? 'checked' : ''} data-num="${escH(r.num)}" onchange="setImportRowSelected(this.dataset.num, this.checked)"></td>
        <td class="mono"><strong>${escH(r.num)}</strong></td>
        <td><span class="badge ${cm.badge}">${cm.label}</span></td>
        <td style="max-width:150px;overflow:hidden;text-overflow:ellipsis;" title="${escH(r.ownerRaw)}">${escH(r.operator || '—')}</td>
        <td>${escH(r.fileStatus || '—')}</td>
        <td><span class="badge b-muted">${escH(r.road || '—')}</span> ${escH(r.station || '—')}</td>
        <td style="font-size:11px;">${escH(r.destStation || '—')}${r.distanceLeft ? ` (${r.distanceLeft} км)` : ''}</td>
        <td class="mono">${r.daysAtStation != null ? r.daysAtStation : '—'}</td>
        <td class="mono" style="font-size:11px;">${arrPreview}</td>
        <td>
          <select class="ctrl ctrl-sm" style="width:76px;height:26px;" data-num="${escH(r.num)}" onchange="setImportRowDecade(this.dataset.num, this.value)">
            <option value="1"${r.assignedDecade === 1 ? ' selected' : ''}>1-я</option>
            <option value="2"${r.assignedDecade === 2 ? ' selected' : ''}>2-я</option>
            <option value="3"${r.assignedDecade === 3 ? ' selected' : ''}>3-я</option>
          </select>
        </td>
      </tr>`;
  }).join('');
}

function setImportRowSelected(num, checked) {
  const row = UI.importPreview?.plan?.newRows.find((r) => r.num === num);
  if (row) row.selected = checked;
  el('impSelectedCount').textContent = (UI.importPreview?.plan?.newRows || []).filter((r) => r.selected).length;
}

function setImportRowDecade(num, dec) {
  const row = UI.importPreview?.plan?.newRows.find((r) => r.num === num);
  if (row) row.assignedDecade = Number(dec) || 1;
}

function toggleVisibleImportCheckboxes(checked) {
  const vis = getVisibleImportNewRows();
  vis.forEach((r) => { r.selected = checked; });
  renderImportNewTable();
}

function toggleAllImportCategory(checked) {
  const defDec = Number(el('impTargetDecade')?.value) || 1;
  getVisibleImportNewRows().forEach((r) => {
    r.selected = checked;
    if (checked && !r.computedArrival && !r.calcArrival) r.assignedDecade = defDec;
  });
  renderImportNewTable();
}

function applyExcelImport() {
  if (!UI.importPreview || !UI.importPreview.plan) return;
  const { fileName, fileDate, parsedRows, plan } = UI.importPreview;
  const targetMonth = el('impTargetMonth').value || STATE.currentMonth;
  const nowStr = new Date().toISOString().slice(0, 16);

  // 1. Обновляем уже существующие вагоны
  let updatedCount = 0;
  let autoArrivals = 0;
  for (const u of plan.updates) {
    const w = STATE.wagons.find((x) => x.id === u.wagonId);
    if (!w) continue;
    const r = u.row;
    w.dislo = {
      fileDate,
      station: r.station,
      road: r.road,
      destStation: r.destStation,
      destRoad: r.destRoad,
      fileStatus: r.fileStatus,
      operation: r.operation,
      daysAtStation: r.daysAtStation,
      distanceLeft: r.distanceLeft,
      loadedFlag: r.loadedFlag,
      calcArrival: r.calcArrival,
      updatedAt: nowStr,
    };
    if (!w.operator && r.operator) w.operator = r.operator;
    if (u.willSetArrival && u.computedArrival) {
      w.arrivalDate = u.computedArrival;
      w.arrivalSource = 'auto_col_f';
      autoArrivals++;
    }
    w.history = w.history || [];
    w.history.push({
      dt: fileDate,
      type: 'EXCEL',
      station: r.station,
      road: r.road,
      status: r.fileStatus,
      note: `Файл ${fileName} (ст.F: ${r.daysAtStation ?? '—'} сут.)`,
    });
    updatedCount++;
  }

  // 2. Проставляем дату отправления по отмеченным кандидатам
  let depCount = 0;
  for (const c of plan.departureCandidates) {
    if (!c.checked) continue;
    const w = STATE.wagons.find((x) => x.id === c.wagonId);
    if (w && !w.departureDate) {
      w.departureDate = fileDate;
      w.departureSource = 'auto_dislo';
      w.history = w.history || [];
      w.history.push({
        dt: fileDate,
        type: 'DEPARTURE',
        station: TARGET_STATION,
        road: TARGET_ROAD,
        status: 'Отправлен с ПЛК',
        note: c.reason,
      });
      depCount++;
    }
  }

  // 3. Добавляем отмеченные новые вагоны
  let addedCount = 0;
  for (const r of plan.newRows) {
    if (!r.selected) continue;
    const arrDate = r.computedArrival || '';
    STATE.wagons.push({
      id: generateId(),
      num: r.num,
      operator: r.operator || r.ownerRaw || 'Не указан',
      ownerRaw: r.ownerRaw || '',
      reportMonth: arrDate ? arrDate.slice(0, 7) : targetMonth,
      decade: Number(r.assignedDecade) || 1,
      arrivalDate: arrDate,
      departureDate: '',
      arrivalSource: arrDate ? 'auto_col_f' : '',
      departureSource: '',
      defect: false,
      stageOverride: '',
      comment: '',
      dislo: {
        fileDate,
        station: r.station,
        road: r.road,
        destStation: r.destStation,
        destRoad: r.destRoad,
        fileStatus: r.fileStatus,
        operation: r.operation,
        daysAtStation: r.daysAtStation,
        distanceLeft: r.distanceLeft,
        loadedFlag: r.loadedFlag,
        calcArrival: r.calcArrival,
        updatedAt: nowStr,
      },
      history: [{
        dt: fileDate,
        type: 'EXCEL',
        station: r.station,
        road: r.road,
        status: r.fileStatus,
        note: `Добавлен из ${fileName}`,
      }],
    });
    addedCount++;
  }

  STATE.lastImportMeta = { fileName, fileDate, importedAt: nowStr, totalRows: parsedRows.length };
  saveState();
  closeModal('importModal');
  UI.importPreview = null;
  renderAll();

  showToast(
    `Импорт завершён: обновлено ${updatedCount}, добавлено ${addedCount}, прибыло(F) ${autoArrivals}, отпр. ${depCount}`,
    'success',
    5000
  );
}

/* ══════════════════════════════════════════════════════════════════
   МОДАЛКА ВАГОНА (ДОБАВЛЕНИЕ / КАРТОЧКА / РЕДАКТИРОВАНИЕ)
══════════════════════════════════════════════════════════════════ */
function openAddWagonModal() {
  el('wmTitle').textContent = '＋ Заказать / добавить вагон';
  el('wmId').value = '';
  el('wmNum').value = '';
  el('wmNum').readOnly = false;
  el('wmOperator').value = '';
  el('wmMonth').value = STATE.currentMonth;
  el('wmDecade').value = String(dateToDecade(todayISO()));
  el('wmArrival').value = '';
  el('wmDeparture').value = '';
  el('wmStageOverride').value = '';
  el('wmDefect').checked = false;
  el('wmComment').value = '';
  el('wmDisloSnapshot').innerHTML = '';
  el('wmHistoryList').innerHTML = '';
  el('wmDeleteBtn').style.display = 'none';
  openModal('wagonModal');
}

function openWagonModal(id) {
  const w = STATE.wagons.find((x) => x.id === id);
  if (!w) return;
  el('wmTitle').textContent = `🚃 Карточка вагона ${w.num}`;
  el('wmId').value = w.id;
  el('wmNum').value = w.num;
  el('wmNum').readOnly = false;
  el('wmOperator').value = w.operator || '';
  el('wmMonth').value = w.reportMonth || STATE.currentMonth;
  el('wmDecade').value = String(w.decade || 1);
  el('wmArrival').value = w.arrivalDate || '';
  el('wmDeparture').value = w.departureDate || '';
  el('wmStageOverride').value = w.stageOverride || '';
  el('wmDefect').checked = Boolean(w.defect);
  el('wmComment').value = w.comment || '';
  el('wmDeleteBtn').style.display = 'inline-flex';

  if (w.dislo) {
    const d = w.dislo;
    el('wmDisloSnapshot').innerHTML = `
      <div style="background:rgba(255,255,255,0.03);border:1px solid var(--border);border-radius:var(--r);padding:10px 12px;font-size:11.5px;">
        <div style="font-weight:700;color:var(--cyan);margin-bottom:4px;">📡 Последняя дислокация (срез от ${fmtIso(d.fileDate)})</div>
        <div>Станция: <strong>${escH(d.road || '—')} · ${escH(d.station || '—')}</strong> · Состояние: <strong>${escH(d.fileStatus || '—')}</strong> · Операция: <span class="mono">${escH(d.operation || '—')}</span></div>
        <div>Назнач.: <strong>${escH(d.destRoad || '—')} · ${escH(d.destStation || '—')}</strong> · Ост: <strong>${d.distanceLeft ?? '—'} км</strong> · На ст.: <strong>${d.daysAtStation ?? '—'} сут.</strong> · Расч. приб.: <strong>${fmtIso(d.calcArrival)}</strong></div>
      </div>`;
  } else {
    el('wmDisloSnapshot').innerHTML = '';
  }

  const hist = [...(w.history || [])].reverse();
  el('wmHistoryList').innerHTML = hist.length
    ? `<div style="font-size:10.5px;font-weight:700;color:var(--muted);text-transform:uppercase;margin-bottom:6px;">История обновлений (${hist.length})</div>
       <div style="max-height:130px;overflow-y:auto;display:flex;flex-direction:column;gap:4px;">
         ${hist.map((h) => `<div style="font-size:11px;padding:4px 8px;background:rgba(255,255,255,0.02);border-radius:6px;border:1px solid rgba(255,255,255,0.05);">
           <span class="mono" style="color:var(--muted);">${fmtIso(h.dt)}</span> · <strong>${escH(h.station || '—')}</strong> (${escH(h.status || h.type)}) ${h.note ? `— <span style="color:var(--muted)">${escH(h.note)}</span>` : ''}
         </div>`).join('')}
       </div>`
    : '';

  openModal('wagonModal');
}

function saveWagonModal() {
  const id = el('wmId').value;
  const num = el('wmNum').value.replace(/\s+/g, '');
  const operator = normalizeOperator(el('wmOperator').value);
  const reportMonth = el('wmMonth').value;
  const decade = Number(el('wmDecade').value) || 1;
  const arrivalDate = el('wmArrival').value;
  const departureDate = el('wmDeparture').value;
  const stageOverride = el('wmStageOverride').value;
  const defect = el('wmDefect').checked;
  const comment = el('wmComment').value.trim();

  if (!/^\d{8}$/.test(num)) {
    showToast('Номер вагона должен состоять из 8 цифр', 'error');
    return;
  }
  if (!operator || !reportMonth) {
    showToast('Заполните оператора и месяц заказа', 'error');
    return;
  }
  if (arrivalDate && departureDate && departureDate < arrivalDate) {
    showToast('Дата отправления не может быть раньше даты прибытия', 'error');
    return;
  }

  if (id) {
    const w = STATE.wagons.find((x) => x.id === id);
    if (!w) return;
    if (w.arrivalDate !== arrivalDate) w.arrivalSource = arrivalDate ? 'manual' : '';
    if (w.departureDate !== departureDate) w.departureSource = departureDate ? 'manual' : '';
    w.num = num;
    w.operator = operator;
    w.reportMonth = reportMonth;
    w.decade = decade;
    w.arrivalDate = arrivalDate;
    w.departureDate = departureDate;
    w.stageOverride = stageOverride;
    w.defect = defect;
    w.comment = comment;
    w.history = w.history || [];
    w.history.push({ dt: todayISO(), type: 'EDIT', station: w.dislo?.station || '', road: w.dislo?.road || '', status: STAGE_META[computeStage(w)].label, note: 'Правка диспетчера' });
    showToast(`Вагон ${num} обновлён`, 'success');
  } else {
    STATE.wagons.push({
      id: generateId(),
      num,
      operator,
      ownerRaw: operator,
      reportMonth,
      decade,
      arrivalDate,
      departureDate,
      arrivalSource: arrivalDate ? 'manual' : '',
      departureSource: departureDate ? 'manual' : '',
      defect,
      stageOverride,
      comment,
      dislo: null,
      history: [{ dt: todayISO(), type: 'ORDER', station: '', road: '', status: 'Заказан под декаду', note: `${decade}-я дек. ${reportMonth}` }],
    });
    showToast(`Вагон ${num} добавлен в ${decade}-ю декаду`, 'success');
  }

  saveState();
  closeModal('wagonModal');
  renderAll();
}

function deleteWagonFromModal() {
  const id = el('wmId').value;
  if (!id) return;
  if (!confirm('Удалить этот вагон из отчёта?')) return;
  STATE.wagons = STATE.wagons.filter((x) => x.id !== id);
  saveState();
  closeModal('wagonModal');
  renderAll();
  showToast('Вагон удалён', 'info');
}

function quickDeleteWagon(id) {
  const w = STATE.wagons.find((x) => x.id === id);
  if (!w || !confirm(`Удалить вагон ${w.num}?`)) return;
  STATE.wagons = STATE.wagons.filter((x) => x.id !== id);
  saveState();
  renderAll();
  showToast(`Вагон ${w.num} удалён`, 'info');
}

/* ══════════════════════════════════════════════════════════════════
   ОТЧЁТЫ (СУТОЧНЫЙ, МЕСЯЧНЫЙ) И ЭКСПОРТ (XLSX, PDF, JSON)
══════════════════════════════════════════════════════════════════ */
function switchDailyView(view) {
  el('dailyVisualBody').style.display = view === 'visual' ? 'block' : 'none';
  el('dailyTextBody').style.display = view === 'text' ? 'block' : 'none';
  el('btnDailyVisual').classList.toggle('active', view === 'visual');
  el('btnDailyText').classList.toggle('active', view === 'text');
}

function copyDailyText() {
  const ta = el('dailyReportText');
  if (!ta) return;
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(ta.value).then(() => showToast('Текст скопирован', 'success'));
  } else {
    ta.select();
    document.execCommand('copy');
    showToast('Текст скопирован', 'success');
  }
}

function openDailyReport() {
  const sum = computeMonthSummary(STATE, STATE.currentMonth);
  const nowStr = new Date().toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const frozen = sum.wagons.filter(isFrozenWagon);
  const onPlkList = sum.wagons.filter((w) => computeStage(w) === 'ON_PLK');

  const lines = [
    `${APP_TITLE} (ст. Шиповка) | ${nowStr}`,
    `Период: ${sum.month}`,
    '─'.repeat(34),
    '📊 ПЛАН / ПРИБЫТИЕ ПО ДЕКАДАМ:',
    ...sum.decades.map((d) => `  ${d.decade}-я дек.: план ${d.plan} → прибыло ${d.arrived} (${d.pct}%) · в подходе ${d.approaching} · дефицит ${d.deficit}`),
    '─'.repeat(34),
    '🚃 ТЕКУЩАЯ ДИСЛОКАЦИЯ:',
    `  На ПЛК (ст. Шиповка): ${sum.onPlkNow} | Отправлено: ${sum.departed}`,
    `  В пути на Шиповку (пор.): ${sum.totalEnRouteShipovka} | Под выгрузкой (КЛГ): ${sum.totalUnloadingKlg}`,
    sum.repairOrDefect > 0 ? `  ⚠ Ремонт / Брак: ${sum.repairOrDefect}` : '',
    frozen.length > 0 ? `  ⏱ Застряли >72ч: ${frozen.map((w) => `${w.num} (${w.dislo.station})`).join(', ')}` : '',
  ].filter(Boolean);

  el('dailyReportText').value = lines.join('\n');

  el('dailyVisualBody').innerHTML = `
    <div class="rep-hdr">
      <div>
        <div style="font-size:11px;font-weight:700;color:var(--cyan);text-transform:uppercase;">Оперативная суточная сводка</div>
        <div style="font-size:19px;font-weight:800;color:#fff;margin-top:3px;">${APP_TITLE} · ст. Шиповка</div>
        <div style="font-size:11.5px;color:var(--muted);margin-top:4px;">Месяц: <strong>${escH(sum.month)}</strong> · Сформировано: ${nowStr}</div>
      </div>
      <div style="text-align:right;">
        <div style="font-family:var(--mono);font-size:26px;font-weight:800;color:var(--green);">${sum.totalPct}%</div>
        <div style="font-size:11px;color:var(--muted);">Прибыло ${sum.totalArrived} из ${sum.totalPlan}</div>
      </div>
    </div>
    <div class="g3 mb">
      ${sum.decades.map((d) => `
        <div class="dec-card">
          <div style="font-weight:700;color:#fff;">${d.decade}-я декада</div>
          <div style="font-family:var(--mono);font-size:20px;font-weight:800;color:${d.pct >= 100 ? 'var(--green)' : 'var(--yellow)'}">${d.arrived} <span style="font-size:12px;color:var(--muted);font-weight:500">/ ${d.plan} (${d.pct}%)</span></div>
          <div style="font-size:11px;color:var(--muted);">В подходе: ${d.approaching} · Дефицит: ${d.deficit}</div>
        </div>`).join('')}
    </div>
    <div class="g2">
      <div class="dec-card">
        <div style="font-weight:700;color:var(--green);margin-bottom:4px;">🏭 Сейчас на ст. Шиповка (${onPlkList.length})</div>
        <div style="font-size:11.5px;color:var(--muted);line-height:1.7;">
          ${onPlkList.length ? onPlkList.map((w) => `<span class="badge b-green mono" style="margin:2px;">${escH(w.num)}</span>`).join('') : 'На станции вагонов нет'}
        </div>
      </div>
      <div class="dec-card">
        <div style="font-weight:700;color:var(--orange);margin-bottom:4px;">⏱ Простой в пути &gt;72 ч (${frozen.length})</div>
        <div style="font-size:11.5px;color:var(--muted);line-height:1.7;">
          ${frozen.length ? frozen.map((w) => `<div class="mono">${escH(w.num)} — ${escH(w.dislo.station)} (${w.dislo.daysAtStation} сут.)</div>`).join('') : 'Задержек более 72 часов нет'}
        </div>
      </div>
    </div>`;

  switchDailyView('visual');
  openModal('dailyReportModal');
}

function openMonthReport() {
  const sum = computeMonthSummary(STATE, STATE.currentMonth);
  const nowStr = new Date().toLocaleString('ru-RU');
  const rowsHtml = sum.wagons.map((w) => {
    const st = computeStage(w);
    const sm = STAGE_META[st] || STAGE_META.PLANNED;
    const dw = calcDwellDays(w);
    return `<tr>
      <td class="mono"><strong>${escH(w.num)}</strong></td>
      <td>${escH(w.operator || '—')}</td>
      <td>${w.decade}-я</td>
      <td><span class="badge ${sm.badge}">${sm.label}</span></td>
      <td>${w.dislo ? `${escH(w.dislo.road)} · ${escH(w.dislo.station)}` : '—'}</td>
      <td class="mono">${fmtIso(w.arrivalDate)}</td>
      <td class="mono">${fmtIso(w.departureDate)}</td>
      <td class="mono">${dw !== null ? dw + ' сут.' : '—'}</td>
    </tr>`;
  }).join('');

  el('monthReportBody').innerHTML = `
    <div class="rep-hdr">
      <div>
        <div style="font-size:11px;font-weight:700;color:var(--cyan);text-transform:uppercase;">Месячный сводный отчёт</div>
        <div style="font-size:20px;font-weight:800;color:#fff;">${APP_TITLE} — Контроль КР</div>
        <div style="font-size:11.5px;color:var(--muted);margin-top:4px;">Период: <strong>${escH(sum.month)}</strong> · Сформирован: ${nowStr}</div>
      </div>
      <div style="text-align:right;">
        <div style="font-family:var(--mono);font-size:28px;font-weight:800;color:var(--green);">${sum.totalPct}%</div>
        <div style="font-size:11.5px;color:var(--muted);">Прибыло ${sum.totalArrived} из ${sum.totalPlan} · Ср. простой: ${sum.avgDwell ?? '—'} сут.</div>
      </div>
    </div>
    <div class="g3 mb">
      ${sum.decades.map((d) => `
        <div class="dec-card">
          <div style="font-weight:700;">${d.decade}-я декада</div>
          <div class="mono" style="font-size:20px;font-weight:800;">${d.arrived} / ${d.plan} (${d.pct}%)</div>
          <div style="font-size:11px;color:var(--muted);">В подходе: ${d.approaching} · Дефицит: ${d.deficit}</div>
        </div>`).join('')}
    </div>
    <div class="tbl-wrap" style="max-height:380px;">
      <table>
        <thead><tr>
          <th>№ Вагона</th><th>Оператор</th><th>Декада</th><th>Этап</th>
          <th>Текущая дислокация</th><th>Прибытие</th><th>Отправление</th><th>На ПЛК</th>
        </tr></thead>
        <tbody>${rowsHtml || '<tr><td colspan="8"><div class="empty">Нет данных</div></td></tr>'}</tbody>
      </table>
    </div>`;

  openModal('monthReportModal');
}

function exportXLSX() {
  if (typeof XLSX === 'undefined') {
    showToast('Библиотека XLSX не загружена', 'error');
    return;
  }
  const sum = computeMonthSummary(STATE, STATE.currentMonth);
  const summaryRows = [
    [`${APP_TITLE} — Контроль дислокации КР (ст. Шиповка)`],
    ['Период:', sum.month],
    ['Сформирован:', new Date().toLocaleString('ru-RU')],
    [],
    ['Декада', 'План', 'Прибыло (факт)', '% вып.', 'В подходе (КЛГ/путь)', 'Дефицит'],
    ...sum.decades.map((d) => [`${d.decade}-я декада`, d.plan, d.arrived, `${d.pct}%`, d.approaching, d.deficit]),
    ['ИТОГО', sum.totalPlan, sum.totalArrived, `${sum.totalPct}%`, sum.totalApproaching, Math.max(0, sum.totalPlan - sum.totalArrived)],
  ];

  const hdr = ['№ Вагона', 'Оператор', 'Декада заказа', 'Этап', 'Брак', 'Дорога дисл.', 'Станция дисл.', 'Состояние КР', 'Назначение', 'Км до', 'Расч. приб.', 'Дата прибытия', 'Дата отправления', 'На ПЛК, сут.', 'Комментарий'];
  const wagonRows = sum.wagons.map((w) => {
    const st = computeStage(w);
    const d = w.dislo || {};
    const dw = calcDwellDays(w);
    return [
      w.num,
      w.operator || '',
      w.decade,
      STAGE_META[st]?.label || st,
      w.defect ? 'Да' : '',
      d.road || '',
      d.station || '',
      d.fileStatus || '',
      d.destStation || '',
      d.distanceLeft ?? '',
      d.calcArrival || '',
      w.arrivalDate || '',
      w.departureDate || '',
      dw !== null ? dw : '',
      w.comment || '',
    ];
  });

  const wb = XLSX.utils.book_new();
  const ws1 = XLSX.utils.aoa_to_sheet(summaryRows);
  const ws2 = XLSX.utils.aoa_to_sheet([hdr, ...wagonRows]);
  ws1['!cols'] = [{ wch: 18 }, { wch: 10 }, { wch: 16 }, { wch: 10 }, { wch: 22 }, { wch: 12 }];
  ws2['!cols'] = [12, 24, 14, 20, 8, 12, 26, 18, 26, 10, 14, 14, 16, 12, 28].map((wch) => ({ wch }));
  XLSX.utils.book_append_sheet(wb, ws1, 'Сводка');
  XLSX.utils.book_append_sheet(wb, ws2, 'Реестр КР');
  XLSX.writeFile(wb, `PLK_Svetly_${sum.month}_${todayISO()}.xlsx`);
  showToast('Excel-отчёт сохранён', 'success');
}

function exportPDF() {
  if (typeof window.jspdf === 'undefined' && typeof jspdf === 'undefined') {
    showToast('jsPDF не загружен (используйте Печать браузера Ctrl+P)', 'warning');
    return;
  }
  const { jsPDF } = window.jspdf || jspdf;
  const sum = computeMonthSummary(STATE, STATE.currentMonth);
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  doc.setFontSize(14);
  doc.text(`PLK Svetly (Shipovka) — ${sum.month}`, 14, 14);
  doc.setFontSize(9);
  doc.text(`Plan: ${sum.totalPlan} | Arrived: ${sum.totalArrived} (${sum.totalPct}%) | In approach: ${sum.totalApproaching}`, 14, 21);

  doc.autoTable({
    startY: 26,
    head: [['Wagon', 'Operator', 'Dec', 'Stage', 'Station', 'Arrival', 'Departure', 'Days']],
    body: sum.wagons.map((w) => [
      w.num,
      w.operator || '',
      String(w.decade),
      STAGE_META[computeStage(w)]?.label || '',
      w.dislo?.station || '',
      w.arrivalDate || '',
      w.departureDate || '',
      calcDwellDays(w) ?? '',
    ]),
    styles: { fontSize: 8 },
  });
  doc.save(`PLK_Svetly_${sum.month}.pdf`);
  showToast('PDF сохранён', 'success');
}

function exportBackupJSON() {
  downloadText(
    JSON.stringify({ version: 'svetly_v1', ...STATE }, null, 2),
    `PLK_Svetly_backup_${todayISO()}.json`,
    'application/json'
  );
  showToast('Резервная копия JSON сохранена', 'success');
}

function handleBackupImport(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  event.target.value = '';
  const r = new FileReader();
  r.onload = (ev) => {
    try {
      const data = JSON.parse(ev.target.result);
      if (data.version === 'svetly_v1' && Array.isArray(data.wagons)) {
        if (!confirm(`Импортировать ${data.wagons.length} вагонов из бэкапа ПЛК «Светлый»? Текущие данные будут заменены.`)) return;
        STATE.wagons = data.wagons;
        STATE.plansByMonth = data.plansByMonth || {};
        STATE.currentMonth = data.currentMonth || STATE.currentMonth;
        STATE.lastImportMeta = data.lastImportMeta || null;
      } else if (Array.isArray(data.wagons)) {
        // Старый бэкап PLK_NZ_backup_*.json
        if (!confirm(`Обнаружен старый бэкап НЗ (${data.wagons.length} ваг.). Конвертировать в ПЛК «Светлый»?`)) return;
        const conv = convertLegacyData({
          nzWagons: data.wagons,
          nzPlans: data.plans || null,
          nzMonth: data.currentMonth || STATE.currentMonth,
          dlEvents: [],
        });
        STATE.wagons = conv.wagons;
        Object.assign(STATE.plansByMonth, conv.plansByMonth);
        if (conv.currentMonth) STATE.currentMonth = conv.currentMonth;
      } else if (Array.isArray(data.events)) {
        // Старый бэкап PLK_DL_backup_*.json
        if (!confirm(`Обнаружен старый бэкап Дислокации (${data.events.length} событий). Конвертировать и объединить с текущими данными?`)) return;
        const conv = convertLegacyData({ dlEvents: data.events, nzMonth: STATE.currentMonth });
        const byNum = new Map(STATE.wagons.map((w) => [w.num, w]));
        for (const cw of conv.wagons) {
          const ex = byNum.get(cw.num);
          if (ex) {
            if (!ex.dislo && cw.dislo) ex.dislo = cw.dislo;
            if (!ex.operator && cw.operator) ex.operator = cw.operator;
          } else {
            STATE.wagons.push(cw);
          }
        }
      } else {
        throw new Error('Неизвестный формат JSON-файла');
      }
      saveState();
      el('reportMonth').value = STATE.currentMonth;
      renderAll();
      showToast('Бэкап успешно импортирован', 'success');
    } catch (err) {
      showToast('Ошибка импорта: ' + err.message, 'error');
    }
  };
  r.readAsText(file, 'UTF-8');
}

/* ══════════════════════════════════════════════════════════════════
   UI HELPERS & ИНИЦИАЛИЗАЦИЯ
══════════════════════════════════════════════════════════════════ */
function toggleLiquidGlassMode() {
  const isReduced = document.body.classList.toggle('glass-reduced');
  try { localStorage.setItem('PLK_GLASS_MODE', isReduced ? 'classic' : 'liquid'); } catch (e) {}
  const btn = el('btnToggleGlass');
  if (btn) btn.textContent = isReduced ? '◻ Classic' : '✨ Glass';
}

function initClock() {
  const tick = () => {
    const t = el('hdrTime');
    if (t) {
      t.textContent = new Date().toLocaleString('ru-RU', {
        day: '2-digit', month: '2-digit', year: 'numeric',
        hour: '2-digit', minute: '2-digit',
      });
    }
  };
  tick();
  setInterval(tick, 15000);
}

function initDropZone() {
  const dz = el('excelDropZone');
  if (!dz) return;
  ['dragenter', 'dragover'].forEach((ev) => {
    dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('dragover'); });
  });
  ['dragleave', 'drop'].forEach((ev) => {
    dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove('dragover'); });
  });
  dz.addEventListener('drop', (e) => {
    const file = e.dataTransfer?.files?.[0];
    if (file) processExcelFile(file);
  });
}

if (isBrowser) {
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const opened = document.querySelectorAll('.modal-ov.active');
      if (opened.length) {
        opened.forEach((m) => m.classList.remove('active'));
      } else {
        resetFilters();
      }
    } else if (e.ctrlKey && e.key.toLowerCase() === 'f') {
      const s = el('fltSearch');
      if (s) { e.preventDefault(); s.focus(); s.select(); }
    }
  });

  document.addEventListener('DOMContentLoaded', () => {
    try {
      if (localStorage.getItem('PLK_GLASS_MODE') === 'classic') {
        document.body.classList.add('glass-reduced');
        const btn = el('btnToggleGlass');
        if (btn) btn.textContent = '◻ Classic';
      }
    } catch (e) {}

    loadState();
    el('reportMonth').value = STATE.currentMonth;
    initClock();
    initDropZone();
    checkLegacyBanner();

    document.querySelectorAll('.modal-ov').forEach((ov) => {
      ov.addEventListener('click', (e) => {
        if (e.target === ov) ov.classList.remove('active');
      });
    });

    renderAll();
  });
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    parseExcelDateCell,
    computeArrivalFromColF,
    classifyDisloRow,
    parseExcelRows,
    computeStage,
    calcDwellDays,
    getFulfilledDecadeInMonth,
    computeMonthSummary,
    buildImportPlan,
    convertLegacyData,
    normalizeOperator,
    dateToDecade,
  };
}
