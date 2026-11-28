// Run with Node. Full-wet room impulse at 48 kHz, Schroeder T20 at 1 kHz,
// followed by the center-channel frequency response of Dirty relative to Small.
import assert from 'node:assert/strict';
import verb from '../../src/js/modules/verb/index.js';
const rate = 48000, block = 128;
function impulse(mode, time, damp) {
    const d = verb.createDSP({sampleRate:rate,bufferSize:block});
    Object.assign(d.params,{mode,time,damp,mix:1});
    const l = new Float32Array(2*rate), r = new Float32Array(2*rate);
    d.inputs.audioL[0] = 1;
    for (let at=0; at<l.length; at+=block) {
        d.process(); d.inputs.audioL[0]=0;
        l.set(d.outputs.outL,at); r.set(d.outputs.outR,at);
    }
    return [l,r];
}
function bandpass(a,hz) {
    const w=2*Math.PI*hz/rate, alpha=Math.sin(w)/(2*Math.SQRT2);
    const b=alpha/(1+alpha), a1=-2*Math.cos(w)/(1+alpha), a2=(1-alpha)/(1+alpha);
    let x1=0,x2=0,y1=0,y2=0;
    return a.map(x=>{const y=b*(x-x2)-a1*y1-a2*y2; x2=x1;x1=x;y2=y1;y1=y;return y;});
}
function rt60(a) {
    const band=bandpass(bandpass(a,1000),1000);
    const e=new Float64Array(band.length);
    let energy=0;
    for(let i=e.length-1;i>=0;i--) {energy+=band[i]**2;e[i]=energy;}
    let n=0,sx=0,sy=0,sxx=0,sxy=0;
    for(let i=0;i<e.length;i++){
        const db=10*Math.log10(e[i]/energy);
        if(db > -5 || db < -25) continue;
        const t=i/rate; n++; sx+=t; sy+=db; sxx+=t*t; sxy+=t*db;
    }
    return -60*(sxx-sx*sx/n)/(sxy-sx*sy/n);
}
function midGain(channels,f) {
    let re=0,im=0;
    for(let i=0;i<channels[0].length;i++){
        const v=.5*(channels[0][i]+channels[1][i]);
        const p=2*Math.PI*i*f/rate; re+=v*Math.cos(p); im+=v*Math.sin(p);
    }
    return Math.hypot(re,im);
}
for(const mode of [1,2]) for(const time of [0,.5,1]) for(const damp of [0,.5,1]) {
    const estimated=impulse(mode,time,damp).map(rt60);
    const expected=.12+.43*time;
    console.log('Room', {mode,time,damp,rt60s:estimated.map(x=>+x.toFixed(3))});
    for(const x of estimated) assert.ok(Math.abs(x-expected)<Math.max(.015,.125*expected));
}
const small=impulse(1,.5,.5),dirty=impulse(2,.5,.5);
for(const hz of [1000,4000,8000,12000,16000]){
    const gain=20*Math.log10(midGain(dirty,hz)/midGain(small,hz));
    console.log('Dirty relative to Small, mid channel:',hz,gain.toFixed(2),'dB');
    if(hz===8000)assert.ok(Math.abs(gain+3.0103)<.1);
    if(hz===16000)assert.ok(gain< -15);
}
