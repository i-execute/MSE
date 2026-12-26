'use strict';

function onServiceStop(listeners,persist) {
  let stopping=false;
  function shutdown() {
    if(stopping)return;
    stopping=true;
    let done=false,idle;
    const finish=()=>{
      if(done)return;
      done=true;clearInterval(idle);
      let saved=false;
      try {saved=persist();} catch {}
      if(!saved) console.error('MSE could not persist all pending state during shutdown');
      process.exit(saved?0:1);
    };
    const active=listeners.filter(s=>s.listening);
    if(!active.length) return finish();
    idle=setInterval(()=>{for(const listener of active)listener.closeIdleConnections?.();},100);
    idle.unref();
    const deadline=setTimeout(()=>{
      for(const listener of active) listener.closeAllConnections?.();
      setImmediate(finish);
    },5000);
    deadline.unref();
    let remaining=active.length;
    for(const listener of active) {
      listener.close(()=>{if(--remaining===0) {clearTimeout(deadline);setImmediate(finish);}});
      listener.closeIdleConnections?.();
    }
  }
  process.on('SIGTERM',shutdown);process.on('SIGINT',shutdown);
}

module.exports={onServiceStop};
