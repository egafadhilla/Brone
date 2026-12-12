/**
 * BMS BRONE V2 — Web Serial Debug & Monitoring Application
 * Berkomunikasi langsung dengan ESP32-S3 SuperMini via Web Serial API (Chrome / Edge)
 * Mendukung Mode Default (Otomatis BMS) & Mode Manual (Pengaturan User), grafik real-time,
 * kalibrasi multimeter, CSV logger, dan mode simulasi offline.
 */

// ============================================================================
// KONSTANTA BITMASK (COCOK DENGAN Firmware_BMS_BRONE.ino v1.3.0)
// ============================================================================
const FAULT_BITS = [
  [0,  'CH1_OCP'],
  [1,  'CH1_UVP'],
  [2,  'CH1_OVP'],
  [3,  'CH2_OCP'],
  [4,  'CH3_OCP'],
  [5,  '3S_UVP'],
  [6,  '3S_OVP'],
  [7,  'OTP (OVER-TEMP)'],
  [8,  'INA3221_I2C'],
  [9,  '4S_DOD92 (CUTOFF NUC)'],
  [10, '3S_DOD92 (CUTOFF 3S)'],
  [11, 'CH1_PRE_SHORT'],
  [12, 'CH2_PRE_SHORT'],
  [13, 'CH3_PRE_SHORT'],
];

const WARN_BITS = [
  [0, '4S_DOD75 (2x/2s)'],
  [1, '4S_DOD85 (2x/0.5s)'],
  [2, '3S_DOD75 (1x/2s)'],
  [3, '3S_DOD85 (1x/0.5s)'],
  [4, 'CH1_HI_I'],
  [5, 'CH2_HI_I'],
  [6, 'CH3_HI_I'],
  [7, 'HI_TEMP'],
  [8, 'INA_PV_LOW'],
];

const BUZZ_PAT_NAMES = [
  'SILENT',
  '4S DoD 75% (2x/2s)',
  '4S DoD 85% (2x/0.5s)',
  '3S DoD 75% (1x/2s)',
  '3S DoD 85% (1x/0.5s)',
  'NOKIA 1x -> PANJANG',
  'WARN BEEP',
  'FAULT ALARM',
];

// ============================================================================
// STATE APLIKASI
// ============================================================================
let port = null;
let reader = null;
let writer = null;
let readLoopActive = false;
let rxBuffer = '';

let demoMode = false;
let demoTimer = null;
let demoTick = 0;

let controlMode = 'DEFAULT'; // 'DEFAULT' | 'MANUAL'
let chartPaused = false;
let csvRecording = false;
let csvRows = [];

const MAX_POINTS = 120; // ~60 detik @ 2 Hz
const history = {
  v1: [], v2: [], v3: [],
  i1: [], i2: [], i3: [],
};

let lastTelemetry = null;
let cmdHistory = [];
let cmdHistIdx = -1;

// Konfigurasi aktif (disinkronkan dengan ESP32 via getcfg)
let bmsCfg = {
  ctrl_mode: 'DEFAULT',
  prot: 1,
  buzz_passive: 1,
  buzz_mute: 0,
  rs485: 0,
  pre_ms: 5000,
  pre_short_a: 1.5,
  dod1: 75.0,
  dod2: 85.0,
  dod_cut: 92.0,
  ocp1: 11.5,
  ocp2: 14.0,
  ocp3: 14.5,
  ovp4s: 21.0,
  ovp3s: 16.5,
  psu4s_min: 17.5,
  psu3s_min: 13.5,
  temp_warn: 55.0,
  temp_cut: 70.0,
  voff1: 0.387,
  voff2: 0.313,
  voff3: 0.313,
  igain1: 1.0,
  igain2: 1.0,
  igain3: 1.0,
  shunt_mohm: 9.0909,
};

// ============================================================================
// INISIALISASI HALAMAN
// ============================================================================
window.addEventListener('DOMContentLoaded', () => {
  applyControlModeUI('DEFAULT');
  populateSettingsForm(bmsCfg);
  drawAllCharts();

  if (!('serial' in navigator)) {
    showBanner(
      'warn',
      'Browser ini belum mendukung Web Serial API. Buka aplikasi ini menggunakan Google Chrome atau Microsoft Edge untuk menghubungkan ESP32-S3 via USB (atau gunakan tombol Simulasi).'
    );
  }

  // Navigasi histori perintah console (Panah Atas/Bawah)
  const inp = document.getElementById('consoleInput');
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp' && cmdHistory.length > 0) {
      e.preventDefault();
      cmdHistIdx = Math.min(cmdHistIdx + 1, cmdHistory.length - 1);
      inp.value = cmdHistory[cmdHistory.length - 1 - cmdHistIdx];
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      cmdHistIdx = Math.max(cmdHistIdx - 1, -1);
      inp.value = cmdHistIdx === -1 ? '' : cmdHistory[cmdHistory.length - 1 - cmdHistIdx];
    }
  });

  window.addEventListener('resize', drawAllCharts);
  appendConsole('sys', 'Aplikasi BMS BRONE V2 siap. Colokkan ESP32-S3 SuperMini lalu klik "Hubungkan ESP32".');
});

// ============================================================================
// WEB SERIAL CONNECTION (USB ESP32-S3 SUPERMINI)
// ============================================================================
async function toggleSerialConnection() {
  if (port) {
    await disconnectSerial();
  } else {
    await connectSerial();
  }
}

async function connectSerial() {
  if (!('serial' in navigator)) {
    alert('Web Serial API tidak tersedia di browser ini. Gunakan Google Chrome atau Microsoft Edge.');
    return;
  }

  if (demoMode) stopDemoMode();

  try {
    const baudRate = parseInt(document.getElementById('baudSelect').value, 10) || 115200;
    port = await navigator.serial.requestPort();
    await port.open({ baudRate });

    const textEncoder = new TextEncoderStream();
    textEncoder.readable.pipeTo(port.writable).catch(() => {});
    writer = textEncoder.writable.getWriter();

    const textDecoder = new TextDecoderStream();
    port.readable.pipeTo(textDecoder.writable).catch(() => {});
    reader = textDecoder.readable.getReader();

    readLoopActive = true;
    setConnUI('online', 'TERHUBUNG (USB)');
    document.getElementById('btnConnect').textContent = 'Putuskan';
    document.getElementById('btnConnect').classList.replace('btn-primary', 'btn-danger');
    appendConsole('sys', `Terhubung ke ESP32-S3 @ ${baudRate} baud. Mengaktifkan stream JSON & sinkronisasi konfigurasi...`);

    readSerialLoop();

    // Otomatis aktifkan output JSON & minta konfigurasi saat ini
    setTimeout(() => sendRaw('mode json'), 250);
    setTimeout(() => sendRaw('stream on'), 420);
    setTimeout(() => sendRaw('getcfg'), 600);
  } catch (err) {
    appendConsole('err', `Gagal menghubungkan Serial: ${err.message}`);
    port = null;
  }
}

async function disconnectSerial() {
  readLoopActive = false;
  try {
    if (writer) {
      await sendRaw('mode table');
      writer.releaseLock();
      writer = null;
    }
  } catch (_) {}
  try {
    if (reader) {
      await reader.cancel();
      reader.releaseLock();
      reader = null;
    }
  } catch (_) {}
  try {
    if (port) {
      await port.close();
      port = null;
    }
  } catch (_) {}

  setConnUI('offline', 'TERPUTUS');
  document.getElementById('btnConnect').textContent = 'Hubungkan ESP32';
  document.getElementById('btnConnect').classList.replace('btn-danger', 'btn-primary');
  appendConsole('sys', 'Koneksi USB Serial diputuskan.');
}

async function readSerialLoop() {
  while (readLoopActive && reader) {
    try {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        rxBuffer += value;
        const lines = rxBuffer.split(/\r?\n/);
        rxBuffer = lines.pop() || '';
        for (const line of lines) {
          handleIncomingLine(line.trim());
        }
      }
    } catch (err) {
      if (readLoopActive) {
        appendConsole('err', `Koneksi Serial terputus: ${err.message}`);
        await disconnectSerial();
      }
      break;
    }
  }
}

async function sendRaw(cmd) {
  if (demoMode) {
    handleDemoCommand(cmd);
    return;
  }
  if (!writer) {
    appendConsole('err', `Tidak terhubung ke ESP32. Perintah '${cmd}' dibatalkan.`);
    return;
  }
  try {
    await writer.write(cmd + '\n');
    appendConsole('tx', `> ${cmd}`);
  } catch (err) {
    appendConsole('err', `Gagal mengirim '${cmd}': ${err.message}`);
  }
}

function sendCmd(cmd) {
  sendRaw(cmd);
}

// ============================================================================
// PARSING DATA MASUK (TELEMETRI JSON, CONFIG JSON, DAN LOG TEKS)
// ============================================================================
function handleIncomingLine(line) {
  if (!line) return;

  if (line.startsWith('{') && line.endsWith('}')) {
    try {
      const obj = JSON.parse(line);
      if (obj.cfg) {
        bmsCfg = { ...bmsCfg, ...obj.cfg };
        populateSettingsForm(bmsCfg);
        applyControlModeUI(bmsCfg.ctrl_mode || 'DEFAULT');
        appendConsole('sys', `Konfigurasi tersinkronkan (Mode: ${bmsCfg.ctrl_mode}).`);
        return;
      }
      if (typeof obj.ms !== 'undefined' && obj.ch1_nuc) {
        if (document.getElementById('chkShowRawJson').checked) {
          appendConsole('rx', line);
        }
        updateDashboard(obj);
        return;
      }
    } catch (_) {
      // Bukan JSON valid -> tampilkan sebagai log biasa
    }
  }

  appendConsole('rx', line);
}

// ============================================================================
// MODE DEFAULT (OTOMATIS BMS) vs MODE MANUAL (USER)
// ============================================================================
function switchControlMode(targetMode) {
  if (targetMode === 'DEFAULT') {
    applyControlModeUI('DEFAULT');
    if (port || demoMode) sendCmd('sysmode default');
  } else {
    applyControlModeUI('MANUAL');
    if (port || demoMode) sendCmd('sysmode manual');
  }
}

function applyControlModeUI(mode) {
  controlMode = mode === 'MANUAL' ? 'MANUAL' : 'DEFAULT';
  const isManual = controlMode === 'MANUAL';

  const btnDef = document.getElementById('btnModeDefault');
  const btnMan = document.getElementById('btnModeManual');
  btnDef.classList.toggle('active-default', !isManual);
  btnMan.classList.toggle('active-manual', isManual);

  document.querySelectorAll('.manual-only').forEach((el) => {
    el.disabled = !isManual;
  });
  document.querySelectorAll('.manual-input').forEach((el) => {
    el.disabled = !isManual;
  });

  const lockBadge = document.getElementById('mosfetLockBadge');
  if (lockBadge) {
    lockBadge.textContent = isManual ? 'KONTROL MANUAL AKTIF' : 'TERKUNCI (MODE DEFAULT)';
    lockBadge.classList.toggle('unlocked', isManual);
  }

  const hint = document.getElementById('tabModeHint');
  if (hint) {
    hint.innerHTML = isManual
      ? '<strong style="color:#fcd34d">Mode Manual aktif</strong> — seluruh saklar MOSFET, proteksi &amp; parameter dapat diatur.'
      : 'Mode Default aktif — pindah ke <strong>Mode Manual</strong> untuk mengubah kontrol &amp; parameter.';
  }
}

// ============================================================================
// UPDATE DASHBOARD TELEMETRI REAL-TIME
// ============================================================================
function updateDashboard(d) {
  lastTelemetry = d;

  // Sinkronkan mode kontrol bila berbeda
  if (d.ctrl && d.ctrl !== controlMode) {
    applyControlModeUI(d.ctrl);
  }

  // --- CH1 (4S / PSU 19V) ---
  setText('ch1Volt', d.ch1_nuc.v.toFixed(3));
  setText('ch1VoltRaw', (d.ch1_nuc.v_raw ?? d.ch1_nuc.v).toFixed(3));
  setText('ch1Curr', d.ch1_nuc.i.toFixed(3));
  setText('ch1Shunt', d.ch1_nuc.shunt_mv.toFixed(2));
  setText('ch1Pow', `${d.ch1_nuc.p.toFixed(2)} W`);
  setText('ch1Mah', `${d.ch1_nuc.mah.toFixed(1)} mAh`);
  setText('ch1Soc', d.ch1_nuc.src === 'PSU_19V' ? 'PSU' : `${d.ch1_nuc.soc.toFixed(1)}%`);
  setText('ch1Dod', d.ch1_nuc.src === 'PSU_19V' ? '0.0%' : `${d.ch1_nuc.dod.toFixed(1)}%`);
  updateDodBar('ch1DodBar', d.ch1_nuc.src === 'BAT_4S' ? d.ch1_nuc.dod : 0);
  updateSourceBadge('src4sBadge', d.ch1_nuc.src, '19V');

  const swNuc = !!d.sw.nuc;
  setSwText('ch1SwTxt', swNuc ? 'ON' : 'OFF', swNuc);

  // --- CH2 (3S MCU / PSU 15V) ---
  setText('ch2Volt', d.ch2_mcu.v.toFixed(3));
  setText('ch2VoltRaw', (d.ch2_mcu.v_raw ?? d.ch2_mcu.v).toFixed(3));
  setText('ch2Curr', d.ch2_mcu.i.toFixed(3));
  setText('ch2Shunt', d.ch2_mcu.shunt_mv.toFixed(2));
  setText('ch2Pow', `${d.ch2_mcu.p.toFixed(2)} W`);
  setText('ch2Mah', `${d.ch2_mcu.mah.toFixed(1)} mAh`);
  setText('ch2Soc', d.ch2_mcu.src === 'PSU_15V' ? 'PSU' : `${d.ch2_mcu.soc.toFixed(1)}%`);
  setText('ch2Dod', d.ch2_mcu.src === 'PSU_15V' ? '0.0%' : `${d.ch2_mcu.dod.toFixed(1)}%`);
  updateDodBar('ch2DodBar', d.ch2_mcu.src === 'BAT_3S' ? d.ch2_mcu.dod : 0);
  updateSourceBadge('src3sBadge', d.ch2_mcu.src, '15V');
  updateSourceBadge('src3sServoBadge', d.ch2_mcu.src, '15V');

  const swJet = !!d.sw.jet;
  const swOcr = !!d.sw.ocr;
  const swSrv = !!d.sw.srv;
  setSwText('ch2SwTxt', `${swJet ? 'ON' : 'OFF'} / ${swOcr ? 'ON' : 'OFF'}`, swJet || swOcr);

  // --- CH3 (3S SERVO) ---
  setText('ch3Volt', d.ch3_srv.v.toFixed(3));
  setText('ch3VoltRaw', (d.ch3_srv.v_raw ?? d.ch3_srv.v).toFixed(3));
  setText('ch3Curr', d.ch3_srv.i.toFixed(3));
  setText('ch3Shunt', d.ch3_srv.shunt_mv.toFixed(2));
  setText('ch3Pow', `${d.ch3_srv.p.toFixed(2)} W`);
  setText('ch3Mah', `${d.ch3_srv.mah.toFixed(1)} mAh`);
  setSwText('ch3SwTxt', swSrv ? 'ON' : 'OFF', swSrv);

  const srvPct = Math.min(100, Math.max(0, (Math.abs(d.ch3_srv.i) / 15.0) * 100));
  setText('ch3LoadPct', `${srvPct.toFixed(0)}%`);
  document.getElementById('ch3LoadBar').style.width = `${srvPct}%`;

  // --- LEDs di Tab Kontrol ---
  updateLed('ledNuc', swNuc);
  updateLed('ledJet', swJet);
  updateLed('ledOcr', swOcr);
  updateLed('ledSrv', swSrv);

  // --- Kesehatan Sistem ---
  setText('sysTotalW', `${d.total_w.toFixed(2)} W`);

  const pvEl = document.getElementById('sysPv');
  pvEl.textContent = d.pv ? 'HIGH (OK)' : 'LOW';
  pvEl.className = d.pv ? 'txt-on' : 'txt-warn';

  const t0 = d.temp_c?.[0];
  const t1 = d.temp_c?.[1];
  setText('sysTemp1', t0 > -100 ? `${t0.toFixed(2)} °C` : 'N/A');
  setText('sysTemp2', t1 > -100 ? `${t1.toFixed(2)} °C` : 'N/A');

  const protEl = document.getElementById('sysProt');
  protEl.textContent = d.prot ? 'ON (AKTIF)' : 'OFF (BYPASS)';
  protEl.className = d.prot ? 'txt-on' : 'txt-warn';

  const buzzPatIdx = d.buzz?.pat ?? 0;
  const buzzName = BUZZ_PAT_NAMES[buzzPatIdx] || `PAT_${buzzPatIdx}`;
  const buzzMute = !!d.buzz?.mute;
  const buzzModeStr = d.buzz?.passive ? 'Passive' : 'Active';
  setText('sysBuzz', buzzMute ? `MUTE (${buzzModeStr})` : `${buzzName}`);
  const buzzPatEl = document.getElementById('buzzPatLabel');
  buzzPatEl.textContent = buzzMute ? 'MUTED' : buzzName;
  buzzPatEl.className = `mini-badge ${buzzPatIdx >= 5 ? 'crit' : buzzPatIdx > 0 ? 'warn' : 'ok'}`;

  // System State Badge
  const stBadge = document.getElementById('sysStateBadge');
  if (d.fault > 0) {
    stBadge.textContent = 'FAULT';
    stBadge.className = 'src-badge src-crit';
  } else if (d.state === 'PRE_CHECK') {
    const remS = ((d.pre_rem_ms || 0) / 1000).toFixed(1);
    stBadge.textContent = `PRE-CHECK ${remS}s`;
    stBadge.className = 'src-badge src-warn';
  } else {
    stBadge.textContent = 'RUNNING';
    stBadge.className = 'src-badge src-bat';
  }

  // Warning & Fault Badges
  const activeWarns = decodeBitmask(d.warn || 0, WARN_BITS);
  const activeFaults = decodeBitmask(d.fault || 0, FAULT_BITS);
  renderBadges('warnBadges', activeWarns, 'warn');
  renderBadges('faultBadges', activeFaults, 'crit');

  // Top Alert Banner (Pre-Check / Fault / Wait Reconnect)
  const wait4s = d.wait_rec?.[0] === 1;
  const wait3s = d.wait_rec?.[1] === 1;
  if (activeFaults.length > 0) {
    showBanner(
      'danger',
      `⚠ FAULT AKTIF: ${activeFaults.join(' | ')} — MOSFET rail bermasalah dipaksa OFF!`,
      true
    );
  } else if (d.state === 'PRE_CHECK') {
    const remS = ((d.pre_rem_ms || 0) / 1000).toFixed(1);
    showBanner(
      'info',
      `⏳ PRE-START SAFETY CHECK (${remS} detik tersisa): Seluruh MOSFET OFF untuk memeriksa tegangan & potensi short...`
    );
  } else if (wait4s || wait3s) {
    const which = [wait4s ? '4S' : '', wait3s ? '3S' : ''].filter(Boolean).join(' & ');
    showBanner(
      'warn',
      `🔌 Baterai ${which} dicabut setelah DoD 92% — Buzzer dihentikan. Pasang baterai kembali untuk Auto-Reload sistem.`
    );
  } else if ('serial' in navigator) {
    hideBanner();
  }

  // --- Grafik & CSV Logger ---
  if (!chartPaused) {
    pushHistory(history.v1, d.ch1_nuc.v);
    pushHistory(history.v2, d.ch2_mcu.v);
    pushHistory(history.v3, d.ch3_srv.v);
    pushHistory(history.i1, d.ch1_nuc.i);
    pushHistory(history.i2, d.ch2_mcu.i);
    pushHistory(history.i3, d.ch3_srv.i);
    setText('sampleCount', `${history.v1.length} sampel`);
    drawAllCharts();
  }

  if (csvRecording) {
    csvRows.push([
      new Date().toISOString(),
      d.ms, d.state, d.ctrl || controlMode,
      d.ch1_nuc.src, d.ch1_nuc.v.toFixed(3), d.ch1_nuc.i.toFixed(3), d.ch1_nuc.p.toFixed(2), d.ch1_nuc.dod.toFixed(1),
      d.ch2_mcu.src, d.ch2_mcu.v.toFixed(3), d.ch2_mcu.i.toFixed(3), d.ch2_mcu.p.toFixed(2), d.ch2_mcu.dod.toFixed(1),
      d.ch3_srv.v.toFixed(3), d.ch3_srv.i.toFixed(3), d.ch3_srv.p.toFixed(2),
      d.total_w.toFixed(2),
      (t0 ?? -127).toFixed(2), (t1 ?? -127).toFixed(2),
      d.pv, d.sw.nuc, d.sw.jet, d.sw.ocr, d.sw.srv, d.warn, d.fault
    ].join(','));
  }
}

// ============================================================================
// PENGATURAN & KALIBRASI (SYNC & SEND)
// ============================================================================
function populateSettingsForm(c) {
  setVal('cfgPreMs', c.pre_ms);
  setVal('cfgPreShort', Number(c.pre_short_a).toFixed(2));
  setVal('cfgDod1', Number(c.dod1).toFixed(1));
  setVal('cfgDod2', Number(c.dod2).toFixed(1));
  setVal('cfgDodCut', Number(c.dod_cut).toFixed(1));
  setVal('cfgOcp1', Number(c.ocp1).toFixed(2));
  setVal('cfgOcp2', Number(c.ocp2).toFixed(2));
  setVal('cfgOcp3', Number(c.ocp3).toFixed(2));
  setVal('cfgOvp4s', Number(c.ovp4s).toFixed(2));
  setVal('cfgOvp3s', Number(c.ovp3s).toFixed(2));
  setVal('cfgPsu4s', Number(c.psu4s_min).toFixed(2));
  setVal('cfgPsu3s', Number(c.psu3s_min).toFixed(2));
  setVal('cfgTempWarn', Number(c.temp_warn).toFixed(1));
  setVal('cfgTempCut', Number(c.temp_cut).toFixed(1));
  setVal('cfgVoff1', Number(c.voff1).toFixed(4));
  setVal('cfgVoff2', Number(c.voff2).toFixed(4));
  setVal('cfgVoff3', Number(c.voff3).toFixed(4));
  setVal('cfgIgain1', Number(c.igain1).toFixed(3));
  setVal('cfgIgain2', Number(c.igain2).toFixed(3));
  setVal('cfgIgain3', Number(c.igain3).toFixed(3));
  if (c.shunt_mohm) setText('shuntInfo', `${Number(c.shunt_mohm).toFixed(4)} mΩ`);
}

async function applyAllSettings() {
  if (controlMode !== 'MANUAL') {
    alert('Aktifkan Mode Manual terlebih dahulu untuk mengubah parameter.');
    return;
  }
  const pairs = [
    ['pre_ms', getVal('cfgPreMs')],
    ['pre_short_a', getVal('cfgPreShort')],
    ['dod1', getVal('cfgDod1')],
    ['dod2', getVal('cfgDod2')],
    ['dod_cut', getVal('cfgDodCut')],
    ['ocp1', getVal('cfgOcp1')],
    ['ocp2', getVal('cfgOcp2')],
    ['ocp3', getVal('cfgOcp3')],
    ['ovp4s', getVal('cfgOvp4s')],
    ['ovp3s', getVal('cfgOvp3s')],
    ['psu4s_min', getVal('cfgPsu4s')],
    ['psu3s_min', getVal('cfgPsu3s')],
    ['temp_warn', getVal('cfgTempWarn')],
    ['temp_cut', getVal('cfgTempCut')],
  ];
  for (const [k, v] of pairs) {
    if (v !== '' && !isNaN(Number(v))) {
      await sendRaw(`set ${k} ${v}`);
      await sleep(45);
    }
  }
  appendConsole('sys', 'Seluruh parameter proteksi telah dikirim ke ESP32. Klik "Simpan ke Flash NVS" bila ingin permanen.');
}

async function applyCalibrationInputs() {
  if (controlMode !== 'MANUAL') {
    alert('Aktifkan Mode Manual terlebih dahulu untuk mengubah tuning kalibrasi.');
    return;
  }
  const pairs = [
    ['voff1', getVal('cfgVoff1')],
    ['voff2', getVal('cfgVoff2')],
    ['voff3', getVal('cfgVoff3')],
    ['igain1', getVal('cfgIgain1')],
    ['igain2', getVal('cfgIgain2')],
    ['igain3', getVal('cfgIgain3')],
  ];
  for (const [k, v] of pairs) {
    if (v !== '' && !isNaN(Number(v))) {
      await sendRaw(`set ${k} ${v}`);
      await sleep(45);
    }
  }
}

function calibrateVoltage(target, inputId) {
  const val = parseFloat(getVal(inputId));
  if (isNaN(val) || val < 3 || val > 26) {
    alert('Masukkan tegangan referensi multimeter yang valid (mis. 16.635 untuk 4S atau 11.777 untuk 3S).');
    return;
  }
  sendCmd(`calv ${target} ${val.toFixed(3)}`);
}

function confirmFactoryReset() {
  if (confirm('Kembalikan seluruh pengaturan & kalibrasi ke Default Pabrik (config.h)?')) {
    sendCmd('loaddef');
  }
}

// ============================================================================
// GRAFIK CANVAS REAL-TIME (ZERO DEPENDENCY, CRISP HIDPI)
// ============================================================================
function drawAllCharts() {
  drawLineChart('voltCanvas', [
    { data: history.v1, color: '#38bdf8' },
    { data: history.v2, color: '#22c55e' },
    { data: history.v3, color: '#f59e0b' },
  ], 'V', 0, 22);

  drawLineChart('currCanvas', [
    { data: history.i1, color: '#38bdf8' },
    { data: history.i2, color: '#22c55e' },
    { data: history.i3, color: '#f59e0b' },
  ], 'A', 0, null);
}

function drawLineChart(canvasId, series, unit, minFloor, fixedMax) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  if (rect.width === 0) return;

  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);

  const W = rect.width;
  const H = rect.height;
  const padL = 44, padR = 12, padT = 12, padB = 20;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  ctx.clearRect(0, 0, W, H);

  // Tentukan skala Y otomatis atau tetap
  let maxV = fixedMax || 2.0;
  if (!fixedMax) {
    let peak = 1.0;
    for (const s of series) {
      for (const v of s.data) if (v > peak) peak = v;
    }
    maxV = Math.ceil(peak * 1.25 * 2) / 2;
  }
  const minV = minFloor ?? 0;

  // Grid horizontal & label Y
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
  ctx.lineWidth = 1;
  ctx.fillStyle = '#8b9bb8';
  ctx.font = '11px Consolas, monospace';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';

  const gridLines = 4;
  for (let g = 0; g <= gridLines; g++) {
    const y = padT + (plotH * g) / gridLines;
    const val = maxV - ((maxV - minV) * g) / gridLines;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(W - padR, y);
    ctx.stroke();
    ctx.fillText(`${val.toFixed(1)}${unit}`, padL - 6, y);
  }

  // Plot setiap seri
  for (const s of series) {
    if (s.data.length < 2) continue;
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    s.data.forEach((v, idx) => {
      const x = padL + (idx / (MAX_POINTS - 1)) * plotW;
      const clamped = Math.max(minV, Math.min(maxV, v));
      const y = padT + plotH - ((clamped - minV) / (maxV - minV)) * plotH;
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }
}

function toggleChartPause() {
  chartPaused = !chartPaused;
  document.getElementById('btnPauseChart').textContent = chartPaused ? '▶ Lanjut Grafik' : 'Jeda Grafik';
}

function clearCharts() {
  history.v1.length = history.v2.length = history.v3.length = 0;
  history.i1.length = history.i2.length = history.i3.length = 0;
  setText('sampleCount', '0 sampel');
  drawAllCharts();
}

function toggleCsvRecording() {
  const btn = document.getElementById('btnRecordCsv');
  if (!csvRecording) {
    csvRows = [
      'timestamp,uptime_ms,state,ctrl_mode,src_4s,ch1_v,ch1_i,ch1_w,dod_4s,src_3s,ch2_v,ch2_i,ch2_w,dod_3s,ch3_v,ch3_i,ch3_w,total_w,temp1_c,temp2_c,pv,sw_nuc,sw_jet,sw_ocr,sw_srv,warn_mask,fault_mask'
    ];
    csvRecording = true;
    btn.textContent = '⏹ Stop & Unduh CSV';
    btn.classList.add('btn-recording');
    appendConsole('sys', 'Perekaman CSV dimulai...');
  } else {
    csvRecording = false;
    btn.textContent = '● Rekam CSV';
    btn.classList.remove('btn-recording');
    if (csvRows.length > 1) {
      const blob = new Blob([csvRows.join('\n')], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `BMS_BRONE_log_${new Date().toISOString().replace(/[:.]/g, '-')}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      appendConsole('sys', `File CSV diunduh (${csvRows.length - 1} baris data).`);
    }
  }
}

// ============================================================================
// MODE SIMULASI OFFLINE (UNTUK PREVIEW & UJI UI TANPA ESP32)
// ============================================================================
let simState = {
  sw: { nuc: 1, jet: 1, ocr: 1, srv: 1 },
  prot: 1,
  buzzPat: 0,
  buzzMute: 0,
  buzzPassive: 1,
  preMs: 5000,
  fault: 0,
};

function toggleDemoMode() {
  if (demoMode) stopDemoMode();
  else startDemoMode();
}

function startDemoMode() {
  if (port) disconnectSerial();
  demoMode = true;
  demoTick = 0;
  simState.preMs = bmsCfg.pre_ms || 5000;
  simState.fault = 0;
  setConnUI('demo', 'MODE SIMULASI');
  document.getElementById('btnDemo').textContent = 'Stop Simulasi';
  appendConsole('sys', 'Mode Simulasi aktif — menampilkan pre-check 5 detik lalu telemetri virtual.');

  demoTimer = setInterval(() => {
    demoTick++;
    const elapsedMs = demoTick * 500;
    const inPre = elapsedMs < simState.preMs;
    const wave = Math.sin(demoTick * 0.25);

    const v4 = 16.635 + wave * 0.03;
    const v3 = 11.777 + wave * 0.025;
    const i1 = inPre ? 0.02 : (simState.sw.nuc ? 1.85 + Math.abs(wave) * 0.45 : 0.01);
    const i2 = inPre ? 0.02 : ((simState.sw.jet || simState.sw.ocr) ? 1.40 + Math.abs(wave) * 0.35 : 0.01);
    const i3 = inPre ? 0.01 : (simState.sw.srv ? 2.60 + Math.abs(Math.cos(demoTick * 0.3)) * 1.4 : 0.01);

    updateDashboard({
      ms: elapsedMs,
      state: inPre ? 'PRE_CHECK' : 'RUNNING',
      pre_rem_ms: inPre ? Math.max(0, simState.preMs - elapsedMs) : 0,
      ctrl: controlMode,
      ch1_nuc: { src: 'BAT_4S', v: v4, v_raw: v4 - bmsCfg.voff1, i: i1, p: v4 * i1, shunt_mv: i1 * 9.09, mah: demoTick * 0.25, soc: 97.0, dod: 3.0 },
      ch2_mcu: { src: 'BAT_3S', v: v3, v_raw: v3 - bmsCfg.voff2, i: i2, p: v3 * i2, shunt_mv: i2 * 9.09, mah: demoTick * 0.19, soc: 66.2, dod: 33.8 },
      ch3_srv: { v: v3, v_raw: v3 - bmsCfg.voff3, i: i3, p: v3 * i3, shunt_mv: i3 * 9.09, mah: demoTick * 0.36 },
      total_w: v4 * i1 + v3 * (i2 + i3),
      temp_c: [34.2 + wave * 0.3, 35.8 + wave * 0.4],
      pv: 1,
      sw: inPre ? { nuc: 0, jet: 0, ocr: 0, srv: 0 } : { ...simState.sw },
      buzz: { pat: simState.buzzPat, mute: simState.buzzMute, passive: simState.buzzPassive },
      wait_rec: [0, 0],
      prot: simState.prot,
      warn: 0,
      fault: simState.fault,
    });
  }, 500);
}

function stopDemoMode() {
  demoMode = false;
  if (demoTimer) clearInterval(demoTimer);
  demoTimer = null;
  setConnUI('offline', 'TERPUTUS');
  document.getElementById('btnDemo').textContent = 'Simulasi';
  hideBanner();
  appendConsole('sys', 'Mode Simulasi dihentikan.');
}

function handleDemoCommand(cmd) {
  appendConsole('tx', `> [SIM] ${cmd}`);
  const c = cmd.trim().toLowerCase();
  if (c === 'sysmode default') { applyControlModeUI('DEFAULT'); simState.prot = 1; }
  else if (c === 'sysmode manual') { applyControlModeUI('MANUAL'); }
  else if (c === 'nuc on') simState.sw.nuc = 1;
  else if (c === 'nuc off') simState.sw.nuc = 0;
  else if (c === 'jetson on') simState.sw.jet = 1;
  else if (c === 'jetson off') simState.sw.jet = 0;
  else if (c === 'opencr on') simState.sw.ocr = 1;
  else if (c === 'opencr off') simState.sw.ocr = 0;
  else if (c === 'servo on') simState.sw.srv = 1;
  else if (c === 'servo off') simState.sw.srv = 0;
  else if (c === 'all on') simState.sw = { nuc: 1, jet: 1, ocr: 1, srv: 1 };
  else if (c === 'all off') simState.sw = { nuc: 0, jet: 0, ocr: 0, srv: 0 };
  else if (c === 'prot on') simState.prot = 1;
  else if (c === 'prot off') simState.prot = 0;
  else if (c === 'mute') simState.buzzMute = 1;
  else if (c === 'unmute') simState.buzzMute = 0;
  else if (c === 'buzz passive') simState.buzzPassive = 1;
  else if (c === 'buzz active') simState.buzzPassive = 0;
  else if (c === 'testbuzz 4s75') simState.buzzPat = 1;
  else if (c === 'testbuzz 4s85') simState.buzzPat = 2;
  else if (c === 'testbuzz 3s75') simState.buzzPat = 3;
  else if (c === 'testbuzz 3s85') simState.buzzPat = 4;
  else if (c === 'testbuzz nokia') simState.buzzPat = 5;
  else if (c === 'testbuzz off') simState.buzzPat = 0;
  else if (c === 'reload') { demoTick = 0; simState.fault = 0; }
  else if (c === 'reset') simState.fault = 0;
  appendConsole('rx', `[SIM-OK] ${cmd}`);
}

// ============================================================================
// UI HELPERS & CONSOLE
// ============================================================================
function openTab(tabId) {
  document.querySelectorAll('.tab-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tabId);
  });
  document.querySelectorAll('.tab-pane').forEach((p) => {
    p.classList.toggle('active', p.id === tabId);
  });
}

function handleManualConsoleSubmit(e) {
  e.preventDefault();
  const inp = document.getElementById('consoleInput');
  const cmd = inp.value.trim();
  if (!cmd) return;
  cmdHistory.push(cmd);
  if (cmdHistory.length > 50) cmdHistory.shift();
  cmdHistIdx = -1;
  sendCmd(cmd);
  inp.value = '';
}

function appendConsole(type, msg) {
  const out = document.getElementById('consoleOutput');
  if (!out) return;
  const ts = new Date().toLocaleTimeString('id-ID', { hour12: false });
  const div = document.createElement('div');
  div.className = `log-line log-${type}`;
  div.innerHTML = `<span class="log-ts">[${ts}]</span>${escapeHtml(msg)}`;
  out.appendChild(div);
  while (out.children.length > 400) out.removeChild(out.firstChild);
  if (document.getElementById('chkAutoScroll').checked) {
    out.scrollTop = out.scrollHeight;
  }
}

function clearConsole() {
  document.getElementById('consoleOutput').innerHTML = '';
}

function setConnUI(cls, label) {
  const pill = document.getElementById('connPill');
  pill.className = `status-pill pill-${cls}`;
  document.getElementById('connLabel').textContent = label;
}

function showBanner(level, message, withActions = false) {
  const el = document.getElementById('alertBanner');
  el.className = `alert-banner ${level}`;
  el.innerHTML = `<span>${escapeHtml(message)}</span>` + (withActions
    ? `<div class="quick-bar"><button class="btn btn-sm btn-outline" onclick="sendCmd('reset')">Reset Fault</button><button class="btn btn-sm btn-warn" onclick="sendCmd('reload')">Reload 5s</button></div>`
    : '');
}

function hideBanner() {
  document.getElementById('alertBanner').classList.add('hidden');
}

function updateSourceBadge(elId, src, psuVoltLabel) {
  const el = document.getElementById(elId);
  if (!el) return;
  if (src === 'PSU_19V' || src === 'PSU_15V') {
    el.textContent = `⚡ POWER SUPPLY ${psuVoltLabel}`;
    el.className = 'src-badge src-psu';
  } else if (src === 'BAT_4S') {
    el.textContent = '🔋 BATERAI Li-ion 4S';
    el.className = 'src-badge src-bat';
  } else if (src === 'BAT_3S') {
    el.textContent = '🔋 BATERAI LiPo 3S';
    el.className = 'src-badge src-bat';
  } else {
    el.textContent = 'OFFLINE';
    el.className = 'src-badge src-offline';
  }
}

function updateDodBar(elId, dodPct) {
  const el = document.getElementById(elId);
  if (!el) return;
  const clamped = Math.max(0, Math.min(100, dodPct));
  el.style.width = `${clamped}%`;
  el.className = 'progress-fill' + (clamped >= 92 ? ' fill-crit' : clamped >= 75 ? ' fill-warn' : '');
}

function updateLed(elId, isOn) {
  const el = document.getElementById(elId);
  if (!el) return;
  el.textContent = isOn ? 'ON' : 'OFF';
  el.className = `led ${isOn ? 'on' : 'off'}`;
}

function setSwText(elId, txt, isOn) {
  const el = document.getElementById(elId);
  if (!el) return;
  el.textContent = txt;
  el.className = isOn ? 'txt-on' : 'txt-off';
}

function decodeBitmask(mask, table) {
  const out = [];
  for (const [bit, label] of table) {
    if ((mask & (1 << bit)) !== 0) out.push(label);
  }
  return out;
}

function renderBadges(containerId, items, cls) {
  const el = document.getElementById(containerId);
  if (!el) return;
  if (items.length === 0) {
    el.innerHTML = '<span class="mini-badge ok">NONE</span>';
  } else {
    el.innerHTML = items.map((t) => `<span class="mini-badge ${cls}">${escapeHtml(t)}</span>`).join('');
  }
}

function pushHistory(arr, val) {
  arr.push(val);
  if (arr.length > MAX_POINTS) arr.shift();
}

function setText(id, val) {
  const el = document.getElementById(id);
  if (el) el.textContent = val;
}
function setVal(id, val) {
  const el = document.getElementById(id);
  if (el) el.value = val;
}
function getVal(id) {
  const el = document.getElementById(id);
  return el ? el.value : '';
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
