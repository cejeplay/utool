// utool Sound Meter - audio is processed locally, nothing is recorded or uploaded.
(function () {
  var startBtn = document.getElementById('startBtn');
  var resetBtn = document.getElementById('resetBtn');
  var dbValue = document.getElementById('dbValue');
  var dbLabel = document.getElementById('dbLabel');
  var barFill = document.getElementById('barFill');
  var avgValue = document.getElementById('avgValue');
  var peakValue = document.getElementById('peakValue');
  var minValue = document.getElementById('minValue');
  var maxValue = document.getElementById('maxValue');
  var statusEl = document.getElementById('status');
  var graph = document.getElementById('graph');
  var ctx = graph.getContext('2d');
  var calSlider = document.getElementById('calSlider');
  var calValue = document.getElementById('calValue');

  var calibration = 0;
  try { calibration = parseInt(localStorage.getItem('utool-calibration') || '0', 10) || 0; } catch (e) {}
  calSlider.value = String(calibration);
  updateCalLabel();

  var audioCtx = null, analyser = null, stream = null, dataArray = null;
  var rafId = 0, running = false, lastUi = 0, lastGraph = 0;
  var smoothDb = 0, sum = 0, count = 0, peak = 0, minDb = Infinity, maxDb = -Infinity;
  var history = [];

  function updateCalLabel() {
    calValue.textContent = (calibration >= 0 ? '+' : '') + calibration + ' dB';
  }
  calSlider.addEventListener('input', function () {
    calibration = parseInt(calSlider.value, 10) || 0;
    updateCalLabel();
    try { localStorage.setItem('utool-calibration', String(calibration)); } catch (e) {}
  });

  function labelFor(db) {
    if (db < 30) return 'Very quiet';
    if (db < 50) return 'Quiet';
    if (db < 70) return 'Normal';
    if (db < 85) return 'Loud';
    return 'Very loud';
  }
  function colorFor(db) {
    if (db < 70) return '#4ade80';
    if (db < 85) return '#facc15';
    return '#f87171';
  }
  function fmt(v) { return isFinite(v) ? Math.round(v) + '' : '--'; }

  function drawGraph() {
    var w = graph.width, h = graph.height;
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = '#222';
    ctx.beginPath(); ctx.moveTo(0, h * 0.5); ctx.lineTo(w, h * 0.5); ctx.stroke();
    if (history.length < 2) return;
    ctx.strokeStyle = '#4ade80'; ctx.lineWidth = 2; ctx.beginPath();
    history.forEach(function (db, i) {
      var x = (i / (history.length - 1)) * w;
      var y = h - ((db - 20) / 100) * h;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }

  function updateUi(db, now) {
    dbValue.textContent = String(Math.round(db));
    dbLabel.textContent = labelFor(db) + ' — ' + Math.round(db) + ' dB';
    var pct = Math.max(0, Math.min(100, ((db - 20) / 100) * 100));
    barFill.style.width = pct + '%';
    barFill.style.background = colorFor(db);
    avgValue.textContent = count ? fmt(sum / count) : '--';
    peakValue.textContent = fmt(peak);
    minValue.textContent = fmt(minDb);
    maxValue.textContent = fmt(maxDb);
    if (now - lastGraph > 100) {
      history.push(db);
      if (history.length > 180) history.shift();
      drawGraph();
      lastGraph = now;
    }
  }

  function loop(now) {
    if (!running) return;
    analyser.getFloatTimeDomainData(dataArray);
    var sumSq = 0;
    for (var i = 0; i < dataArray.length; i++) sumSq += dataArray[i] * dataArray[i];
    var rms = Math.sqrt(sumSq / dataArray.length);
    var db = rms <= 0.00001 ? 20 : 20 * Math.log10(rms) + 94 + calibration;
    db = Math.max(20, Math.min(120, db));
    smoothDb = count === 0 ? db : smoothDb * 0.7 + db * 0.3;
    sum += smoothDb; count++;
    if (smoothDb > peak) peak = smoothDb;
    if (smoothDb < minDb) minDb = smoothDb;
    if (smoothDb > maxDb) maxDb = smoothDb;
    if (now - lastUi > 100) { updateUi(smoothDb, now); lastUi = now; }
    rafId = requestAnimationFrame(loop);
  }

  async function start() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      statusEl.textContent = 'Microphone is not supported in this browser. Try Safari on iPhone.';
      return;
    }
    statusEl.textContent = 'Requesting microphone…';
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
      });
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      await audioCtx.resume();
      var source = audioCtx.createMediaStreamSource(stream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 2048;
      source.connect(analyser);
      dataArray = new Float32Array(analyser.fftSize);
      running = true;
      startBtn.textContent = 'Stop';
      startBtn.classList.add('stop');
      statusEl.textContent = 'Measuring… keep the screen on.';
      rafId = requestAnimationFrame(loop);
    } catch (err) {
      var msg = 'Could not access the microphone.';
      if (err && err.name === 'NotAllowedError') msg = 'Microphone was denied. Allow it in Safari, then tap Start again. (Settings > Safari > Microphone)';
      if (err && err.name === 'NotFoundError') msg = 'No microphone found on this device.';
      statusEl.textContent = msg;
    }
  }

  function stop() {
    running = false;
    if (rafId) cancelAnimationFrame(rafId);
    if (stream) { stream.getTracks().forEach(function (t) { t.stop(); }); stream = null; }
    if (audioCtx) { audioCtx.close().catch(function () {}); audioCtx = null; }
    startBtn.textContent = 'Start measuring';
    startBtn.classList.remove('stop');
    statusEl.textContent = '';
    dbLabel.textContent = 'Stopped';
  }

  startBtn.addEventListener('click', function () { if (running) stop(); else start(); });
  resetBtn.addEventListener('click', function () {
    sum = 0; count = 0; peak = 0; minDb = Infinity; maxDb = -Infinity; history = [];
    smoothDb = 0;
    dbValue.textContent = '--'; avgValue.textContent = '--'; peakValue.textContent = '--';
    minValue.textContent = '--'; maxValue.textContent = '--';
    barFill.style.width = '0%';
    dbLabel.textContent = running ? 'Measuring…' : 'Tap Start to measure';
    drawGraph();
  });
  drawGraph();
  console.log('utool sound meter ready');
})();
