import {runSpeed} from './client';
self.onmessage=async ({data})=>{
  try{
    const result=await runSpeed(progress=>self.postMessage({progress}),new AbortController().signal,
      data.mode,data.id,data.streams,data.budget,data.override,data.v3?3:data.mode==='adaptive'?2.1:2);
    self.postMessage({result});
  }catch(error){
    self.postMessage({error:error instanceof Error?error.message:String(error)});
  }
};
