// Pure, camera-independent geometry and scoring. All distances are normalized by
// the calibrated shoulder width. Camera coordinates are NOT mirrored here.
const REACTION_CAPS = [1400, 1150, 900, 650, 450];
export function reactionLead(interval, speed) {
  const level = Math.max(1, Math.min(5, Math.round(speed)));
  return Math.min(REACTION_CAPS[level - 1], interval * (9 - level) / 10);
}
export const CONNECTIONS = [[11,12],[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],[23,24],[0,2],[0,5]];
// Frequency is an average pace. Keep variation bounded so short gaps still
// leave time for the camera to observe a defense.
export function punchInterval(frequency, random = Math.random) {
  return 60000 / frequency * (.65 + .7 * random());
}
export function comboInterval(frequency, random = Math.random) {
  return Math.max(300, Math.min(1100, 60000 / frequency * (.5 + .1 * random())));
}
export function chooseCombo(random = Math.random) {
  const length = 2 + Math.min(4, Math.floor(random() * 5));
  return Array.from({ length }, () => {
    const { kind, target } = choosePunch(random);
    return { kind, target };
  });
}
const visible = (p, threshold = .55) => p && Number.isFinite(p.x) && Number.isFinite(p.y) && (p.visibility ?? 1) >= threshold;
const median = (values) => { const v = [...values].sort((a,b) => a-b); return v[Math.floor(v.length / 2)]; };

export function measurePose(points) {
  if (!points || ![11,12].every(i => visible(points[i], .45))) return null;
  const [left, right] = [points[11], points[12]];
  // The nose is often hidden by a raised guard. Both eyes or both ears give
  // a usable head center without treating one stray landmark as the person.
  const pair = [2,5].every(i => visible(points[i], .4)) ? [points[2],points[5]]
    : [7,8].every(i => visible(points[i], .4)) ? [points[7],points[8]] : null;
  const nose = visible(points[0], .45) ? points[0] : pair && { x: (pair[0].x+pair[1].x)/2, y: (pair[0].y+pair[1].y)/2 };
  if (!nose) return null;
  const width = Math.abs(left.x - right.x);
  if (width < .08 || width > .82 || nose.x < .03 || nose.x > .97 || nose.y < .02 || nose.y > .82) return null;
  return { noseX: nose.x, noseY: nose.y, shoulderX: (left.x + right.x) / 2, shoulderY: (left.y + right.y) / 2, width };
}

export function calibrate(samples) {
  if (samples.length < 12 || samples.at(-1).time - samples[0].time < 2600) return null;
  const baseline = Object.fromEntries(['noseX','noseY','shoulderX','shoulderY','width'].map(k => [k, median(samples.map(s=>s[k]))]));
  const deviations = samples.map(s => Math.hypot(s.noseX-baseline.noseX,s.noseY-baseline.noseY) / baseline.width);
  const widthOutliers = samples.filter(s=>Math.abs(s.width-baseline.width)/baseline.width>.28).length;
  if (median(deviations) > .10 || widthOutliers > Math.max(2, Math.floor(samples.length*.18))) return null;
  return baseline;
}

export function classifyPose(points, baseline) {
  const pose = measurePose(points);
  if (!pose || !baseline) return { valid: false, actions: [], neutral: false };
  const scale = pose.width / baseline.width;
  if (scale < .65 || scale > 1.45) return { valid: false, actions: [], neutral: false, reason: '距离改变了，请回到校准位置' };
  const dx = (pose.noseX - baseline.noseX) / baseline.width;
  const dy = (pose.noseY - baseline.noseY) / baseline.width;
  const shoulderDrop = (pose.shoulderY - baseline.shoulderY) / baseline.width;
  const actions = [];
  // The camera preview is mirrored: positive raw x appears on screen left.
  if (dx > .23 && dy < .22) actions.push('slipLeft');
  if (dx < -.23 && dy < .22) actions.push('slipRight');
  if (dy > .24 && shoulderDrop > .14 && Math.abs(dx) > .1) actions.push('weave');
  const raisedArms = [[15,13],[16,14]].map(([w,e]) => {
    if (!visible(points[w], .6) || !visible(points[e], .5)) return false;
    const wrist = points[w], elbow = points[e];
    return Math.abs(wrist.x - pose.noseX) / pose.width < .82
      && (wrist.y - pose.noseY) / pose.width > -.52
      && (wrist.y - pose.noseY) / pose.width < .52
      && wrist.y < pose.shoulderY - pose.width * .04
      && elbow.y > wrist.y + pose.width * .07;
  });
  if (raisedArms.some(Boolean)) actions.push('raisedArm');
  const eyeTilt = visible(points[2], .4) && visible(points[5], .4)
    ? Math.abs(points[2].y - points[5].y) / pose.width : 0;
  if (raisedArms.some(Boolean) && (Math.abs(dx) > .12 || eyeTilt > .08)) actions.push('tiltedRaisedArm');
  const hands = [[15,13],[16,14]].map(([w,e]) => visible(points[w], .5) && visible(points[e], .45)
    ? { x: points[w].x, y: points[w].y, elbowX: points[e].x, elbowY: points[e].y } : null);
  const elbowTrackable = { left: false, right: false };
  let centerElbows = 0;
  const headLean = ((pose.noseX - pose.shoulderX) - (baseline.noseX - baseline.shoulderX)) / baseline.width;
  for (const [w,e,s] of [[15,13,11],[16,14,12]]) {
    const left = points[s].x > pose.shoulderX;
    elbowTrackable[left ? 'left' : 'right'] = visible(points[e], .45);
    if (!visible(points[e], .45)) continue;
    const elbow = points[e], wrist = visible(points[w], .45) ? points[w] : null;
    // Use the shoulder to identify the arm: a pressed elbow can cross the
    // center line, and the wrist may disappear behind the body.
    const elbowSide = (elbow.x - pose.shoulderX) / pose.width * (left ? 1 : -1);
    const elbowDrop = (elbow.y - pose.shoulderY) / pose.width;
    if (elbowDrop > .65 && elbowDrop < 1.55
      && Math.abs((elbow.x - pose.shoulderX) / pose.width) < .4
      && (!wrist || (wrist.y - pose.shoulderY) / pose.width > -.2
        && wrist.y < elbow.y - pose.width * .1
        && Math.abs(wrist.x - pose.shoulderX) / pose.width < .9)) {
      centerElbows++;
    }
    if (elbowDrop > (wrist ? .7 : .9) && elbowDrop < 1.7
      && elbowSide > -.12 && elbowSide < 1.1
      && (!wrist || (wrist.y - pose.shoulderY) / pose.width > .12
        && (wrist.y - pose.shoulderY) / pose.width < 1.45
        && wrist.y < elbow.y + pose.width * .25
        && Math.abs(wrist.x - elbow.x) / pose.width < .9)) {
      const lean = left ? Math.max(dx, headLean) : Math.max(-dx, -headLean);
      if (lean > .1) actions.push(left ? 'sideBodyBlockLeft' : 'sideBodyBlockRight');
    }
  }
  if (centerElbows === 1) actions.push('centerElbowSingle');
  if (centerElbows >= 2) actions.push('centerElbowDouble');
  return { valid: true, elbowTrackable, actions, hands, neutral: Math.abs(dx) < .17 && Math.abs(dy) < .17, dx, dy, pose };
}

export function detectParry(previous, current, elapsedMs) {
  if (!previous?.valid || !current?.valid || elapsedMs < 25 || elapsedMs > 220) return [];
  const actions = [];
  for (let i = 0; i < 2; i++) {
    const from = previous.hands?.[i], to = current.hands?.[i];
    if (!from || !to) continue;
    const width = current.pose.width;
    const lateral = Math.abs((to.x - current.pose.shoulderX) - (from.x - previous.pose.shoulderX)) / width;
    const vertical = Math.abs((to.y - current.pose.shoulderY) - (from.y - previous.pose.shoulderY)) / width;
    if (Math.hypot(lateral, vertical) < .18 || Math.abs(to.x - current.pose.shoulderX) / width > 1.25) continue;
    if (to.y > current.pose.noseY - width * .45 && to.y <= current.pose.shoulderY + width * .12) actions.push('parryHead');
    if (to.y > current.pose.shoulderY + width * .12 && to.y < current.pose.shoulderY + width * 1.5) actions.push('parryBody');
  }
  return [...new Set(actions)];
}

export function choosePunch(random = Math.random, kindOverride = null, targetOverride = null, sideOverride = null) {
  const roll = random();
  const kind = kindOverride || (roll < .6 ? 'straight' : roll < .8 ? 'hook' : 'uppercut');
  const side = sideOverride || (random() > .5 ? 'left' : 'right');
  const lane = kind === 'hook' ? 'outside' : 'inside';
  const target = targetOverride || (random() < .25 ? (kind === 'hook' ? 'liver' : 'body') : 'head');
  const centerElbows = ['centerElbowSingle','centerElbowDouble'];
  const allowed = kind === 'straight' && target === 'head' ? ['raisedArm','parryHead','slipLeft','slipRight','weave']
    : kind === 'straight' ? [...centerElbows,'parryBody','weave']
    : kind === 'hook' && target === 'head' ? ['tiltedRaisedArm','weave','parryHead']
    : kind === 'hook' ? [side === 'left' ? 'sideBodyBlockLeft' : 'sideBodyBlockRight','parryBody']
    : [...centerElbows,target === 'head' ? 'parryHead' : 'parryBody'];
  const kindName = {straight:'直拳',hook:'摆拳',uppercut:'勾拳'}[kind];
  const laneName = lane === 'inside' ? '中线' : '外线';
  const targetName = {head:'头部',body:'腹部',liver:'肝脏'}[target];
  const advice = kind === 'straight' && target === 'head' ? '提臂防守、拍击、侧闪或摇闪'
    : kind === 'straight' ? '中腹贴肘、低位拍击或摇闪'
    : kind === 'hook' && target === 'head' ? '歪头提臂、摇闪或高位拍击'
    : kind === 'hook' ? `侧压，${side === 'left' ? '左' : '右'}肘紧贴腹部，或低位拍击`
    : '单侧或双侧手肘紧贴中腹，或拍击来拳';
  return { kind, side, lane, target, allowed, title: `${side === 'left' ? '左' : '右'}${kindName} · ${laneName} · ${targetName}`, advice };
}

export function scoreTrial(trial, samples) {
  const allowed = trial.kind === 'uppercut' ? trial.allowed.filter(action => action !== 'weave') : trial.allowed;
  const armsOnly = allowed.every(a=>a==='centerElbowSingle'||a==='centerElbowDouble'||a.startsWith('sideBodyBlock')||a.startsWith('parry'));
  samples = samples.map(s=>{
    const elbowVisible = allowed.includes('sideBodyBlockLeft') && s.elbowTrackable?.left
      || allowed.includes('sideBodyBlockRight') && s.elbowTrackable?.right
      || allowed.includes('centerElbowSingle') && (s.elbowTrackable?.left || s.elbowTrackable?.right);
    const handVisible = allowed.some(a=>a.startsWith('parry')) && s.hands?.some(Boolean);
    return {...s,valid:s.valid && (!armsOnly || !!(elbowVisible || handVisible))};
  });
  const inWindow = samples.filter(s=>s.time >= Math.max(trial.start, trial.impact - 200) && s.time <= trial.impact + 120);
  let coverage = 0, held = 0, bestHold = 0, last = null;
  for (const s of inWindow) {
    const dt = last ? s.time - last.time : 0;
    const matches = s.valid && allowed.some(a=>s.actions.includes(a));
    if (last && last.valid && s.valid && dt <= 130) coverage += dt;
    if (last && matches && last.valid && allowed.some(a=>last.actions.includes(a)) && dt <= 130) held += dt;
    else held = 0;
    bestHold = Math.max(bestHold, held);
    last = s;
  }
  if (coverage < 100 || !inWindow.at(-1)?.valid || trial.impact + 120 - inWindow.at(-1).time > 130) return { outcome: 'untracked', reaction: null };
  const parryActions = allowed.filter(a => a === 'parryHead' || a === 'parryBody');
  const parry = parryActions.length && samples.find(s => s.valid && s.time >= trial.impact - 280 && s.time <= trial.impact + 80 && parryActions.some(a => s.actions.includes(a)));
  const success = bestHold >= 80 || !!parry;
  // Report an estimated reaction only for a newly initiated, sustained action.
  const before = [...samples].reverse().find(s=>s.time <= trial.start && s.valid);
  const prepared = !!before && allowed.some(a=>!parryActions.includes(a) && before.actions.includes(a));
  let reaction = null, first = null, prev = null;
  if (success && !prepared && parry && bestHold < 80) reaction = Math.max(0, Math.round(parry.time - trial.start));
  else if (success && !prepared) {
    for (const s of samples.filter(s=>s.time >= trial.start && s.time <= trial.impact + 120)) {
      const matches = s.valid && allowed.some(a=>s.actions.includes(a));
      if (!matches || (prev && s.time - prev.time > 130)) first = null;
      if (matches && first === null) first = s.time;
      if (first !== null && s.time - first >= 80) { reaction = Math.max(0, Math.round(first - trial.start)); break; }
      prev = s;
    }
  }
  return { outcome: success ? 'success' : 'miss', reaction, prepared };
}
