// utool Car Park Vacancy - live data from data.gov.hk, no login, no key.
// API: https://api.data.gov.hk/v1/carpark-info-vacancy
// data=info gives name/district/address/total spaces/price.
// data=vacancy gives park_Id, privateCar vacancy, vacancy_type A/B/C, lastupdate.
// vacancy_type: A = actual number, B = no actual number, C = closed. vacancy -1 = no data.
(function () {
  var API = 'https://api.data.gov.hk/v1/carpark-info-vacancy';
  var REFRESH_MS = 60 * 1000;
  var INFO_CACHE_MS = 24 * 60 * 60 * 1000;

  var updatedAgoEl = document.getElementById('updatedAgo');
  var nextRefreshEl = document.getElementById('nextRefresh');
  var liveDot = document.getElementById('liveDot');
  var refreshBtn = document.getElementById('refreshBtn');
  var statusEl = document.getElementById('status');
  var cardsEl = document.getElementById('cards');
  var emptyEl = document.getElementById('emptyState');
  var searchInput = document.getElementById('searchInput');
  var districtSelect = document.getElementById('districtSelect');
  var resultsEl = document.getElementById('results');
  var searchHint = document.getElementById('searchHint');

  var selected = [];
  try { selected = JSON.parse(localStorage.getItem('utool-carparks') || '[]'); } catch (e) { selected = []; }
  if (!Array.isArray(selected)) selected = [];

  var infoById = {};   // park_Id -> {id, name, district, address, space, price}
  var vacancyById = {}; // park_Id -> {vacancy, type, lastupdate, ev, dis}
  var allInfo = null;   // full list, loaded only when searching
  var lastFetch = 0;    // ms, last successful vacancy fetch
  var nextFetch = 0;
  var fetching = false;

  function saveSelected() {
    try { localStorage.setItem('utool-carparks', JSON.stringify(selected)); } catch (e) {}
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function priceOf(info) {
    if (!info || !info.privateCar || !info.privateCar.hourlyCharges || !info.privateCar.hourlyCharges.length) return null;
    var p = info.privateCar.hourlyCharges[0].price;
    return (p == null) ? null : p;
  }
  function normInfo(r) {
    return {
      id: r.park_Id, name: r.name || r.park_Id, district: r.district || '',
      address: r.displayAddress || '', space: (r.privateCar && r.privateCar.space != null) ? r.privateCar.space : null,
      price: priceOf(r), ev: (r.privateCar && r.privateCar.spaceEV != null) ? r.privateCar.spaceEV : null,
      dis: (r.privateCar && r.privateCar.spaceDIS != null) ? r.privateCar.spaceDIS : null
    };
  }
  function agoText(ms) {
    var s = Math.max(0, Math.floor((Date.now() - ms) / 1000));
    if (s < 5) return 'Updated just now';
    if (s < 60) return 'Updated ' + s + ' seconds ago';
    var m = Math.floor(s / 60);
    if (m === 1) return 'Updated 1 minute ago';
    return 'Updated ' + m + ' minutes ago';
  }
  function tick() {
    if (!lastFetch) { updatedAgoEl.textContent = 'Not updated yet'; return; }
    updatedAgoEl.textContent = agoText(lastFetch);
    if (nextFetch) {
      var s = Math.max(0, Math.ceil((nextFetch - Date.now()) / 1000));
      nextRefreshEl.textContent = 'Next refresh in ' + s + 's';
    }
  }
  setInterval(tick, 1000);

  function statusFor(v, info) {
    if (!v) return { label: 'No data', cls: 'grey' };
    if (v.type === 'C') return { label: 'Closed', cls: 'grey' };
    if (v.type === 'B' || v.vacancy === -1 || v.vacancy == null) return { label: 'No data', cls: 'grey' };
    if (v.vacancy === 0) return { label: 'Full', cls: 'red' };
    if (info && info.space) {
      var pct = v.vacancy / info.space;
      if (pct < 0.05) return { label: 'Almost full', cls: 'red' };
      if (pct < 0.2) return { label: 'Low', cls: 'amber' };
    } else if (v.vacancy < 5) return { label: 'Low', cls: 'amber' };
    return { label: 'Plenty', cls: 'green' };
  }

  function renderCards() {
    if (!selected.length) { cardsEl.innerHTML = ''; emptyEl.style.display = ''; return; }
    emptyEl.style.display = 'none';
    cardsEl.innerHTML = selected.map(function (id) {
      var info = infoById[id];
      var v = vacancyById[id];
      var name = info ? info.name : id;
      var st = statusFor(v, info);
      var vac = (v && v.type === 'A' && v.vacancy >= 0) ? String(v.vacancy) : '--';
      var hasTotal = !!(info && info.space > 0);
      var total = hasTotal ? ' / ' + info.space + ' lots' : '';
      var pct = (hasTotal && v && v.vacancy >= 0) ? Math.max(0, Math.min(100, (v.vacancy / info.space) * 100)) : 0;
      var barHtml = hasTotal
        ? '<div class="bar"><div class="bar-fill ' + st.cls + '" style="width:' + pct + '%"></div></div>'
        : '<p class="hint">Total not published by the operator.</p>';
      var last = (v && v.lastupdate) ? 'Operator updated ' + esc(v.lastupdate) : 'Operator time unknown';
      var extra = [];
      if (info && info.price != null) extra.push('$' + info.price + '/hr');
      if (v && v.ev != null) extra.push('EV ' + v.ev);
      if (v && v.dis != null) extra.push('Disabled ' + v.dis);
      return '<article class="park-card">' +
        '<div class="park-head"><div><strong>' + esc(name) + '</strong>' +
        '<span class="park-district">' + esc(info ? info.district : '') + '</span></div>' +
        '<button class="ghost small" data-remove="' + esc(id) + '">Remove</button></div>' +
        '<div class="vac-row"><span class="vac-big ' + st.cls + '">' + vac + '</span>' +
        '<span class="vac-total">empty' + esc(total) + '</span>' +
        '<span class="badge ' + st.cls + '">' + st.label + '</span></div>' +
        barHtml +
        '<p class="hint">' + esc(info ? info.address : '') + '</p>' +
        '<p class="hint">' + last + (extra.length ? ' &middot; ' + esc(extra.join(' &middot; ')) : '') + '</p>' +
        '</article>';
    }).join('');
    cardsEl.querySelectorAll('[data-remove]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        selected = selected.filter(function (x) { return x !== btn.getAttribute('data-remove'); });
        saveSelected(); renderCards(); refreshVacancy();
      });
    });
  }

  function renderResults(list) {
    if (!list.length) { resultsEl.innerHTML = ''; return; }
    resultsEl.innerHTML = list.slice(0, 20).map(function (r) {
      var already = selected.indexOf(r.id) !== -1;
      return '<div class="result-row"><div><strong>' + esc(r.name) + '</strong>' +
        '<span class="park-district">' + esc(r.district) + (r.space > 0 ? ' &middot; ' + r.space + ' lots' : ' &middot; total not published') + '</span></div>' +
        '<button class="ghost small" data-add="' + esc(r.id) + '"' + (already ? ' disabled' : '') + '>' + (already ? 'Added' : 'Add') + '</button></div>';
    }).join('');
    resultsEl.querySelectorAll('[data-add]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var id = btn.getAttribute('data-add');
        if (selected.indexOf(id) === -1) { selected.push(id); saveSelected(); }
        renderCards(); renderResults(filteredResults()); refreshVacancy();
      });
    });
  }
  function filteredResults() {
    if (!allInfo) return [];
    var q = searchInput.value.trim().toLowerCase();
    var d = districtSelect.value;
    return allInfo.filter(function (r) {
      if (d && r.district !== d) return false;
      if (!q) return true;
      return (r.name + ' ' + r.district + ' ' + r.address).toLowerCase().indexOf(q) !== -1;
    });
  }
  function fillDistricts() {
    if (!allInfo) return;
    var seen = {};
    allInfo.forEach(function (r) { if (r.district) seen[r.district] = true; });
    var cur = districtSelect.value;
    districtSelect.innerHTML = '<option value="">All districts</option>' + Object.keys(seen).sort().map(function (d) {
      return '<option value="' + esc(d) + '"' + (d === cur ? ' selected' : '') + '>' + esc(d) + '</option>';
    }).join('');
  }

  function loadInfoCache() {
    try {
      var raw = JSON.parse(localStorage.getItem('utool-carpark-info') || 'null');
      if (raw && raw.ts && (Date.now() - raw.ts) < INFO_CACHE_MS && Array.isArray(raw.data)) return raw.data;
    } catch (e) {}
    return null;
  }
  function saveInfoCache(data) {
    try { localStorage.setItem('utool-carpark-info', JSON.stringify({ ts: Date.now(), data: data })); } catch (e) {}
  }
  async function fetchInfo(ids) {
    var url = API + '?data=info&vehicleTypes=privateCar&lang=en_US' + (ids ? '&carparkIds=' + encodeURIComponent(ids.join(',')) : '');
    var res = await fetch(url);
    if (!res.ok) throw new Error('Info request failed: ' + res.status);
    var json = await res.json();
    return (json.results || []).map(normInfo);
  }
  async function loadAllInfo() {
    var cached = loadInfoCache();
    if (cached) { allInfo = cached; fillDistricts(); return; }
    searchHint.textContent = 'Loading the full car park list…';
    var data = await fetchInfo(null);
    allInfo = data; saveInfoCache(data); fillDistricts();
    data.forEach(function (r) { infoById[r.id] = r; });
    searchHint.textContent = 'Tap a car park name to add it. The full list loads only when you search, so this page stays fast.';
  }
  async function refreshVacancy() {
    if (!selected.length || fetching) return;
    fetching = true;
    updatedAgoEl.textContent = 'Updating…';
    try {
      // Info for selected parks only, so first load is small.
      if (!selected.every(function (id) { return infoById[id]; })) {
        var infos = await fetchInfo(selected);
        infos.forEach(function (r) { infoById[r.id] = r; });
      }
      var url = API + '?data=vacancy&vehicleTypes=privateCar&carparkIds=' + encodeURIComponent(selected.join(',')) + '&lang=en_US';
      var res = await fetch(url);
      if (!res.ok) throw new Error('Vacancy request failed: ' + res.status);
      var json = await res.json();
      (json.results || []).forEach(function (r) {
        var pc = (r.privateCar && r.privateCar[0]) || null;
        if (pc) vacancyById[r.park_Id] = { vacancy: pc.vacancy, type: pc.vacancy_type, lastupdate: pc.lastupdate, ev: pc.vacancyEV, dis: pc.vacancyDIS };
      });
      lastFetch = Date.now(); nextFetch = lastFetch + REFRESH_MS;
      liveDot.className = 'dot live';
      statusEl.textContent = '';
      renderCards(); tick();
    } catch (err) {
      liveDot.className = 'dot';
      statusEl.textContent = 'Could not update live data. Showing the last data we have — tap Refresh to try again.';
      renderCards();
    } finally { fetching = false; }
  }

  refreshBtn.addEventListener('click', refreshVacancy);
  searchInput.addEventListener('input', function () {
    if (!allInfo) { loadAllInfo().then(function () { renderResults(filteredResults()); }).catch(function () { searchHint.textContent = 'Could not load the car park list. Check your connection and try again.'; }); return; }
    renderResults(filteredResults());
  });
  searchInput.addEventListener('focus', function () {
    if (!allInfo) loadAllInfo().then(function () { renderResults(filteredResults()); }).catch(function () {});
  });
  districtSelect.addEventListener('change', function () {
    if (!allInfo) { loadAllInfo().then(function () { renderResults(filteredResults()); }); return; }
    renderResults(filteredResults());
  });

  renderCards();
  if (selected.length) refreshVacancy();
  else loadAllInfo().then(function () { renderResults(filteredResults()); }).catch(function () {});
  setInterval(function () { if (selected.length) refreshVacancy(); }, REFRESH_MS);
  console.log('utool car park vacancy ready');
})();
