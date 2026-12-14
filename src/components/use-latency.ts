import {useEffect,useRef,useState} from 'react';
import {quickLatency} from '@/lib/client';

export function useLatency(active:boolean){
  const [latency,setLatency]=useState<Awaited<ReturnType<typeof quickLatency>>|null>(null);
  const [measuring,setMeasuring]=useState(false);
  const probe=useRef<AbortController|null>(null);
  const checked=useRef(0);
  async function measure(short=false) {
    if(probe.current||document.hidden)return;
    const controller=new AbortController();
    probe.current=controller;
    setMeasuring(true);
    try {
      const sample=await quickLatency(controller.signal,short);
      if(!controller.signal.aborted){
        checked.current=Date.now();
        setLatency(sample);
      }
    } finally {
      if(probe.current===controller){probe.current=null;setMeasuring(false)}
    }
  }
  useEffect(()=>{
    if(!active)return;
    function cancel(){
      probe.current?.abort();
      probe.current=null;
      setMeasuring(false);
    }
    function sync(){
      if(document.hidden)cancel();
      else if(Date.now()-checked.current>=60000)void measure(true);
    }
    const timer=setTimeout(sync,350);
    document.addEventListener('visibilitychange',sync);
    return ()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',sync);cancel()};
  },[active]);
  return {latency,measuring,measure};
}
