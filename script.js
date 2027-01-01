// Ставки в рублях: обычная смена, двойной выходной, час переработки
const BASE_RATE = 2700;
const DOUBLE_RATE = 5400;
const OT_RATE = 600;
// Имя, под которым данные лежат в localStorage. Поменяешь: старые записи "пропадут"
const STORAGE_KEY = "work_salary_calendar_v1";

// Названия месяцев для заголовка
const MONTHS_RU = [
  "Январь", "Февраль", "Март", "Апрель", "Май", "Июнь",
  "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"
];

// Они же в родительном падеже: "5 января"
const MONTHS_GEN = [
  "января", "февраля", "марта", "апреля", "мая", "июня",
  "июля", "августа", "сентября", "октября", "ноября", "декабря"
];

// Все отметки: { "2027-01-05": { worked, overtime, extras: [{ amount, note }] } }
let store = loadStore();
// Какой месяц сейчас на экране (месяцы с нуля: 0 = январь)
let currentYear = new Date().getFullYear();
let currentMonth = new Date().getMonth();
// Дата, открытая в окне дня
let activeDateKey = null;

// Читает сохранённые данные; если пусто или битые, возвращает {}
function loadStore() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch (e) {
    return {};
  }
}

// Записывает все отметки в браузер
function saveStore() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
}

// Date -> строка "ГГГГ-ММ-ДД" (ключ дня)
function formatDateKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

// Строка "ГГГГ-ММ-ДД" -> Date
function parseDateKey(key) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
}

// Новая дата со сдвигом на N дней (исходная не меняется)
function addDays(date, days) {
  const res = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  res.setDate(res.getDate() + days);
  return res;
}

// 2700 -> "2 700 ₽"
function formatMoney(num) {
  return num.toLocaleString("ru-RU") + " ₽";
}

// Date -> "5 января"
function formatShortDate(date) {
  return `${date.getDate()} ${MONTHS_GEN[date.getMonth()]}`;
}

// День недели: понедельник = 0, воскресенье = 6
function getIsoWeekday(date) {
  return (date.getDay() + 6) % 7;
}

// Суббота или воскресенье
function isWeekend(date) {
  const wd = getIsoWeekday(date);
  return wd === 5 || wd === 6;
}

// Отработаны ли все будни (пн–пт) той недели, где лежит дата
function isFullWorkWeek(date) {
  const wd = getIsoWeekday(date);
  const monday = addDays(date, -wd);
  // Хватает одного пропуска, чтобы неделя считалась неполной
  for (let i = 0; i < 5; i++) {
    const d = addDays(monday, i);
    const entry = store[formatDateKey(d)];
    if (!entry || !entry.worked) {
      return false;
    }
  }
  return true;
}

// Ставка за смену; выходной после полной недели оплачивается вдвойне
function getDayBasePay(date, worked) {
  if (!worked) return 0;
  if (isWeekend(date)) {
    return isFullWorkWeek(date) ? DOUBLE_RATE : BASE_RATE;
  }
  return BASE_RATE;
}

// Итог дня: смена + переработка + доп. деньги
function getDayTotal(date, entry) {
  if (!entry) return 0;
  const base = getDayBasePay(date, Boolean(entry.worked));
  const ot = (Number(entry.overtime) || 0) * OT_RATE;
  const extrasSum = (entry.extras || []).reduce((acc, item) => acc + (Number(item.amount) || 0), 0);
  return base + ot + extrasSum;
}

// Если дата выпала на выходной, переносит на пятницу (праздники не учитываются)
function adjustToFridayIfWeekend(date) {
  const wd = getIsoWeekday(date);
  if (wd === 5) return addDays(date, -1);
  if (wd === 6) return addDays(date, -2);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

// Два расчётных периода месяца и даты выплат
function getMonthPeriods(year, month) {
  // Первый период начинается на следующий день после прошлой зарплаты
  const prevMonthLastDay = new Date(year, month, 0);
  const prevPayout2 = adjustToFridayIfWeekend(prevMonthLastDay);
  const p1Start = addDays(prevPayout2, 1);

  // Аванс: 15-е число (с переносом), им же период и заканчивается
  const fifteenth = new Date(year, month, 15);
  const p1End = adjustToFridayIfWeekend(fifteenth);

  // Второй период: от аванса до последнего дня месяца (с переносом)
  const p2Start = addDays(p1End, 1);
  const currMonthLastDay = new Date(year, month + 1, 0);
  const p2End = adjustToFridayIfWeekend(currMonthLastDay);

  return {
    p1: { start: p1Start, end: p1End, payoutDate: p1End },
    p2: { start: p2Start, end: p2End, payoutDate: p2End }
  };
}

// Суммирует деньги, смены, часы и допы между двумя датами включительно
function sumRange(startDate, endDate) {
  let total = 0;
  let shifts = 0;
  let otHours = 0;
  let extras = 0;

  let cur = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());
  const end = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate());

  // Идём по дням по одному
  while (cur <= end) {
    const entry = store[formatDateKey(cur)];
    if (entry) {
      if (entry.worked) shifts++;
      otHours += Number(entry.overtime) || 0;
      extras += (entry.extras || []).reduce((s, e) => s + (Number(e.amount) || 0), 0);
      total += getDayTotal(cur, entry);
    }
    cur = addDays(cur, 1);
  }

  return { total, shifts, otHours, extras };
}

// Рисует три карточки: аванс, зарплата, итог за месяц
function renderSummary() {
  const periods = getMonthPeriods(currentYear, currentMonth);
  const stats1 = sumRange(periods.p1.start, periods.p1.end);
  const stats2 = sumRange(periods.p2.start, periods.p2.end);

  // Итог месяца считается по календарю, а не по периодам выплат
  const monthStart = new Date(currentYear, currentMonth, 1);
  const monthEnd = new Date(currentYear, currentMonth + 1, 0);
  const monthStats = sumRange(monthStart, monthEnd);

  const grid = document.getElementById("summaryGrid");
  // HTML карточек собирается одной строкой-шаблоном
  grid.innerHTML = `
    <div class="card">
      <div class="card-header">
        <span class="card-title">1-я выплата (аванс)</span>
        <span class="badge badge-warn">Выплата: ${formatShortDate(periods.p1.payoutDate)}</span>
      </div>
      <div class="card-amount">${formatMoney(stats1.total)}</div>
      <div class="card-meta">
        <span>Период: ${formatShortDate(periods.p1.start)} — ${formatShortDate(periods.p1.end)}</span>
        <span>Смен: ${stats1.shifts} · Переработка: ${stats1.otHours} ч · Доп: ${formatMoney(stats1.extras)}</span>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <span class="card-title">2-я выплата (зарплата)</span>
        <span class="badge badge-warn">Выплата: ${formatShortDate(periods.p2.payoutDate)}</span>
      </div>
      <div class="card-amount">${formatMoney(stats2.total)}</div>
      <div class="card-meta">
        <span>Период: ${formatShortDate(periods.p2.start)} — ${formatShortDate(periods.p2.end)}</span>
        <span>Смен: ${stats2.shifts} · Переработка: ${stats2.otHours} ч · Доп: ${formatMoney(stats2.extras)}</span>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <span class="card-title">Всего за ${MONTHS_RU[currentMonth].toLowerCase()}</span>
        <span class="badge">Календарный месяц</span>
      </div>
      <div class="card-amount">${formatMoney(monthStats.total)}</div>
      <div class="card-meta">
        <span>Смен в месяце: ${monthStats.shifts}</span>
        <span>Переработка: ${monthStats.otHours} ч · Доп: ${formatMoney(monthStats.extras)}</span>
      </div>
    </div>
  `;
}

// Рисует сетку дней выбранного месяца
function renderCalendar() {
  document.getElementById("monthLabel").textContent = `${MONTHS_RU[currentMonth]} ${currentYear}`;
  const grid = document.getElementById("daysGrid");
  grid.innerHTML = "";

  // Сетка начинается с понедельника, поэтому захватывает хвосты соседних месяцев
  const firstOfMonth = new Date(currentYear, currentMonth, 1);
  const startOffset = getIsoWeekday(firstOfMonth);
  const gridStart = addDays(firstOfMonth, -startOffset);

  const lastOfMonth = new Date(currentYear, currentMonth + 1, 0);
  const totalDaysInMonth = lastOfMonth.getDate();
  const totalCells = Math.ceil((startOffset + totalDaysInMonth) / 7) * 7;

  // Даты выплат за прошлый, текущий и следующий месяц (для подсветки)
  const payoutKeys = new Set();
  [-1, 0, 1].forEach(offset => {
    const d = new Date(currentYear, currentMonth + offset, 1);
    const p = getMonthPeriods(d.getFullYear(), d.getMonth());
    payoutKeys.add(formatDateKey(p.p1.payoutDate));
    payoutKeys.add(formatDateKey(p.p2.payoutDate));
  });

  // Создаём по одной клетке на каждый день сетки
  for (let i = 0; i < totalCells; i++) {
    const date = addDays(gridStart, i);
    const key = formatDateKey(date);
    const entry = store[key];
    const inCurrentMonth = date.getMonth() === currentMonth;
    const weekend = isWeekend(date);
    const isPayday = payoutKeys.has(key);

    const cell = document.createElement("div");
    cell.className = "day-cell";
    if (!inCurrentMonth) cell.classList.add("other-month");
    if (weekend) cell.classList.add("is-weekend");
    if (entry && entry.worked) cell.classList.add("worked");
    if (isPayday) cell.classList.add("payday");

    // Считаем, что показать в клетке
    const dayTotal = getDayTotal(date, entry);
    const basePay = entry && entry.worked ? getDayBasePay(date, true) : 0;
    const ot = entry ? Number(entry.overtime) || 0 : 0;
    const extras = entry && entry.extras ? entry.extras : [];
    const extrasSum = extras.reduce((s, e) => s + (Number(e.amount) || 0), 0);

    // Метки: смена, ×2, часы переработки, доп. деньги
    let tagsHtml = "";
    if (entry && entry.worked) {
      if (weekend && basePay === DOUBLE_RATE) {
        tagsHtml += `<span class="mini-tag double">×2 (5 400)</span>`;
      } else {
        tagsHtml += `<span class="mini-tag">Смена</span>`;
      }
    }
    if (ot > 0) {
      tagsHtml += `<span class="mini-tag ot">+${ot}ч</span>`;
    }
    if (extrasSum > 0) {
      tagsHtml += `<span class="mini-tag extra">+${extrasSum.toLocaleString("ru-RU")}₽</span>`;
    }

    cell.dataset.key = key;
    cell.tabIndex = 0;
    // Содержимое клетки; pay-short и marks видны только на телефоне
    cell.innerHTML = `
      <div class="day-top">
        <span class="day-num">${date.getDate()}</span>
        ${isPayday ? `<span class="payday-tag">Выплата</span>` : ""}
      </div>
      <div class="day-body">
        ${dayTotal > 0 ? `<div class="day-pay"><span class="pay-full">${formatMoney(dayTotal)}</span><span class="pay-short">${shortMoney(dayTotal)}</span></div>` : ""}
        <div class="day-tags">${tagsHtml}</div>
        <div class="marks">${isPayday ? "<i></i>" : ""}${ot > 0 || extrasSum !== 0 ? '<i class="ot"></i>' : ""}</div>
      </div>
    `;

    // Тап: открыть или отметить. Enter: открыть с клавиатуры
    cell.addEventListener("click", () => handleTap(key));
    cell.addEventListener("keydown", e => { if (e.key === "Enter") openModal(key); });
    grid.appendChild(cell);
  }
}

// Состояние двойного тапа, всплывашки и отмены
let tapTimer = null, tapKey = null, toastTimer = null, undo = null;

// Короткая сумма для телефона: 2700 -> "2,7к"
function shortMoney(n) {
  return Math.abs(n) < 1000 ? String(n) : (n / 1000).toLocaleString("ru-RU", { maximumFractionDigits: 1 }) + "к";
}

// Ждём 280 мс: второй тап по той же дате = отметка, иначе открываем окно
function handleTap(key) {
  const isDouble = tapTimer !== null && tapKey === key;
  clearTimeout(tapTimer);
  tapTimer = null;
  if (isDouble) return toggleShift(key);
  tapKey = key;
  tapTimer = setTimeout(() => { tapTimer = null; openModal(key); }, 280);
}

// Ставит или снимает смену, не трогая переработку и допы
function toggleShift(key) {
  // Запоминаем, как было, для кнопки "Отменить"
  const prev = store[key];
  const entry = { overtime: 0, extras: [], ...prev };
  entry.worked = !(prev && prev.worked);
  if (!entry.worked && !Number(entry.overtime) && !entry.extras.length) delete store[key];
  else store[key] = entry;
  undo = { key, prev };
  saveStore();
  renderAll();
  const cell = document.querySelector(`[data-key="${key}"]`);
  if (cell) cell.classList.add("pop");
  if (navigator.vibrate) navigator.vibrate(30);
  document.getElementById("toastText").textContent =
    `${formatShortDate(parseDateKey(key))}: смена ${entry.worked ? "отмечена" : "снята"}`;
  document.getElementById("toast").classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => document.getElementById("toast").classList.remove("show"), 4000);
}

// Возвращает день в прежнее состояние
document.getElementById("undoBtn").addEventListener("click", () => {
  if (!undo) return;
  if (undo.prev) store[undo.key] = undo.prev;
  else delete store[undo.key];
  undo = null;
  saveStore();
  renderAll();
  document.getElementById("toast").classList.remove("show");
});

// Элементы окна дня
const modalBackdrop = document.getElementById("modalBackdrop");
const workedCheckbox = document.getElementById("workedCheckbox");
const overtimeInput = document.getElementById("overtimeInput");
const extrasList = document.getElementById("extrasList");
const rateExplanation = document.getElementById("rateExplanation");
const modalDayTotal = document.getElementById("modalDayTotal");

// Открывает окно и заполняет его данными выбранного дня
function openModal(dateKey) {
  activeDateKey = dateKey;
  const date = parseDateKey(dateKey);
  const entry = store[dateKey] || { worked: false, overtime: 0, extras: [] };

  document.getElementById("modalDateTitle").textContent =
    `${date.getDate()} ${MONTHS_GEN[date.getMonth()]} ${date.getFullYear()}`;

  workedCheckbox.checked = Boolean(entry.worked);
  overtimeInput.value = entry.overtime || "";

  extrasList.innerHTML = "";
  (entry.extras || []).forEach(item => addExtraRow(item.amount, item.note));

  updateModalPreview();
  modalBackdrop.classList.add("open");
}

// Закрывает окно без сохранения
function closeModal() {
  modalBackdrop.classList.remove("open");
  activeDateKey = null;
}

// Добавляет строку "сумма + заметка" с кнопкой удаления
function addExtraRow(amount = "", note = "") {
  const row = document.createElement("div");
  row.className = "extra-row";
  row.innerHTML = `
    <input type="number" inputmode="decimal" class="extra-amount" placeholder="Сумма ₽" value="${amount}">
    <input type="text" class="extra-note" placeholder="Заметка (напр. чаевые)" value="${String(note).replace(/"/g, '&quot;')}">
    <button type="button" class="remove-extra" title="Удалить">×</button>
  `;
  row.querySelector(".extra-amount").addEventListener("input", updateModalPreview);
  row.querySelector(".remove-extra").addEventListener("click", () => {
    row.remove();
    updateModalPreview();
  });
  extrasList.appendChild(row);
}

// Собирает из полей окна объект дня, пустые строки пропускает
function collectModalData() {
  const extras = [];
  extrasList.querySelectorAll(".extra-row").forEach(row => {
    const amount = Number(row.querySelector(".extra-amount").value) || 0;
    const note = row.querySelector(".extra-note").value.trim();
    if (amount !== 0 || note !== "") {
      extras.push({ amount, note });
    }
  });

  return {
    worked: workedCheckbox.checked,
    overtime: Number(overtimeInput.value) || 0,
    extras
  };
}

// Пересчитывает "Итого" и пояснение по ставке, пока ты вводишь
function updateModalPreview() {
  if (!activeDateKey) return;
  const date = parseDateKey(activeDateKey);
  const draft = collectModalData();
  const weekend = isWeekend(date);
  const fullWeek = isFullWorkWeek(date);

  if (weekend) {
    if (fullWeek) {
      rateExplanation.innerHTML = `Выходной день: все будни этой недели (пн–пт) отработаны — ставка за смену <strong>5 400 ₽</strong>.`;
    } else {
      rateExplanation.innerHTML = `Выходной день: отработаны не все будни этой недели (пн–пт) — ставка за смену <strong>2 700 ₽</strong>.`;
    }
  } else {
    rateExplanation.innerHTML = `Будний день: фиксированная ставка за смену <strong>2 700 ₽</strong>.`;
  }

  const total = getDayTotal(date, draft);
  modalDayTotal.textContent = formatMoney(total);
}

// Кнопки и поля окна
workedCheckbox.addEventListener("change", updateModalPreview);
overtimeInput.addEventListener("input", updateModalPreview);
document.getElementById("addExtraBtn").addEventListener("click", () => addExtraRow());
document.getElementById("closeModal").addEventListener("click", closeModal);
document.getElementById("cancelModalBtn").addEventListener("click", closeModal);

// Тап по затемнению тоже закрывает окно
modalBackdrop.addEventListener("click", (e) => {
  if (e.target === modalBackdrop) closeModal();
});

// Сохранить; совсем пустой день удаляется из памяти
document.getElementById("saveDayBtn").addEventListener("click", () => {
  if (!activeDateKey) return;
  const data = collectModalData();
  if (!data.worked && data.overtime === 0 && data.extras.length === 0) {
    delete store[activeDateKey];
  } else {
    store[activeDateKey] = data;
  }
  saveStore();
  closeModal();
  renderAll();
});

// Очистить день целиком
document.getElementById("clearDayBtn").addEventListener("click", () => {
  if (!activeDateKey) return;
  delete store[activeDateKey];
  saveStore();
  closeModal();
  renderAll();
});

// Листание месяцев с переходом через год
document.getElementById("prevMonth").addEventListener("click", () => {
  currentMonth--;
  if (currentMonth < 0) {
    currentMonth = 11;
    currentYear--;
  }
  renderAll();
});

document.getElementById("nextMonth").addEventListener("click", () => {
  currentMonth++;
  if (currentMonth > 11) {
    currentMonth = 0;
    currentYear++;
  }
  renderAll();
});

// Экспорт: скачивает все данные файлом JSON
document.getElementById("exportBtn").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(store, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `salary-calendar-backup-${formatDateKey(new Date())}.json`;
  a.click();
  URL.revokeObjectURL(url);
});

// Импорт: кнопка открывает скрытое поле выбора файла
document.getElementById("importBtn").addEventListener("click", () => {
  document.getElementById("importFile").click();
});

// Читает файл и ЗАМЕНЯЕТ им все текущие данные
document.getElementById("importFile").addEventListener("change", (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (ev) => {
    try {
      const parsed = JSON.parse(ev.target.result);
      if (typeof parsed === "object" && parsed !== null) {
        store = parsed;
        saveStore();
        renderAll();
        alert("Данные успешно загружены!");
      }
    } catch (err) {
      alert("Ошибка при чтении файла.");
    }
  };
  reader.readAsText(file);
  e.target.value = "";
});

// Перерисовывает всё; ниже первый запуск
function renderAll() {
  renderSummary();
  renderCalendar();
}

renderAll();
