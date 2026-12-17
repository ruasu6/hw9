// No cookies or server uploads: page bytes and work-in-progress stay in this origin's IndexedDB.
export function createSessionStore(indexedDB = globalThis.indexedDB) {
  let opened;
  const db=()=>opened ||= new Promise((resolve,reject)=>{
    if(!indexedDB) {reject(Error('瀏覽器不支援 IndexedDB，無法暫存進度。'));return;}
    const request=indexedDB.open('mistake-lab-work',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('work');
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(Error('無法開啟本機暫存，請檢查瀏覽器儲存設定。'));
    request.onblocked=()=>reject(Error('暫存資料庫被其他分頁占用，請關閉其他本站分頁後重試。'));
  });
  const transact=async(mode,action)=>{
    const database=await db();
    return new Promise((resolve,reject)=>{
      const tx=database.transaction('work',mode);
      let request;
      try {request=action(tx.objectStore('work'));}catch(error){reject(error);return;}
      tx.oncomplete=()=>resolve(request?.result);
      tx.onerror=tx.onabort=()=>reject(Error('暫存失敗，可能儲存空間不足；目前畫面資料尚未備份。'));
    });
  };
  return {get:key=>transact('readonly',s=>s.get(key)),put:(key,value)=>transact('readwrite',s=>s.put(value,key)),delete:key=>transact('readwrite',s=>s.delete(key))};
}

// Serialize and snapshot writes so a slow, older save cannot overwrite newer editing.
export function createSessionWriter(store) {
  let queue=Promise.resolve();
  return value=>{
    const snapshot=structuredClone(value);
    const pending=queue.catch(()=>{}).then(()=>store.put('session',snapshot));
    queue=pending;
    return pending;
  };
}
