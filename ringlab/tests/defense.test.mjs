import test from 'node:test';
import assert from 'node:assert/strict';
import { calibrate, classifyPose, detectParry, measurePose, choosePunch, chooseCombo, scoreTrial, punchInterval, comboInterval, reactionLead } from '../dist/defense.js';
import { attackPose } from '../dist/opponent.js';

const points = () => {
  const p=Array.from({length:33},()=>({x:.5,y:.5,visibility:1}));
  p[0]={x:.5,y:.28,visibility:1};p[11]={x:.35,y:.46,visibility:1};p[12]={x:.65,y:.46,visibility:1};
  p[2]={x:.46,y:.26,visibility:1};p[5]={x:.54,y:.26,visibility:1};
  p[7]={x:.41,y:.30,visibility:1};p[8]={x:.59,y:.30,visibility:1};
  p[13]={x:.30,y:.62,visibility:1};p[14]={x:.70,y:.62,visibility:1};
  p[15]={x:.37,y:.35,visibility:1};p[16]={x:.63,y:.35,visibility:1};
  return p;
};
const baseline=measurePose(points());
const trial={start:0,impact:1200};
const frames=(actions=()=>[])=>Array.from({length:35},(_,i)=>({
  time:-40+i*40,valid:true,actions:actions(-40+i*40),
  elbowTrackable:{left:true,right:true},hands:[{},{}]
}));
const actionFrames=(action,from=400)=>frames(t=>t>=from?[action]:[]);

test('camera calibration accepts low frame rates and face fallback without inventing a person',()=>{
  assert.ok(calibrate(Array.from({length:12},(_,i)=>({...baseline,time:i*300}))));
  assert.equal(calibrate(Array.from({length:8},(_,i)=>({...baseline,time:i*300}))),null);
  const p=points();p[0].visibility=.1;assert.ok(measurePose(p));
  for(const i of [2,5,7,8])p[i].visibility=.1;
  assert.equal(measurePose(p),null);
});

test('straight head defenses are raised arm, timed parry, or side slip',()=>{
  assert.ok(classifyPose(points(),baseline).actions.includes('raisedArm'));
  const slip=points();slip[0].x=.6;
  assert.ok(classifyPose(slip,baseline).actions.includes('slipLeft'));
  const before=classifyPose(points(),baseline),after=points();after[15].x=.45;
  assert.deepEqual(detectParry(before,classifyPose(after,baseline),50),['parryHead']);
  assert.deepEqual(detectParry(before,before,50),[]);
  const lowBefore=points();lowBefore[15].y=.62;
  const lowAfter=points();lowAfter[15].x=.45;lowAfter[15].y=.62;
  assert.deepEqual(detectParry(classifyPose(lowBefore,baseline),classifyPose(lowAfter,baseline),50),['parryBody']);
});

test('hook head requires tilted raised arm or a low lateral weave',()=>{
  const tilt=points();tilt[0].x=.56;
  assert.ok(classifyPose(tilt,baseline).actions.includes('tiltedRaisedArm'));
  const weave=points();weave[0].x=.55;weave[0].y=.37;weave[11].y=.52;weave[12].y=.52;
  assert.ok(classifyPose(weave,baseline).actions.includes('weave'));
  const straightDuck=points();straightDuck[0].y=.37;straightDuck[11].y=.52;straightDuck[12].y=.52;
  assert.ok(!classifyPose(straightDuck,baseline).actions.includes('weave'));
});

test('one or two elbows at mid abdomen are distinguished',()=>{
  const single=points();single[14]={x:.52,y:.76,visibility:1};single[16]={x:.58,y:.61,visibility:1};
  assert.ok(classifyPose(single,baseline).actions.includes('centerElbowSingle'));
  const double=points();double[13]={x:.48,y:.76,visibility:1};double[15]={x:.42,y:.61,visibility:1};
  double[14]={x:.52,y:.76,visibility:1};double[16]={x:.58,y:.61,visibility:1};
  const actions=classifyPose(double,baseline).actions;
  assert.ok(actions.includes('centerElbowDouble'));
  assert.ok(!actions.includes('centerElbowSingle'));
});

test('liver hook needs the matching side elbow and a side press',()=>{
  const left=points();left[14]={x:.68,y:.78,visibility:1};left[16]={x:.64,y:.62,visibility:1};left[0].x=.54;
  const leftActions=classifyPose(left,baseline).actions;
  assert.ok(leftActions.includes('sideBodyBlockLeft'));
  assert.ok(!leftActions.includes('sideBodyBlockRight'));
  const noPress=points();noPress[14]={x:.68,y:.78,visibility:1};noPress[16]={x:.64,y:.62,visibility:1};
  assert.ok(!classifyPose(noPress,baseline).actions.includes('sideBodyBlockLeft'));
  const right=points();right[13]={x:.32,y:.78,visibility:1};right[15]={x:.36,y:.62,visibility:1};right[0].x=.46;
  assert.ok(classifyPose(right,baseline).actions.includes('sideBodyBlockRight'));
  const hidden=points();hidden[14]={x:.48,y:.78,visibility:1};hidden[16].visibility=.1;hidden[0].x=.54;
  assert.ok(classifyPose(hidden,baseline).actions.includes('sideBodyBlockLeft'));
});

test('the workbook matrix determines each punch target, lane, and allowed defense',()=>{
  const center=['centerElbowSingle','centerElbowDouble'];
  const cases=[
    ['straight',.8,'head','inside',['raisedArm','parryHead','slipLeft','slipRight','weave'],'直拳 · 中线 · 头部'],
    ['straight',.1,'body','inside',[...center,'parryBody','weave'],'直拳 · 中线 · 腹部'],
    ['hook',.8,'head','outside',['tiltedRaisedArm','weave','parryHead'],'摆拳 · 外线 · 头部'],
    ['hook',.1,'liver','outside',['sideBodyBlockRight','parryBody'],'摆拳 · 外线 · 肝脏'],
    ['uppercut',.8,'head','inside',[...center,'parryHead'],'勾拳 · 中线 · 头部'],
    ['uppercut',.1,'body','inside',[...center,'parryBody'],'勾拳 · 中线 · 腹部'],
  ];
  for(const [kind,roll,target,lane,allowed,title] of cases){
    const punch=choosePunch(()=>roll,kind);
    assert.equal(punch.target,target);assert.equal(punch.lane,lane);
    assert.deepEqual(punch.allowed,allowed);assert.ok(punch.title.includes(title));
  }
  const leftLiver=choosePunch((()=>{const values=[.5,.8,.1];return()=>values.shift()})(),'hook');
  assert.deepEqual(leftLiver.allowed,['sideBodyBlockLeft','parryBody']);
});

test('only a table-listed defense scores at impact',()=>{
  const centerTrial={...trial,allowed:['centerElbowSingle','centerElbowDouble']};
  assert.equal(scoreTrial(centerTrial,actionFrames('centerElbowSingle')).outcome,'success');
  assert.equal(scoreTrial(centerTrial,actionFrames('centerElbowDouble')).outcome,'success');
  assert.equal(scoreTrial(centerTrial,actionFrames('raisedArm')).outcome,'miss');
  assert.equal(scoreTrial({...trial,allowed:['tiltedRaisedArm','weave']},actionFrames('raisedArm')).outcome,'miss');
  assert.equal(scoreTrial({...trial,allowed:['sideBodyBlockLeft']},actionFrames('sideBodyBlockRight')).outcome,'miss');
  assert.equal(scoreTrial(centerTrial,frames(t=>t===1200?['centerElbowSingle']:[])).outcome,'miss');
});

test('uppercuts cannot be defended by weaving alone',()=>{
  for(const target of ['head','body']){
    const punch=choosePunch(()=>.8,'uppercut',target);
    assert.ok(!punch.allowed.includes('weave'));
    const scored={...trial,...punch};
    assert.equal(scoreTrial(scored,actionFrames('weave')).outcome,'miss');
    assert.equal(scoreTrial({...scored,allowed:[...punch.allowed,'weave']},actionFrames('weave')).outcome,'miss');
    assert.equal(scoreTrial(scored,actionFrames('centerElbowSingle')).outcome,'success');
  }
});

test('every punch accepts a timely parry at the matching height',()=>{
  for(const kind of ['straight','hook','uppercut']){
    for(const [target,parry] of [['head','parryHead'],[kind==='hook'?'liver':'body','parryBody']]){
      const punch=choosePunch(()=>target==='head'?.8:.1,kind);
      const scored={...trial,allowed:punch.allowed};
      assert.equal(scoreTrial(scored,frames(t=>t===1120?[parry]:[])).outcome,'success');
      assert.equal(scoreTrial(scored,frames(t=>t===400?[parry]:[])).outcome,'miss');
      assert.equal(scoreTrial(scored,frames(t=>t===1120?[target==='head'?'parryBody':'parryHead']:[])).outcome,'miss');
    }
  }
});

test('high and low parries recognize sideways or vertical hand motion without body drift',()=>{
  const highBefore=points(), highAfter=points();highAfter[15].y=.27;
  assert.deepEqual(detectParry(classifyPose(highBefore,baseline),classifyPose(highAfter,baseline),50),['parryHead']);
  const lowBefore=points(),lowAfter=points();lowBefore[15].y=.62;lowAfter[15].y=.72;
  assert.deepEqual(detectParry(classifyPose(lowBefore,baseline),classifyPose(lowAfter,baseline),50),['parryBody']);
  const wide=points();wide[15].x=.17;
  assert.deepEqual(detectParry(classifyPose(points(),baseline),classifyPose(wide,baseline),50),['parryHead']);
  const shifted=points();for(const i of [0,2,5,7,8,11,12,13,14,15,16])shifted[i].x+=.08;
  assert.deepEqual(detectParry(classifyPose(points(),baseline),classifyPose(shifted,baseline),50),[]);
});

test('straight punches remain the most common punch type',()=>{
  assert.equal(choosePunch(()=>.59).kind,'straight');
  assert.equal(choosePunch(()=>.6).kind,'hook');
  assert.equal(choosePunch(()=>.8).kind,'uppercut');
});

test('head attacks are favored and both straight targets accept a weave',()=>{
  for(const kind of ['straight','hook','uppercut']){
    assert.notEqual(choosePunch(()=>.24,kind).target,'head');
    assert.equal(choosePunch(()=>.25,kind).target,'head');
  }
  for(const target of ['head','body']){
    const punch=choosePunch(()=>.5,'straight',target);
    assert.ok(punch.allowed.includes('weave'));
    assert.equal(scoreTrial({...trial,allowed:punch.allowed},actionFrames('weave')).outcome,'success');
  }
});

test('an untracked scoring window cannot be called a failed defense',()=>{
  const centerTrial={...trial,allowed:['centerElbowSingle','centerElbowDouble']};
  assert.equal(scoreTrial(centerTrial,[]).outcome,'untracked');
  assert.equal(scoreTrial(centerTrial,frames().map(s=>({...s,elbowTrackable:{left:false,right:false}}))).outcome,'untracked');
  assert.equal(scoreTrial({...trial,allowed:['sideBodyBlockLeft']},frames().map(s=>({...s,elbowTrackable:{left:false,right:true}}))).outcome,'untracked');
});

test('punch timing remains varied around the selected average',()=>{
  const base=60000/30;
  assert.equal(punchInterval(30,()=>0),base*.65);
  assert.equal(punchInterval(30,()=>1),base*1.35);
});

test('reaction speed levels shorten the visible lead across combination gaps',()=>{
  assert.deepEqual([1,2,3,4,5].map(level=>reactionLead(1500,level)),[1200,1050,900,650,450]);
  assert.deepEqual([1,2,3,4,5].map(level=>reactionLead(825,level)),[660,577.5,495,412.5,330]);
});

test('combinations use shorter gaps and valid, side-aware defenses for every punch',()=>{
  assert.equal(comboInterval(40,()=>0),750);
  assert.equal(comboInterval(40,()=>1),900);
  assert.equal(comboInterval(240,()=>0),300);
  let seed=12345;
  const random=()=>((seed=(1664525*seed+1013904223)>>>0)/2**32);
  const combos=Array.from({length:200},()=>chooseCombo(random));
  assert.deepEqual(new Set(combos.map(pattern=>pattern.length)),new Set([2,3,4,5,6]));
  const punches=combos.flat();
  assert.ok(punches.filter(punch=>punch.kind==='straight').length>punches.length/2);
  assert.ok(punches.filter(punch=>punch.target==='head').length>punches.length/2);
  assert.ok(['straight','hook','uppercut'].every(kind=>punches.some(punch=>punch.kind===kind)));
  assert.ok(['head','body','liver'].every(target=>punches.some(punch=>punch.target===target)));
  for(const pattern of combos){
    for(const [index,step] of pattern.entries()){
      const side=index%2?'right':'left';
      const punch=choosePunch(()=>.5,step.kind,step.target,side);
      assert.equal(punch.kind,step.kind);
      assert.equal(punch.target,step.target);
      assert.equal(punch.side,side);
      assert.ok(punch.allowed.length>0);
      if(punch.kind==='hook' && punch.target==='liver')
        assert.deepEqual(punch.allowed,[`sideBodyBlock${side==='left'?'Left':'Right'}`,'parryBody']);
    }
  }
});

test('opponent animation places liver punches below head punches',()=>{
  const base={kind:'hook',side:'left',lane:'outside'};
  const head=attackPose({...base,target:'head'},1);
  const liver=attackPose({...base,target:'liver'},1);
  assert.ok(liver.y>head.y+140);
});
