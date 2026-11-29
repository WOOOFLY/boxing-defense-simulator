import { reactionLead, CONNECTIONS, chooseCombo, measurePose, calibrate, classifyPose, detectParry, choosePunch, scoreTrial, punchInterval, comboInterval } from './defense.js';
import { Opponent } from './opponent.js';

const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map(el => [el.id, el]));
const opponent = new Opponent(ui.opponentCanvas);
const poseCtx = ui.poseCanvas.getContext('2d');
const settings = { frequency: 35, reactionSpeed: 1 };
const CALIBRATION_HOLD_SECONDS = 5;
const TRAINING_PREP_SECONDS = 3;
let state = 'idle', stream = null, worker = null, workerReady = false, workerBusy = false, generation = 0;
let baseline = null, calibrationSamples = [], calibrationStarted = 0, lastCalibrationPose = 0, latestPose = null, latestFrame = 0, lastValidPose = 0;
let lastCapture = 0, lastVideoTime = -1, features = { valid: false, actions: [], neutral: false }, samples = [];
let trial = null, visualTrial = null, lastResult = null, countdownUntil = 0, nextPunchAt = 0;
let badTrackingSince = 0, loadingStarted = 0, initTimer = null, lastFpsAt = 0, fpsFrames = 0;
let combo = null;

function status(title, detail) {
  ui.calibrationTitle.textContent = title;
  ui.calibrationDetail.textContent = detail;
}
function calibrationProgress(value) {
  const percent = Math.round(Math.max(0, Math.min(100, value)));
  ui.calibrationProgress.style.width = `${percent}%`;
  ui.calibrationPercent.textContent = `${percent}%`;
}
function showPage(calibration) {
  ui.calibrationPage.hidden = !calibration;
  ui.trainingPage.hidden = calibration;
  const mount = calibration ? ui.calibrationCameraMount : ui.trainingCameraMount;
  if (ui.cameraCard.parentElement !== mount) mount.append(ui.cameraCard);
  ui.cameraCard.hidden = false;
}
function primary(label, disabled = false) {
  ui.primaryButton.textContent = label;
  ui.primaryButton.disabled = disabled;
}
function setState(next) {
  state = next;
  showPage(['idle', 'loading', 'calibrating', 'ready'].includes(next));
  ui.arena.dataset.state = next;
  ui.calibrationAction.hidden = next !== 'idle' && next !== 'ready';
  ui.calibrationAction.textContent = next === 'ready' ? '进入防守训练 →' : '重新开启摄像头 →';
  ui.recalibrateButton.hidden = !stream || next === 'loading';
  ui.recalibrateButton.disabled = next === 'calibrating';
  if (next === 'idle') primary('开启摄像头 ↗');
  if (next === 'loading') primary('正在连接…', true);
  if (next === 'calibrating') primary('校准中…', true);
  if (next === 'ready') primary('开始训练 →');
  if (next === 'countdown') primary('准备开始…', true);
  if (next === 'running') primary('暂停训练');
  if (next === 'paused') primary('开始训练');
  if (next === 'finished') primary('再次开始训练 →');
}
function hideTrial() { trial = null; visualTrial = null; lastResult = null; combo = null; ui.attackLabel.hidden = true; ui.comboBadge.hidden = true; }
function clearCamera() {
  generation++;
  clearTimeout(initTimer);
  worker?.terminate(); worker = null; workerReady = false; workerBusy = false;
  if (stream) { stream.getTracks().forEach(track => track.stop()); stream = null; }
  ui.video.srcObject = null;
  ui.cameraPlaceholder.hidden = false;
  ui.cameraDot.classList.remove('active');
  ui.cameraFps.textContent = 'CAM OFF';
  ui.recalibrateButton.hidden = true;
  poseCtx.clearRect(0, 0, ui.poseCanvas.width, ui.poseCanvas.height);
  baseline = null; latestPose = null; latestFrame = 0; lastValidPose = 0; samples = [];
  features = { valid: false, actions: [], neutral: false };
}
function cameraError(message) {
  hideTrial(); clearCamera(); ui.countdown.hidden = true; calibrationProgress(0); setState('idle');
  status('摄像头暂时无法使用', message);
}
async function connectCamera() {
  clearCamera(); calibrationProgress(0); setState('loading');
  status('正在启动摄像头', '如浏览器请求权限，请允许摄像头访问');
  loadingStarted = performance.now();
  const token = generation;
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('请通过 HTTPS 或本机 localhost 打开网页');
    const camera = await navigator.mediaDevices.getUserMedia({ audio: false, video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user', frameRate: { ideal: 30, max: 30 } } });
    if (token !== generation) { camera.getTracks().forEach(track => track.stop()); return; }
    stream = camera; ui.video.srcObject = camera; await ui.video.play();
    if (token !== generation) return;
    ui.cameraPlaceholder.hidden = true; ui.cameraDot.classList.add('active');
    status('摄像头已连接，正在载入识别模型', '首次加载可能需要几秒钟，请保持上半身入镜');
    camera.getVideoTracks()[0].addEventListener('ended', () => { if (token === generation) cameraError('摄像头已断开，请重新连接'); });
    worker = new Worker(new URL('./pose-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      if (token !== generation) return;
      if (data.type === 'ready') { clearTimeout(initTimer); workerReady = true; startCalibration(); }
      if (data.type === 'pose') { workerBusy = false; onPose(data); }
      if (data.type === 'error') cameraError(data.message + '。请尝试最新版 Chrome 或 Edge。');
    };
    worker.onerror = () => { if (token === generation) cameraError('动作识别未能启动，请刷新重试或使用最新版 Chrome / Edge'); };
    worker.postMessage({ type: 'init' });
    initTimer = setTimeout(() => { if (token === generation && !workerReady) cameraError('识别模型加载超时，请检查连接后重试'); }, 60000);
  } catch (error) {
    if (token !== generation) return;
    const messages = { NotAllowedError: '摄像头权限未开启，请在地址栏的站点设置中允许访问', NotFoundError: '没有找到摄像头，请连接摄像头后重试', NotReadableError: '摄像头可能被其他应用占用，请关闭占用后重试', AbortError: '摄像头启动被中断，请重试' };
    cameraError(messages[error.name] || error.message);
  }
}
function startCalibration() {
  if (!stream || !workerReady) return;
  hideTrial(); baseline = null; calibrationSamples = []; calibrationStarted = 0; lastCalibrationPose = 0; lastValidPose = 0; samples = [];
  ui.countdown.hidden = true; calibrationProgress(0); setState('calibrating');
  status('保持站姿，双手自然护头', '稳定保持 5 秒，之后进入 3 秒训练倒计时');
}
function onPose(data) {
  const previousFrame = latestFrame, previousFeatures = features;
  latestFrame = data.timestamp; latestPose = data.points; fpsFrames++;
  if (performance.now() - lastFpsAt > 1000) {
    ui.cameraFps.textContent = `${Math.round(fpsFrames * 1000 / (performance.now() - lastFpsAt))} FPS`;
    fpsFrames = 0; lastFpsAt = performance.now();
  }
  const measurement = measurePose(data.points);
  let justCalibrated = false;
  if (state === 'calibrating') {
    if (!measurement) {
      const recentlySeen = lastCalibrationPose && data.timestamp - lastCalibrationPose < 900;
      if (!recentlySeen) { calibrationSamples = []; calibrationStarted = 0; calibrationProgress(0); }
      status(recentlySeen ? '正在重新识别站姿' : '请让头部和双肩入镜', recentlySeen ? '保持当前位置，稍等片刻' : '调整距离和光线，面向摄像头');
    } else {
      if (lastCalibrationPose && data.timestamp - lastCalibrationPose >= 900) { calibrationSamples = []; calibrationStarted = 0; calibrationProgress(0); }
      lastCalibrationPose = data.timestamp;
      if (!calibrationStarted) calibrationStarted = data.timestamp;
      calibrationSamples.push({ ...measurement, time: data.timestamp });
      const remaining = Math.max(0, CALIBRATION_HOLD_SECONDS - (data.timestamp - calibrationStarted) / 1000);
      calibrationProgress((1 - remaining / CALIBRATION_HOLD_SECONDS) * 100);
      status('正在校准你的预备位置', remaining > 0 ? `保持头肩稳定，还需 ${Math.ceil(remaining)} 秒` : '正在确认动作识别，请继续保持');
      if (remaining <= 0 && calibrationSamples.length >= 12) {
        baseline = calibrate(calibrationSamples);
        if (baseline) {
          setState('ready'); status('校准完成，准备自动开始', '再准备 3 秒后开始出拳');
          justCalibrated = true;
        } else {
          calibrationSamples = []; calibrationStarted = 0; calibrationProgress(0);
          status('刚才有些晃动，再保持 5 秒', '自然站稳，头肩保持在预备位置');
        }
      }
    }
  }
  features = classifyPose(data.points, baseline);
  features.actions.push(...detectParry(previousFeatures, features, data.timestamp - previousFrame));
  if (features.valid) lastValidPose = data.timestamp;
  samples.push({ time: data.timestamp, ...features });
  samples = samples.filter(sample => sample.time > data.timestamp - 3000);
  drawPose(data.points);
  if (justCalibrated) startCountdown();
}
function drawPose(points) {
  const rect = ui.poseCanvas.getBoundingClientRect(), d = Math.min(devicePixelRatio || 1, 2);
  if (ui.poseCanvas.width !== Math.round(rect.width * d) || ui.poseCanvas.height !== Math.round(rect.height * d)) {
    ui.poseCanvas.width = Math.round(rect.width * d); ui.poseCanvas.height = Math.round(rect.height * d);
  }
  poseCtx.setTransform(d, 0, 0, d, 0, 0); poseCtx.clearRect(0, 0, rect.width, rect.height);
  if (!points) return;
  const aspect = ui.video.videoWidth / ui.video.videoHeight || 4 / 3;
  const vw = Math.min(rect.width, rect.height * aspect), vh = vw / aspect;
  const ox = (rect.width - vw) / 2, oy = (rect.height - vh) / 2;
  const xy = p => [ox + (1 - p.x) * vw, oy + p.y * vh];
  poseCtx.strokeStyle = '#d0fa63a0'; poseCtx.fillStyle = '#d0fa63'; poseCtx.lineWidth = 1.5;
  for (const [a, b] of CONNECTIONS) {
    if ((points[a]?.visibility ?? 0) < .4 || (points[b]?.visibility ?? 0) < .4) continue;
    poseCtx.beginPath(); poseCtx.moveTo(...xy(points[a])); poseCtx.lineTo(...xy(points[b])); poseCtx.stroke();
  }
  for (const i of [0, 11, 12, 13, 14, 15, 16, 23, 24]) {
    const point = points[i]; if ((point?.visibility ?? 0) < .4) continue;
    poseCtx.beginPath(); poseCtx.arc(...xy(point), 2.2, 0, Math.PI * 2); poseCtx.fill();
  }
  if (baseline) {
    const x = ox + (1 - baseline.noseX) * vw, y = oy + baseline.noseY * vh;
    poseCtx.setLineDash([3, 3]); poseCtx.strokeStyle = '#edf2df80';
    poseCtx.strokeRect(x - baseline.width * vw * .17, y - baseline.width * vh * .17, baseline.width * vw * .34, baseline.width * vh * .34);
    poseCtx.setLineDash([]);
  }
}
async function captureFrame(now) {
  if (!stream || !workerReady || workerBusy || ui.video.readyState < 2 || now - lastCapture < 40 || ui.video.currentTime === lastVideoTime) return;
  workerBusy = true; lastCapture = now; lastVideoTime = ui.video.currentTime;
  const token = generation;
  try {
    const bitmap = await createImageBitmap(ui.video);
    if (token !== generation || !worker) { bitmap.close(); return; }
    worker.postMessage({ type: 'frame', bitmap, timestamp: now }, [bitmap]);
  } catch { if (token === generation) { workerBusy = false; cameraError('浏览器无法读取摄像头画面，请使用最新版 Chrome / Edge'); } }
}

function startCountdown() {
  if (!baseline || !features.valid || performance.now() - latestFrame > 400) {
    status('先回到摄像头画面中', '识别到稳定姿态后，再开始训练'); return;
  }
  hideTrial(); badTrackingSince = 0;
  countdownUntil = performance.now() + TRAINING_PREP_SECONDS * 1000;
  ui.countdown.textContent = String(TRAINING_PREP_SECONDS); ui.countdown.hidden = false;
  setState('countdown'); status('准备训练，保持预备位置', `${TRAINING_PREP_SECONDS} 秒后开始出拳`);
}
function pauseTraining(title = '训练已暂停', detail = '保持上半身入镜，点击继续训练') {
  if (state !== 'running' && state !== 'countdown') return;
  hideTrial(); ui.countdown.hidden = true; setState('paused'); status(title, detail);
}
function launchPunch(now) {
  if (!combo) {
    const pattern = chooseCombo();
    combo = { pattern, index: 0, successes: 0, untracked: 0, startedAt: now,
      baseInterval: punchInterval(settings.frequency), firstSide: Math.random() > .5 ? 'left' : 'right' };
  }
  const step = combo.pattern[combo.index];
  const side = combo.index % 2 ? (combo.firstSide === 'left' ? 'right' : 'left') : combo.firstSide;
  const punch = choosePunch(Math.random, step.kind, step.target, side);
  const interval = comboInterval(settings.frequency);
  const lead = reactionLead(interval, settings.reactionSpeed);
  trial = { ...punch, start: now, impact: now + lead, interval, frequency: settings.frequency };
  visualTrial = trial;
  ui.comboBadge.hidden = false;
  ui.comboBadge.textContent = `组合拳 ${combo.index + 1} / ${combo.pattern.length}`;
  ui.punchName.textContent = punch.title; ui.punchAdvice.textContent = punch.advice;
  ui.attackProgress.style.width = '0%';
  ui.attackLabel.hidden = false;
  status(`组合拳第 ${combo.index + 1} / ${combo.pattern.length} 拳`, punch.advice);
}
function advanceAfterPunch(now, outcome) {
  const completed = trial;
  if (outcome === 'success') combo.successes++;
  if (outcome === 'untracked') combo.untracked++;
  combo.index++;
  if (combo.index < combo.pattern.length) {
    const gap = completed.frequency === settings.frequency ? completed.interval : comboInterval(settings.frequency);
    nextPunchAt = Math.max(completed.start + gap, now + 70);
    status('组合拳继续', `准备第 ${combo.index + 1} / ${combo.pattern.length} 拳`);
  } else {
    nextPunchAt = Math.max(now + 200, combo.startedAt + combo.pattern.length * combo.baseInterval);
    status('组合拳完成', `${combo.successes} / ${combo.pattern.length} 拳防守成功${combo.untracked ? `，${combo.untracked} 拳未计分` : ''}`);
    combo = null;
  }
  trial = null;
}
function resolvePunch(now) {
  const score = scoreTrial(trial, samples);
  ui.attackLabel.hidden = true;
  if (score.outcome === 'untracked') {
    lastResult = null;
    advanceAfterPunch(now, score.outcome);
    return;
  }
  if (score.outcome === 'miss') {
    lastResult = { time: now, success: false };
  } else {
    lastResult = { time: now, success: true };
  }
  advanceAfterPunch(now, score.outcome);
}
function updateFrequency(value) {
  settings.frequency = Math.min(240, Math.max(6, Math.round(Number(value) || 6)));
  ui.frequency.value = String(settings.frequency);
  ui.frequencyValue.value = String(settings.frequency);
  ui.frequencyValue.style.width = `${String(settings.frequency).length + .25}ch`;
  ui.frequency.style.setProperty('--fill', `${(settings.frequency - 6) / 234 * 100}%`);
  updateReactionHint();
  if (state === 'running' && combo) combo.baseInterval = punchInterval(settings.frequency);
  if (state === 'running' && !trial) nextPunchAt = performance.now() + (combo ? comboInterval(settings.frequency) : punchInterval(settings.frequency));
}
function updateReactionHint() {
  const comboLead = reactionLead(comboInterval(settings.frequency, () => .5), settings.reactionSpeed);
  ui.reactionSpeedValue.textContent = `${settings.reactionSpeed} / 5`;
  ui.reactionSpeed.style.setProperty('--fill', `${(settings.reactionSpeed - 1) * 25}%`);
  ui.reactionHint.textContent = `每拳预兆约 ${(comboLead / 1000).toFixed(2)} 秒`;
}
ui.frequency.addEventListener('input', () => updateFrequency(ui.frequency.value));
ui.frequencyValue.addEventListener('change', () => updateFrequency(ui.frequencyValue.value));
ui.reactionSpeed.addEventListener('input', () => {
  settings.reactionSpeed = Number(ui.reactionSpeed.value);
  updateReactionHint();
});
ui.primaryButton.addEventListener('click', () => {
  if (state === 'idle') connectCamera();
  else if (state === 'ready' || state === 'finished' || state === 'paused') startCountdown();
  else if (state === 'running') pauseTraining();
});
ui.calibrationAction.addEventListener('click', () => {
  if (state === 'ready') startCountdown();
  else if (state === 'idle') connectCamera();
});
ui.recalibrateButton.addEventListener('click', startCalibration);
function setSettingsOpen(open) {
  ui.settingsPanel.hidden = !open;
  ui.settingsBackdrop.hidden = !open;
  ui.settingsToggle.setAttribute('aria-expanded', String(open));
  if (open) ui.settingsClose.focus(); else ui.settingsToggle.focus();
}
ui.settingsToggle.addEventListener('click', () => setSettingsOpen(ui.settingsPanel.hidden));
ui.settingsClose.addEventListener('click', () => setSettingsOpen(false));
ui.settingsBackdrop.addEventListener('click', () => setSettingsOpen(false));
window.addEventListener('blur', () => pauseTraining('已暂停，等待你回来', '回到页面后，点击继续训练'));
document.addEventListener('visibilitychange', () => { if (document.hidden) pauseTraining('页面切换，训练已暂停', '回来后可继续训练'); });
window.addEventListener('keydown', event => { if (event.key === 'Escape') { if (!ui.settingsPanel.hidden) setSettingsOpen(false); else pauseTraining(); } });
window.addEventListener('pagehide', clearCamera);

function tick(now) {
  if (!document.hidden) captureFrame(now);
  if (state === 'loading' && now - loadingStarted > 10000 && !stream) status('等待摄像头授权', '请检查浏览器的权限提示');
  if (state === 'countdown') {
    ui.countdown.textContent = Math.max(1, Math.ceil((countdownUntil - now) / 1000));
    if (now - lastValidPose > 1500 || now - latestFrame > 1500) pauseTraining('暂时没有识别到你', '请让头部和双肩入镜，再继续训练');
    else if (now >= countdownUntil) {
      ui.countdown.hidden = true; setState('running');
      nextPunchAt = now + Math.min(650, punchInterval(settings.frequency));
      status('训练开始，注意来拳', '保持上半身入镜，完成防守后继续下一拳');
    }
  }
  if (state === 'running') {
    const tracked = now - lastValidPose < 1200 && now - latestFrame < 1200;
    if (tracked) badTrackingSince = 0; else if (!badTrackingSince) badTrackingSince = now;
    if (!tracked && now - badTrackingSince > 650) pauseTraining('动作追踪中断，训练已暂停', features.reason || '请回到画面中，确保头部与双肩清晰可见');
    else if (trial) {
      ui.attackProgress.style.width = `${Math.min(100, (now - trial.start) / (trial.impact - trial.start) * 100)}%`;
      if (now >= trial.impact + 120) resolvePunch(now);
    } else if (now >= nextPunchAt && features.valid && now - latestFrame < 600) launchPunch(now);
  }
  if (visualTrial && now > visualTrial.impact + 700) visualTrial = null;
  opponent.render(now, visualTrial, lastResult);
  requestAnimationFrame(tick);
}
updateFrequency(settings.frequency); setState('idle'); requestAnimationFrame(tick); connectCamera();
