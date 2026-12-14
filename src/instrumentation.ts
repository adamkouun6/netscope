export async function register(){
 if(process.env.NEXT_RUNTIME==='nodejs'&&process.env.NETSCOPE_GEO_WORKER==='1'){
   const {startMonitor}=await import('./lib/server/geo-monitor');
   startMonitor();
   const {startHealth}=await import('./lib/server/app-health');
   startHealth();
   if(process.env.NETSCOPE_ANDROID==='1'){
     const {startAndroid}=await import('./lib/server/android-health');
     startAndroid();
   }
 }
}
