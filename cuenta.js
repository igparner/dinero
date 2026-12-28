/* Cuentas (correo + teléfono), sesión de 24 horas y copia en la nube. */
'use strict';
const CFG=window.FIREBASE_CONFIG||{},CLOUD=!!(CFG.apiKey&&CFG.projectId);
const ACC_KEY='mi_dinero_claro_cuenta',SES_KEY='mi_dinero_claro_sesion',DAY_MS=864e5;
let ACC=null;try{ACC=JSON.parse(store.get(ACC_KEY))}catch(e){}
const saveAcc=()=>store.set(ACC_KEY,JSON.stringify(ACC));
const hasData=s=>!s.sample&&!!(s.debts.length||s.moves.length||s.bills.length||s.goals.length||s.inc.amt);

/* ---------- validación ---------- */
const okEmail=e=>/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
function cleanPhone(p){let d=String(p).replace(/[^\d+]/g,'');if(/^\d{8}$/.test(d))d='+503'+d;return /^\+?\d{9,15}$/.test(d)?d:''}
function checkNew(o){
  if(!okEmail(o.email))return 'Escribe un correo válido';
  if(!cleanPhone(o.phone))return 'Escribe un teléfono válido (8 dígitos, o con código de país)';
  if(CLOUD&&(o.pw||'').length<6)return 'La contraseña necesita 6 caracteres o más';
  if(CLOUD&&o.pw!==o.pw2)return 'Las contraseñas no coinciden';
  return '';
}
/* huella de la contraseña para poder entrar sin internet (nunca se guarda la contraseña) */
async function hashPw(pw,salt){
  const k=await crypto.subtle.importKey('raw',new TextEncoder().encode(pw),'PBKDF2',false,['deriveBits']);
  const b=await crypto.subtle.deriveBits({name:'PBKDF2',salt:new TextEncoder().encode(salt),iterations:150000,hash:'SHA-256'},k,256);
  return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('');
}

/* ---------- Firebase (REST) ---------- */
const MSG={EMAIL_EXISTS:'Ese correo ya tiene cuenta. Elige «Ya tengo cuenta».',INVALID_LOGIN_CREDENTIALS:'Correo o contraseña incorrectos',INVALID_PASSWORD:'Correo o contraseña incorrectos',EMAIL_NOT_FOUND:'Correo o contraseña incorrectos',
  TOO_MANY_ATTEMPTS_TRY_LATER:'Demasiados intentos. Espera unos minutos.',USER_DISABLED:'Esta cuenta está desactivada',OPERATION_NOT_ALLOWED:'Falta activar «Correo/contraseña» en Firebase',NETWORK:'No hay conexión a internet'};
const errText=e=>MSG[e.code]||'No se pudo completar ('+(e.code||e.message)+')';
async function req(url,opts){
  let r;try{r=await fetch(url,opts)}catch(e){throw Object.assign(new Error('red'),{code:'NETWORK'})}
  const j=await r.json().catch(()=>({}));
  if(!r.ok)throw Object.assign(new Error('api'),{status:r.status,code:String(j.error?.message||r.status).split(' ')[0]});
  return j;
}
const authCall=(m,body)=>req('https://identitytoolkit.googleapis.com/v1/accounts:'+m+'?key='+CFG.apiKey,{method:'POST',headers:{'Content-Type':'application/json','X-Firebase-Locale':'es'},body:JSON.stringify(body)});
let tok=null;
const keepToken=j=>{tok={v:j.idToken||j.id_token,exp:Date.now()+(+(j.expiresIn||j.expires_in)||3600)*1000};return j.refreshToken||j.refresh_token};
async function idToken(){
  if(tok&&tok.exp>Date.now()+60000)return tok.v;
  const j=await req('https://securetoken.googleapis.com/v1/token?key='+CFG.apiKey,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:'grant_type=refresh_token&refresh_token='+encodeURIComponent(ACC.rt)});
  ACC.rt=keepToken(j);saveAcc();return tok.v;
}
const docUrl=()=>'https://firestore.googleapis.com/v1/projects/'+CFG.projectId+'/databases/(default)/documents/users/'+ACC.uid;
async function cloudGet(){
  try{const j=await req(docUrl(),{headers:{Authorization:'Bearer '+await idToken()}}),f=j.fields||{};
    return {data:f.data?.stringValue,u:+(f.updatedAt?.integerValue||0),phone:f.phone?.stringValue}}
  catch(e){if(e.status===404)return null;throw e}
}
async function cloudPut(payload,u){
  await req(docUrl(),{method:'PATCH',headers:{Authorization:'Bearer '+await idToken(),'Content-Type':'application/json'},
    body:JSON.stringify({fields:{email:{stringValue:ACC.email},phone:{stringValue:ACC.phone||''},data:{stringValue:payload},updatedAt:{integerValue:String(u)}}})});
}

/* ---------- sincronización ---------- */
let syncing=false,again=false,syncT,syncState='';
const setState=t=>{syncState=t;const e=document.querySelector('#sync');if(e)e.textContent=t};
window.scheduleSync=()=>{if(!CLOUD||!ACC?.uid||S.sample)return;setState('⏳ por subir');clearTimeout(syncT);syncT=setTimeout(sync,1200)};
const exportable=()=>{const c=Object.assign({},S);['pass','owner','base','dirty','rev','contact','tab'].forEach(k=>delete c[k]);return c};
async function push(){
  const rev=S.rev||0,u=Date.now(),who=S;await cloudPut(JSON.stringify(exportable()),u);
  if(S!==who)return;S.base=u;if((S.rev||0)===rev){S.dirty=false;setState('☁️ guardado')}else again=true;persist();
}
function adopt(c){
  const tab=S.tab,owner=ACC.uid;S=normalize(JSON.parse(c.data));Object.assign(S,{owner,base:c.u,dirty:false,tab});persist();
  if(!$('#app').hidden)render();setState('☁️ guardado');
}
function chooseCopy(c){
  open(`<h3>Hay dos versiones de tus datos</h3><p class="mute">Elige cuál conservar. La otra se reemplaza.</p><p style="margin-top:8px">Nube: ${new Date(c.u).toLocaleString('es-SV')}</p>
   <div class="row wr" style="justify-content:flex-end;margin-top:14px"><button class="btn" id="useLocal">Los de este teléfono</button><button class="btn pri" id="useCloud">Los de la nube</button></div>`);
  $('#useCloud').onclick=()=>{close();adopt(c)};
  $('#useLocal').onclick=()=>{close();S.base=c.u;save()};
}
async function sync(){
  if(!CLOUD||!ACC?.uid||S.sample||S.owner!==ACC.uid||$('#app').hidden)return;
  if(syncing){again=true;return}
  if(dlg.open){clearTimeout(syncT);syncT=setTimeout(sync,3000);return}
  syncing=true;
  try{
    const c=await cloudGet();
    if(dlg.open){again=true}
    else if(c&&c.data&&c.u!==S.base){if(S.dirty&&hasData(S))chooseCopy(c);else adopt(c)}
    else if(S.dirty||!c)await push();
    else setState('☁️ guardado');
  }catch(e){
    if(['TOKEN_EXPIRED','INVALID_REFRESH_TOKEN','USER_NOT_FOUND','USER_DISABLED'].includes(e.code)){syncing=false;return lock()}
    setState(e.status===403?'⚠️ revisar permisos de la nube':'📴 sin conexión');
  }
  syncing=false;if(again){again=false;scheduleSync()}
}

/* deja en el teléfono los datos de la cuenta que entra, sin mezclar con los de otra persona */
function claim(uid){
  if(S.owner&&S.owner!==uid){
    store.set(KEY+'_'+S.owner,JSON.stringify(S));
    let old=null;try{old=JSON.parse(store.get(KEY+'_'+uid))}catch(e){}
    S=normalize(old);
  }
  if(S.sample){const p=S.pass;S=blank();S.pass=p}
  if(S.owner!==uid){S.owner=uid;S.base=0;S.dirty=hasData(S)}
  persist();
}
async function useAccount(j,email,pw,phone){
  const salt=uid()+uid();
  ACC={uid:j.localId,email,phone:phone||(ACC?.uid===j.localId?ACC.phone:''),salt,hash:await hashPw(pw,salt),rt:keepToken(j)};
  saveAcc();claim(ACC.uid);
  if(!ACC.phone){try{ACC.phone=(await cloudGet())?.phone||'';saveAcc()}catch(e){}}
}
async function register(email,phone,pw){
  const j=await authCall('signUp',{email,password:pw,returnSecureToken:true});
  await useAccount(j,email,pw,phone);
  S.dirty=true;persist();
  authCall('sendOobCode',{requestType:'VERIFY_EMAIL',idToken:j.idToken}).catch(()=>{});
}

/* ---------- sesión de 24 horas ---------- */
const sessionOk=()=>+store.get(SES_KEY)>Date.now();
function enter(fresh){
  if(fresh)store.set(SES_KEY,String(Date.now()+DAY_MS));
  $('#lock').hidden=true;$('#lock').innerHTML='';$('#app').hidden=false;render();
  if(ACC?.uid)sync();else offerOld();
}
function lock(){store.set(SES_KEY,'0');tok=null;if(dlg.open)close();$('#app').hidden=true;$('#main').innerHTML='';$('#lock').hidden=false;authView()}

/* ---------- pantallas de acceso ---------- */
function authView(mode){
  mode=mode||(ACC?.uid||S.owner?'login':CLOUD&&!hasData(S)?'register':'local');
  const inp=(id,label,type,auto,val='')=>`<label class="f" for="${id}">${label}</label><input id="${id}" type="${type}" autocomplete="${auto}" value="${esc(val)}" required>`;
  const link=(to,t)=>`<button type="button" class="btn sm" data-go="${to}" style="margin-top:8px">${t}</button>`;
  const views={
    local:['Entrar',inp('pw','Clave de acceso','password','current-password'),'Entrar',CLOUD&&!hasData(S)?link('register','Crear mi cuenta')+' '+link('login','Ya tengo cuenta'):''],
    login:['Iniciar sesión',inp('em','Correo','email','email',ACC?.email)+inp('pw','Contraseña','password','current-password'),'Entrar',link('forgot','Olvidé mi contraseña')+' '+link('other','Otra cuenta')],
    register:['Crear cuenta',inp('em','Correo','email','email')+inp('ph','Teléfono','tel','tel')+inp('pw','Contraseña (6 o más)','password','new-password')+inp('pw2','Repite la contraseña','password','new-password'),'Crear cuenta',link('login','Ya tengo cuenta')],
    forgot:['Recuperar contraseña',inp('em','Correo de tu cuenta','email','email',ACC?.email),'Enviarme el enlace',link('login','Volver')]
  };
  const[title,fields,go,links]=views[mode];
  $('#lock').innerHTML=`<form id="authForm" class="card" style="width:min(360px,100%);text-align:center"><div style="font-size:40px">🌡️</div><h1>Mi Dinero Claro</h1><p class="mute">${title} · la sesión dura 24 horas</p><div style="text-align:left">${fields}</div><p id="authMsg" role="alert" class="tb" style="margin-top:8px"></p><button class="btn pri" style="width:100%">${go}</button><div>${links}</div></form>`;
  const form=$('#authForm'),msg=(t,good)=>{const m=$('#authMsg');if(m){m.textContent=t;m.className=good?'tg':'tb'}};
  form.onclick=e=>{const to=e.target.closest('[data-go]')?.dataset.go;if(!to)return;
    if(to==='other'){ACC=null;store.set(ACC_KEY,'null');return authView('register')}
    if(!CLOUD)return;authView(to)};
  form.onsubmit=async e=>{
    e.preventDefault();const v=id=>$('#'+id)?.value||'',email=v('em').trim().toLowerCase(),pw=v('pw'),button=form.querySelector('.pri');
    if(mode==='local'){if(pw===S.pass)return enter(true);return msg('Clave incorrecta')}
    if(!CLOUD)return msg('Falta configurar la nube (config.js)');
    button.disabled=true;msg('Un momento…',true);
    try{
      if(mode==='forgot'){await authCall('sendOobCode',{requestType:'PASSWORD_RESET',email});msg('Si existe una cuenta con ese correo, te llegará un enlace para cambiar la contraseña. Revisa también el spam.',true)}
      else if(mode==='register'){const bad=checkNew({email,phone:v('ph'),pw,pw2:v('pw2')});if(bad)msg(bad);else{await register(email,cleanPhone(v('ph')),pw);return enter(true)}}
      else{
        try{const j=await authCall('signInWithPassword',{email,password:pw,returnSecureToken:true});await useAccount(j,email,pw);return enter(true)}
        catch(err){
          /* sin internet: se valida contra la huella guardada en este teléfono */
          if(err.code==='NETWORK'&&ACC?.uid&&ACC.email===email&&S.owner===ACC.uid&&await hashPw(pw,ACC.salt)===ACC.hash)return enter(true);
          throw err;
        }
      }
    }catch(err){msg(errText(err))}
    button.disabled=false;
  };
}

/* ---------- «completa tus datos» para quien ya usaba la app ---------- */
function accountBanner(){
  if(ACC?.uid||S.sample||(!CLOUD&&S.contact))return '';
  return `<div class="card warn row wr" role="status"><div><b>📩 Completa tus datos</b><br><small>${CLOUD?'Agrega correo y teléfono para poder recuperar tu contraseña. Tus registros se conservan.':'Agrega tu correo y teléfono.'}</small></div><span>${CLOUD?btn('linkacc','Ya tengo cuenta')+' ':''}${btn('complete','Completar','','pri')}</span></div>`;
}
F.linkacc=()=>{lock();authView('login')};
F.complete=()=>{
  const fields=[['email','Correo','email',S.contact?.email||''],['phone','Teléfono','tel',S.contact?.phone||'']];
  if(CLOUD)fields.push(['pw','Crea tu contraseña (6 o más)','password',''],['pw2','Repite la contraseña','password','']);
  form('Completa tus datos',fields,o=>{
    o.email=o.email.toLowerCase();const bad=checkNew(o);if(bad){toast(bad);return false}
    if(!CLOUD){S.contact={email:o.email,phone:cleanPhone(o.phone)};return}
    toast('Creando tu cuenta…');
    register(o.email,cleanPhone(o.phone),o.pw).then(()=>{close();enter(true);toast('Cuenta creada. Revisa tu correo para verificarlo.')}).catch(e=>toast(errText(e)));
    return false;
  });
};
F.pass=()=>{form('Cambiar contraseña',[['old','Contraseña actual','password',''],['nw','Nueva (6 o más)','password','']],o=>{
  if(o.nw.length<6){toast('La nueva necesita 6 caracteres o más');return false}
  if(!ACC?.uid){if(o.old!==S.pass){toast('La clave actual no es correcta');return false}S.pass=o.nw;return}
  (async()=>{const j=await authCall('signInWithPassword',{email:ACC.email,password:o.old,returnSecureToken:true});
    const n=await authCall('update',{idToken:j.idToken,password:o.nw,returnSecureToken:true});
    ACC.rt=keepToken(n);ACC.salt=uid()+uid();ACC.hash=await hashPw(o.nw,ACC.salt);saveAcc();close();toast('Contraseña cambiada')})().catch(e=>toast(errText(e)));
  return false;
})};

/* ---------- arranque ---------- */
const checkSession=()=>{if(!$('#app').hidden&&!sessionOk())lock()};
setInterval(checkSession,30000);
document.addEventListener('visibilitychange',()=>{if(document.hidden)return;checkSession();if(!$('#app').hidden&&!dlg.open){render();sync()}});
addEventListener('online',()=>sync());
if(sessionOk()&&(ACC?.uid?S.owner===ACC.uid:!S.owner))enter();else authView();
