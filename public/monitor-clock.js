self.onmessage=({data})=>{
  if(data!==5000)return;
  self.onmessage=null;
  setInterval(()=>self.postMessage(Date.now()),data);
};
