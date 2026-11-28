// One measured minute per module. The test checks the audible outputs of the
// production processors, including the silent intervals and recalled settings.
import assert from 'node:assert/strict';
import verb from '../../src/js/modules/verb/index.js';
import comp from '../../src/js/modules/comp/index.js';
import tape from '../../src/js/modules/tape/index.js';

const rate=48000, frames=128;
function exercise(definition) {
    const d=definition.createDSP({sampleRate:rate,bufferSize:frames});
    const isComp=definition===comp,isRoom=definition===verb;
    const left=d.inputs.inL??d.inputs.audioL??d.inputs.audio;
    const right=d.inputs.inR??d.inputs.audioR;
    const outL=d.outputs.outL??d.outputs.out, outR=d.outputs.outR;
    d.onInputConnected(isRoom?'audioR':'inR');
    const dc=[0,0,0,0], count=[0,0], subnormalSeconds=new Set();
    let peak=0, energy=0, quietPeak=0, tailPeak=0, subnormal=0;
    let worstDryError=0, wetEnergy=0, previousSecond=-1;
    for(let at=0;at<60*rate;at+=frames) {
        const sec=Math.floor(at/rate), polarity=sec<10?1:-1;
        const hot=(sec>=20&&sec<30)||(sec>=40&&sec<50);
        const dry=sec>=32&&sec<34;
        if(sec!==previousSecond){
            if(isComp) Object.assign(d.params, {color:sec<10?2:sec<20?3:sec>=40&&sec<48?sec%4:2+sec%2,mode:hot?sec%3:0,
                threshold:hot?.2:1,makeup:hot?.8:.4,mix:1,bypass:Number(sec>=30&&sec<36),attack:0,release:.15,ratio:hot?.7:0});
            else if(isRoom) Object.assign(d.params,{mode:sec>=30&&sec<32?0:sec<10?1:sec<20?2:1+sec%2,time:hot?sec%2:1,
                damp:hot?sec%2:1,mix:dry?0:1,modDepth:hot?.75:0,preDelay:hot?50:0,lowCut:hot?240:20});
            else Object.assign(d.params,{recordMode:Number(!(sec>=30&&sec<32)),mix:dry?0:1,time:0,feedback:hot?.995:sec<20?.4:0,
                drive:1,age:hot?.8:0,wow:hot?.85:0,crinkle:hot?1:0,lowCut:hot?.75:0,headMode:hot?sec%5:0});
            previousSecond=sec;
        }
        for(let i=0;i<frames;i++){
            const t=(at+i)/rate;
            const hit=(at+i)%12000<800;
            const tone=3*Math.sin(2*Math.PI*733*t);
            left[i]=sec<20?polarity*(isComp?2.5:.25):hot?Math.max(-7, Math.min(7, tone+3*(hit?1:-.25))):dry?tone:0;
            right[i]=sec<20?-polarity*(isComp?1.75:.25):hot?-left[i]+.5:dry?-.75*tone:0;
        }
        d.process();
        for(let i=0;i<frames;i++){
            const secAt=(at+i)/rate;
            const l=outL[i],r=outR[i],max=Math.max(Math.abs(l),Math.abs(r));
            assert.ok(Number.isFinite(max)&&max<=5,definition.id+' invalid audio');
            for(const x of [l,r]) if(x&&Math.abs(x)<2**-126){subnormal++;subnormalSeconds.add(sec); }
            peak=Math.max(peak,max);energy+=l*l+r*r;
            if(secAt<20&&secAt%10>=8){const part=secAt>=10?1:0;dc[part*2]+=l;dc[part*2+1]+=r;count[part]++;}
            if(secAt>=36.1&&secAt<40)quietPeak=Math.max(quietPeak,max);
            if(secAt>=55)tailPeak=Math.max(tailPeak,max);
            if(secAt>32.5&&secAt<33.9)worstDryError=Math.max(worstDryError,Math.abs(l-left[i]),Math.abs(r-right[i]));
            if(hot)wetEnergy+=l*l+r*r;
        }
    }
    const means=dc.map((s,i)=>s/count[Math.floor(i/2)]);
    const result={module:definition.id,peakV:peak,rmsV:Math.sqrt(energy/(2*60*rate)),dcMeansV:means,
        dryErrorV:worstDryError,reenabledSilentPeakV:quietPeak,finalPeakV:tailPeak,subnormalSamples:subnormal,subnormalSeconds:[...subnormalSeconds]};
    console.log(JSON.stringify(result));
    assert.ok(wetEnergy>rate*.02);
    assert.ok(means.every(m=>Math.abs(m)<.002),'settled constant-input DC');
    assert.equal(worstDryError,0,'settled true dry/bypass');
    assert.ok(quietPeak<.002,'stored state after reactivation');
    assert.equal(tailPeak,0,'final silent tail');
    assert.equal(subnormal,0,'subnormal audio frames');
}
for(const definition of [verb,comp,tape]) exercise(definition);

// Saturated feedback can sustain AC oscillation even with DC excitation. Average
// the last 30 seconds, as in the historical fixture, rather than a fraction of a repeat.
const saturated=tape.createDSP({sampleRate:rate,bufferSize:frames});
Object.assign(saturated.params,{recordMode:1,time:0,feedback:1,mix:1,drive:1,lowCut:0,age:0,wow:0,crinkle:0,headMode:0});
saturated.onInputConnected('inR'); saturated.inputs.audio.fill(.25); saturated.inputs.inR.fill(-.25);
let sumL=0,sumR=0,sumSquares=0,peak=0,measured=0;
for(let at=0;at<60*rate;at+=frames){
    saturated.process();
    if(at<30*rate) continue;
    for(let i=0;i<frames;i++){
        const l=saturated.outputs.out[i],r=saturated.outputs.outR[i];
        assert.ok(Number.isFinite(l)&&Number.isFinite(r));
        sumL+=l;sumR+=r;sumSquares+=l*l+r*r;peak=Math.max(peak,Math.abs(l),Math.abs(r));measured++;
    }
}
console.log('TAPE Studio ±0.25 V at maximum feedback, final 30 s', {dcL:sumL/measured,dcR:sumR/measured,rms:Math.sqrt(sumSquares/(2*measured)),peak});
assert.ok(peak<=5&&Math.abs(sumL/measured)<.002&&Math.abs(sumR/measured)<.002);

function amplitude(buffer,hz) {
    let re=0,im=0;
    for(let i=0;i<buffer.length;i++){const p=2*Math.PI*i*hz/rate;re+=buffer[i]*Math.cos(p);im+=buffer[i]*Math.sin(p);}
    return 2*Math.hypot(re,im)/buffer.length;
}
for(const color of [1,2,3]){
    for(const [hz,volts] of [[1000,4.5],[12000,1],[18000,1]]){
        const size=4800,d=comp.createDSP({sampleRate:rate,bufferSize:size});
        Object.assign(d.params,{color,mode:0,ratio:0,threshold:1,makeup:.4,mix:1});
        for(let i=0;i<size;i++)d.inputs.inL[i]=volts*Math.sin(2*Math.PI*i*hz/rate);
        for(let b=0;b<6;b++)d.process();
        const fundamental=amplitude(d.outputs.outL,hz),gain=20*Math.log10(fundamental/volts);
        const third=hz===1000?20*Math.log10(amplitude(d.outputs.outL,3000)/fundamental):undefined;
        console.log('COMP', {color,hz,gainDb:gain,thirdDbc:third});
        if(hz>=12000)assert.ok(Math.abs(gain)<.2,'open treble gain');
        if(hz===1000&&color===2)assert.ok(third>-40&&third< -25);
    }
}
for(const recordMode of [0,1]){
    const size=4800,d=tape.createDSP({sampleRate:rate,bufferSize:size});
    Object.assign(d.params,{recordMode,time:0,feedback:0,mix:1,drive:1,age:0,lowCut:0,wow:0,crinkle:0,headMode:0});
    for(let i=0;i<size;i++)d.inputs.audio[i]=3*Math.sin(2*Math.PI*10000*i/rate);
    for(let b=0;b<6;b++)d.process();
    const alias=20*Math.log10(amplitude(d.outputs.out,18000)/amplitude(d.outputs.out,10000));
    console.log('TAPE 10 kHz tone, 18 kHz foldback', {recordMode,aliasDbc:alias});
    if(recordMode)assert.ok(alias< -60);
}
