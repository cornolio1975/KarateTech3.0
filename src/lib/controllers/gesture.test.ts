import { describe, expect, it } from 'vitest';
import { GestureDecoder, type ControllerProfile } from './gesture';
const profile: ControllerProfile = {version:1,name:'test fixture',mapping:{L1:4,L2:7,R1:2,R2:9},chordMs:150,activation:.65,release:.25};
const frame = (...indices:number[]) => Array.from({length:10},(_,i)=>indices.includes(i)?1:0);
describe('wireless gesture decoder',()=>{
  for (const [buttons,colour,value] of [
    [[4],'AKA',1],[[7],'AKA',2],[[4,7],'AKA',3],
    [[2],'AO',1],[[9],'AO',2],[[2,9],'AO',3]
  ] as const) {
    it('decodes '+colour+' '+value+' once',()=>{
      const d=new GestureDecoder(profile);
      expect(d.poll(frame(),0)).toEqual([]);
      const first=d.poll(frame(...buttons),10);
      const second=d.poll(frame(...buttons),160);
      expect([...first,...second]).toEqual([{colour,value}]);
      expect(d.poll(frame(...buttons),500)).toEqual([]);
    });
  }
  it('combines overlapping presses without awarding singles',()=>{
    const d=new GestureDecoder(profile);d.poll(frame(),0);
    expect(d.poll(frame(4),10)).toEqual([]);
    expect(d.poll(frame(4,7),100)).toEqual([{colour:'AKA',value:3}]);
    expect(d.poll(frame(4,7),200)).toEqual([]);
  });
  it('ignores unrelated buttons',()=>{
    const d=new GestureDecoder(profile);d.poll(frame(),0);
    expect(d.poll(frame(0,1,3,5,6,8),200)).toEqual([]);
  });
  it('requires neutral after reset',()=>{
    const d=new GestureDecoder(profile);d.poll(frame(),0);d.poll(frame(4),10);d.reset();
    expect(d.poll(frame(4),200)).toEqual([]);
    expect(d.poll(frame(4),400)).toEqual([]);
    d.poll(frame(),410);d.poll(frame(4),420);
    expect(d.poll(frame(4),570)).toEqual([{colour:'AKA',value:1}]);
  });
});
