const clamp = (v,a=0,b=1) => Math.max(a,Math.min(b,v));
const ease = t => 1-Math.pow(1-t,3);
const lerp = (a,b,t) => a+(b-a)*t;

// Coordinates are relative to the opponent's torso. Each punch has a distinct
// preparation and travel path; lane selects a central or wide arrival angle.
export function attackPose(trial, t) {
  const side = trial.side === 'left' ? -1 : 1;
  const lane = trial.lane === 'outside' ? 1 : 0;
  const body = trial.target !== 'head';
  const wind = ease(clamp(t/.32));
  const drive = t < 1 ? ease(clamp((t-.32)/.68)) : 1-ease(clamp((t-1)/.65));
  const targetX = side*(lane ? 58 : 14);
  const targetY = body ? 14 : -143;
  let x, y, elbow, angle, scale;
  if (trial.kind === 'hook') {
    const readyX=side*(70+(lane?105:82)*wind),readyY=-104+(body?92:11)*wind;
    x=lerp(readyX,targetX,drive)+side*30*Math.sin(Math.PI*drive);
    y=lerp(readyY,targetY,drive);
    elbow=[side*(125+lane*20-25*drive),y+58];
    angle=side*(-.18-.75*drive);
    scale=1+1.5*drive;
  } else if (trial.kind === 'uppercut') {
    const readyX=side*(70+(lane?35:13)*wind),readyY=-104+(body?146:177)*wind;
    x=lerp(readyX,targetX,drive);
    y=lerp(readyY,targetY,drive)-12*Math.sin(Math.PI*drive);
    elbow=[side*(70+lane*17-15*drive),y+78];
    angle=side*(.18+.35*drive);
    scale=1+1.45*drive;
  } else {
    const readyX=side*(70+(lane?35:13)*wind),readyY=-104+(body?42:0)*wind;
    x=lerp(readyX,targetX,drive);
    y=lerp(readyY,targetY,drive);
    elbow=[lerp(side*54,x, .53)+side*14,lerp(-83,y+24,.53)];
    angle=side*(.18-.12*drive);
    scale=1+1.75*drive;
  }
  const dip = trial.kind === 'straight' && body ? 28 * (t < 1 ? wind : drive) : 0;
  return {x,y,elbow,angle,scale,drive,wind,dip,punch:true};
}
export class Opponent {
  constructor(canvas) { this.canvas=canvas; this.ctx=canvas.getContext('2d'); this.reduced=matchMedia('(prefers-reduced-motion: reduce)').matches; this.width=0; this.height=0; new ResizeObserver(()=>this.resize()).observe(canvas); this.resize(); }
  resize() { const r=this.canvas.getBoundingClientRect(); this.width=r.width; this.height=r.height; const d=Math.min(devicePixelRatio||1,2); this.canvas.width=Math.round(r.width*d); this.canvas.height=Math.round(r.height*d); this.ctx.setTransform(d,0,0,d,0,0); }
  path(d, fill, stroke, width=1) { const c=this.ctx,p=new Path2D(d); if(fill){c.fillStyle=fill;c.fill(p);}if(stroke){c.strokeStyle=stroke;c.lineWidth=width;c.stroke(p);} }
  ellipse(x,y,rx,ry,fill) { const c=this.ctx;c.beginPath();c.ellipse(x,y,rx,ry,0,0,Math.PI*2);c.fillStyle=fill;c.fill(); }
  line(points,color,width=1) { const c=this.ctx;c.beginPath();c.moveTo(...points[0]);points.slice(1).forEach(p=>c.lineTo(...p));c.strokeStyle=color;c.lineWidth=width;c.stroke(); }
  glove(x,y,s=1,angle=0,highlight=false) {
    const c=this.ctx;c.save();c.translate(x,y);c.rotate(angle);c.scale(s,s);
    this.ellipse(1,18,32,30,'#070c0840');
    const leather=c.createLinearGradient(-27,-38,28,30);leather.addColorStop(0,highlight?'#ff7566':'#ef5147');leather.addColorStop(.38,'#cf292e');leather.addColorStop(.8,'#a21924');leather.addColorStop(1,'#6e1520');
    this.path('M-25 21 Q-34 6-34-12 Q-36-36-13-42 Q9-48 28-31 Q35-23 30-4 Q38 13 23 25 L17 35 -17 35Z',leather,'#3b2c2077',1.2);
    this.path('M-26-14 Q-20-34 3-33 Q19-33 26-21',null,'#ffd1a055',2);
    this.path('M19-5 Q4-13-1 3 Q-5 17 16 21',null,'#7d452dcc',1.5);
    this.path('M-18 25 L18 25 16 42 -17 42Z','#eee4cb');
    this.path('M-17 31 L17 31 M-16 36 L16 36',null,'#787d6399',1.4);
    this.path('M-9 30 L9 30 8 38 -8 38Z','#303b2a');
    c.fillStyle='#f6d86c';c.font='bold 5px Arial';c.textAlign='center';c.fillText('MP',0,36);
    c.restore();
  }
  arm(side,glove) {
    const c=this.ctx,s=side==='left'?-1:1;
    const shoulder=[s*54,-83],elbow=glove.elbow||[s*107,8];
    c.lineCap='round';c.lineJoin='round';
    this.line([shoulder,elbow,[glove.x,glove.y+24]],'#875035',40);
    this.line([[shoulder[0]-s*4,shoulder[1]+2],[elbow[0]-s*3,elbow[1]-1],[glove.x-2,glove.y+24]],'#bc8258',31);
    this.line([[shoulder[0]-s*7,shoulder[1]+4],[elbow[0]-s*7,elbow[1]-4]],'#e3ad7777',8);
    this.glove(glove.x,glove.y,glove.scale,glove.angle,glove.punch);
  }
  trail(trial,t) {
    if(t<.42||t>1.12)return;
    const c=this.ctx;
    const old=attackPose(trial,Math.max(.33,t-.27));
    const mid=attackPose(trial,Math.max(.33,t-.13));
    const current=attackPose(trial,Math.min(t,1));
    c.save();c.globalAlpha=.17+.28*current.drive;c.strokeStyle='#f7c38a';c.lineWidth=18*current.drive;c.lineCap='round';
    c.beginPath();c.moveTo(old.x,old.y);c.quadraticCurveTo(mid.x,mid.y,current.x,current.y);c.stroke();
    c.strokeStyle='#fff0c8';c.lineWidth=2.5*current.drive;c.stroke();c.restore();
  }
  render(now,trial=null,result=null) {
    const c=this.ctx,w=this.width,h=this.height;if(!w||!h)return;
    c.clearRect(0,0,w,h);
    const bg=c.createRadialGradient(w*.50,h*.3,10,w*.50,h*.4,w*.8);bg.addColorStop(0,'#45573b');bg.addColorStop(.5,'#2e3c28');bg.addColorStop(1,'#202b20');c.fillStyle=bg;c.fillRect(0,0,w,h);
    // Ring architecture and low, directional lighting.
    c.save();c.globalAlpha=.5;
    this.path(`M${w*.08} 0 L${w*.4} 0 ${w*.69} ${h} ${w*.3} ${h}Z`,'#c8dfa008');
    this.line([[w*.02,h*.49],[w*.32,h*.35],[w,h*.45]],'#899a6633',1);
    const van=[w*.48,h*.53];for(let i=-6;i<12;i++)this.line([van,[w*i/6,h]],'#8f9f7210',1);
    for(let i=0;i<5;i++){let y=h*(.64+i*i*.016);this.line([[0,y],[w,y]],'#8f9f7215');}
    // Ropes converge at the far ring corner.
    for(let i=0;i<3;i++){
      let y=h*(.42+i*.13);this.line([[-10,y+h*.14],[w*.18,y],[w*.84,y+h*.075],[w+10,y+h*.18]],'#111a13',5);
      this.line([[-10,y+h*.14-2],[w*.18,y-2],[w*.84,y+h*.075-2],[w+10,y+h*.18-2]],'#6d805454',2);
    }
    this.line([[w*.18,h*.37],[w*.18,h*.84]],'#172416',10);
    this.path(`M${w*.18-7} ${h*.4} L${w*.18+7} ${h*.4} ${w*.18+7} ${h*.58} ${w*.18-7} ${h*.58}Z`,'#73835d33');
    c.restore();
    c.save();c.translate(w*.49,h*.6);const scale=h/600;c.scale(scale,scale);
    this.ellipse(0,258,149,22,'#0b120c66');this.ellipse(0,257,88,12,'#0b120c55');
    const bob=this.reduced?0:Math.sin(now/480)*2.5;
    let t=trial?(now-trial.start)/(trial.impact-trial.start):0;
    const attack=trial?attackPose(trial,t):null;
    const extension=attack?.drive||0,wind=attack?.wind||0;
    const dip=attack?.dip||0,kneeBend=dip*.3;
    const direction=trial?.side==='left'?-1:1;
    c.translate(trial?direction*wind*8:0,bob);
    if(trial)c.rotate(direction*wind*.035);
    // Boxing shoes and legs.
    this.path(`M-57 ${77+dip} L-13 ${83+dip} ${-22-kneeBend} ${167+kneeBend} -32 226 -60 226 ${-55-kneeBend} ${169+kneeBend}Z`,'#a66a46');
    this.path(`M13 ${83+dip} L55 ${77+dip} ${58+kneeBend} ${161+kneeBend} 73 222 43 228 ${26+kneeBend} ${166+kneeBend}Z`,'#bd8359');
    this.path(`M-55 ${118+dip} L-29 ${124+dip} ${-35-kneeBend} ${161+kneeBend} -50 197 ${-50-kneeBend} ${157+kneeBend}Z`,'#82523877');
    this.path(`M32 ${122+dip} L50 ${121+dip} ${53+kneeBend} ${163+kneeBend} 65 211 55 214 ${39+kneeBend} ${165+kneeBend}Z`,'#e1b17e33');
    this.path('M-63 212 L-30 214 -30 237 -37 255 -87 255 Q-99 247-83 239 L-63 231Z','#1c2620','#667357',1);
    this.path('M42 217 L73 213 76 234 101 246 Q106 255 94 257 L43 251Z','#1d2720','#667357',1);
    this.path('M-87 255 L-37 255 M43 251 L94 257',null,'#b4b79a',4);
    for(let y=222;y<238;y+=5){this.line([[-59,y],[-36,y+1]],'#7b886e',1.4);this.line([[48,y],[69,y-3]],'#7b886e',1.4);}
    // Lower the hips and torso while keeping both feet planted.
    c.translate(0,dip);
    // Pacquiao-inspired ring gear, in Philippine blue, red and gold.
    this.path('M-64 44 Q0 57 62 43 L70 118 10 129 0 97 -13 129 -73 116Z','#174ca1','#102858',1);
    this.path('M0 55 L62 43 70 118 10 129 0 97Z','#c32632');
    this.path('M-61 56 L-65 111 -48 115 -43 58Z','#f3d35e');this.path('M43 59 L51 116 67 113 61 53Z','#f3d35e');
    this.path('M-73 113 L-13 125 M10 125 L70 115',null,'#efd77d',4);
    // Bare torso, with shoulder, chest and abdominal definition.
    const skin=c.createLinearGradient(-66,-90,65,45);skin.addColorStop(0,'#ce9667');skin.addColorStop(.5,'#bd8055');skin.addColorStop(1,'#945b3e');
    this.path('M-28-104 Q-52-108-68-86 L-64-45 Q-47-29-53 6 L-59 42 Q0 55 59 42 L53 6 Q47-29 64-45 L68-86 Q51-107 28-104 Q0-90-28-104Z',skin);
    this.path('M-61-76 Q-33-91-3-69 L-4-45 Q-34-35-54-52 M61-76 Q33-91 3-69 L4-45 Q34-35 54-52',null,'#82503988',2);
    this.path('M0-66 L0 27 M-28-23 Q-12-30-4-22 M4-22 Q12-30 28-23 M-25-3 Q-12-9-4-2 M4-2 Q12-9 25-3 M-22 17 Q-10 12-4 19 M4 19 Q10 12 22 17',null,'#87543777',1.8);
    this.path('M-61-42 L-42-19 -45 19 -57 39 M61-42 L42-19 45 19 57 39',null,'#77452e66',5);
    this.path('M-66 37 Q0 45 63 37 L64 57 Q0 70-65 56Z','#f0d264');
    c.fillStyle='#253451';c.font='900 13px Arial';c.textAlign='center';c.fillText('PACQUIAO',0,55);
    c.fillStyle='#fff1b4';c.font='bold 7px Arial';c.fillText('PACMAN',-31,89);
    this.path('M24 74 L42 77 42 88 24 85Z','#f5eed7');
    this.path('M24 74 L42 77 42 82 24 79Z','#16488f');
    this.path('M24 79 L42 82 42 88 24 85Z','#ce2d36');
    this.path('M24 74 L32 81 24 85Z','#fff4d9');this.ellipse(26,80,1.4,1.4,'#e0b640');
    // Neck and stylized face.
    this.path('M-19-123 L-24-93 Q0-76 24-93 L19-125Z','#ae704b');
    this.path('M-20-123 L-20-107 Q0-97 20-110 L20-130Z','#794931');
    this.ellipse(-31,-152,6,12,'#bd8057');this.ellipse(31,-152,6,12,'#a76a47');
    const face=c.createLinearGradient(-30,-190,28,-126);face.addColorStop(0,'#d39b6c');face.addColorStop(.6,'#bb7f55');face.addColorStop(1,'#955b3e');
    this.path('M-29-178 Q-32-196 0-198 Q33-196 30-175 L32-151 Q30-133 17-120 Q0-111-18-122 Q-31-134-32-151Z',face);
    this.path('M-30-165 L-34-184 -28-194 -29-200 -18-199 -12-207 -3-204 6-210 12-203 22-203 29-193 33-180 29-166 25-180 Q9-181 2-187 Q-10-178-25-182Z','#191b1b');
    this.path('M-24-193 L-11-197 M-6-199 L3-200 M11-196 L22-192',null,'#4e4840',1.5);
    this.path('M-23-160 Q-16-166-7-161 M7-161 Q16-166 23-160',null,'#29231f',3.6);
    this.path('M-22-154 Q-15-158-8-154 M8-154 Q15-158 22-154',null,'#4a3025',1.7);
    this.ellipse(-14,-154,2.3,1.8,'#201c19');this.ellipse(14,-154,2.3,1.8,'#201c19');
    this.path('M-3-154 L-7-143 Q0-138 8-143 L4-145',null,'#8b5238',2);
    this.path('M-14-135 Q-7-141 0-136 Q7-141 14-135 L12-131 Q5-133 0-131 Q-5-133-12-131Z','#30251f');
    this.path('M-11-128 Q0-125 11-128',null,'#633e2c',1.8);
    this.path('M-10-123 Q0-118 10-123 L8-115 Q0-109-8-115Z','#30251f');
    this.path('M-29-147 L-24-137 M29-147 L24-137',null,'#82503866',2);
    let left={x:-70,y:-104,scale:1,angle:-.18,punch:false},right={x:70,y:-105,scale:1,angle:.18,punch:false};
    if(trial){this.trail(trial,t);if(trial.side==='left')left=attack;else right=attack;}
    if(trial?.side==='left'){this.arm('right',right);this.arm('left',left);}else{this.arm('left',left);this.arm('right',right);}
    if(trial && extension>.75){c.globalAlpha=(extension-.75)*1.8;const y=trial.target!=='head'?15:-130;const x=direction*(trial.lane==='outside'?58:14);this.line([[x-98,y-15],[x-139,y-30]],'#e9ce9c',2);this.line([[x+95,y+4],[x+134,y+14]],'#e9ce9c',2);c.globalAlpha=1;}
    c.restore();
    const flashDuration=result?.success?360:480;
    if(result && now-result.time<flashDuration){
      const strength=Math.pow(1-(now-result.time)/flashDuration,1.5);
      const color=result.success?'177,250,67':'255,25,12';
      c.fillStyle=`rgba(${color},${(result.success ? .06 : .12)*strength})`;c.fillRect(0,0,w,h);
      const outer=Math.hypot(w/2,h/2);
      const glow=c.createRadialGradient(w/2,h/2,Math.min(w,h)*.1,w/2,h/2,outer);
      glow.addColorStop(0,`rgba(${color},0)`);
      glow.addColorStop(.55,`rgba(${color},0)`);
      glow.addColorStop(.82,`rgba(${color},${(result.success ? .22 : .32)*strength})`);
      glow.addColorStop(1,`rgba(${color},${(result.success ? .62 : .88)*strength})`);
      c.fillStyle=glow;c.fillRect(0,0,w,h);
    }
  }
}
