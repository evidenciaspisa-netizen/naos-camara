'use strict';
// NAOS camera companion v29. No storage, analytics, uploads or Apps Script credentials.
const CH='naos-camera-v30', $=id=>document.getElementById(id);
const marcaVersion=$('naosVersion');if(marcaVersion)marcaVersion.textContent='NAOS · CÁMARA V33';
const p=new URLSearchParams(location.hash.slice(1));
const nonce=p.get('n')||'', parentOrigin=p.get('o')||'', requested=p.get('m')||'';
const parent=window.opener;
let connected=false,mode='',limit=0,accepted=0,total=0,seq=0,stream=null,scanner=null,scannerStarted=false;
let canSeal=false,sealSelected=false,exception=null,lastRead='',lastSeen=0;
let starting=false,capturing=false,pending=null,retryTimer=null,helloTimer=null,ended=false,docMode=false,backupURL='',backupNeeded=false,esperaAgotada=false;
function state(text,cls=''){const e=$('estado');e.textContent=text;e.className=cls;}
function toggle(id,show){$(id).hidden=!show;}
function trustworthyOrigin(s){try{const u=new URL(s),h=u.hostname;return u.origin===s&&u.protocol==='https:'&&!u.port&&(h==='script.google.com'||h==='script.googleusercontent.com'||/^[a-z0-9-]+-script\.googleusercontent\.com$/i.test(h));}catch(_){return false;}}
function send(type,data={}){if(!parent||!trustworthyOrigin(parentOrigin))return false;try{parent.postMessage({channel:CH,nonce,type,...data},parentOrigin);return true;}catch(_){return false;}}
function count(){if(!mode)return;$('contador').textContent=total+' / '+(mode==='scan'?40:10);toggle('contador',true);}
function photoAvailable(){return accepted<limit&&(sealSelected?canSeal:!(canSeal&&total>=9));}
function sealCaption(){$('sello').textContent=sealSelected?'✓ Próxima foto: LAYOUT SELLADO (HD)':'📄 Marcar próxima foto como layout sellado';}
function qualityCaption(){$('modo').textContent=docMode?'📄 Documento HD · 2560 px / 95 %':'📦 Mercancía · 1920 px / 90 %';}
function signal(){try{navigator.vibrate?.(70)}catch(_){}}

// V32.2 — bloquea visualmente el visor mientras NAOS confirma el dato.
// Se mantienen el stream y el lector activos; las lecturas ya están
// descartadas por el guard pending/exception hasta recibir respuesta.
let naosEsperaPanel=null,naosEsperaTitulo=null,naosEsperaDetalle=null,naosEsperaAyuda=null;
function actualizarVisorEspera(){
 const bloqueado=!ended&&(!!pending||(mode==='scan'&&!!exception));
 // Ocultar la imagen del lector/video en sí, no depender de superponer el aviso.
 // La opacidad y visibilidad conservan las dimensiones y el stream de cámara.
 $('visor').classList.toggle('naos-visor-ocupado',bloqueado);
 if(!bloqueado){
  if(naosEsperaPanel)naosEsperaPanel.hidden=true;
  return;
 }
 if(!naosEsperaPanel){
  const visor=$('visor');visor.style.position='relative';visor.style.isolation='isolate';
  const panel=document.createElement('div');panel.id='naosEsperaPanel';
  panel.setAttribute('role','status');panel.setAttribute('aria-live','polite');panel.setAttribute('aria-atomic','true');
  Object.assign(panel.style,{position:'absolute',inset:'0',zIndex:'1000',background:'#102538',color:'#e8f2ff',display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'safe center',padding:'12px',gap:'8px',textAlign:'center',overflowWrap:'anywhere',overflowY:'auto'});
  const label=document.createElement('strong');label.textContent='⏳ ESPERA';Object.assign(label.style,{color:'#f4a10b',fontSize:'19px',letterSpacing:'.06em'});
  const titulo=document.createElement('strong');Object.assign(titulo.style,{fontSize:'clamp(20px,5vw,30px)',lineHeight:'1.15'});
  const detalle=document.createElement('div');Object.assign(detalle.style,{color:'#ffd38d',fontWeight:'700',fontSize:'18px',maxWidth:'100%'});
  const ayuda=document.createElement('div');Object.assign(ayuda.style,{color:'#c7d9e8',fontSize:'15px',lineHeight:'1.35',maxWidth:'320px'});
  panel.append(label,titulo,detalle,ayuda);visor.appendChild(panel);
  naosEsperaPanel=panel;naosEsperaTitulo=titulo;naosEsperaDetalle=detalle;naosEsperaAyuda=ayuda;
 }
 const foto=pending?.type==='photo';
 const fuera=!!exception&&!pending;
 const entrega=mode==='scan'?String(pending?.data?.delivery||exception||''):'';
 naosEsperaTitulo.textContent=fuera?'CONFIRMA LA EXCEPCIÓN':esperaAgotada?'ESPERANDO CONFIRMACIÓN':foto?'GUARDANDO FOTOGRAFÍA':'VALIDANDO DELIVERY';
 naosEsperaDetalle.textContent=entrega;naosEsperaDetalle.hidden=!entrega;
 naosEsperaAyuda.textContent=fuera?'Confirma u omite el delivery con los botones de abajo.':esperaAgotada?'Espera o usa Reintentar envío. No repitas la captura.':foto?'Espera antes de tomar otra fotografía.':'No escanees otro código hasta que vuelva a aparecer la cámara.';
 $('visor').hidden=false;naosEsperaPanel.hidden=false;
}

function buttons(){
 actualizarVisorEspera();
 const live=connected&&!ended&&!pending&&!backupNeeded&&!capturing&&!starting;
 toggle('activar',live&&!stream&&!scannerStarted&&accepted<limit&&!exception);
 toggle('modo',live&&mode!=='scan'&&!!stream&&photoAvailable()&&!sealSelected);
 toggle('sello',live&&mode!=='scan'&&canSeal&&accepted<limit);
 toggle('capturar',live&&mode!=='scan'&&!!stream&&photoAvailable());
 toggle('archivo',live&&mode==='scan'&&!scannerStarted&&!exception&&accepted<limit);
 toggle('excepcion',live&&!!exception);
 toggle('reintentar',!!pending&&esperaAgotada);toggle('sinConfirmar',!!pending&&esperaAgotada);$('volver').disabled=starting||capturing||!!pending;
 count();sealCaption();qualityCaption();
}
function clearBackup(){if(backupURL){URL.revokeObjectURL(backupURL);backupURL='';}toggle('respaldo',false);}
function showBackup(blob){clearBackup();if(!blob)return;backupURL=URL.createObjectURL(blob);$('respaldo').href=backupURL;$('respaldo').download='evidencia-naos-'+Date.now()+'.jpg';toggle('respaldo',true);}
function stopMedia(){
 const tracks=stream&&stream.getTracks();if(tracks)tracks.forEach(t=>t.stop());stream=null;
 $('video').srcObject=null;toggle('video',false);toggle('zoomBox',false);
 if(scanner){const old=scanner;scanner=null;const stop=scannerStarted?Promise.resolve().then(()=>old.stop()).catch(()=>{}):Promise.resolve();scannerStarted=false;return stop.then(()=>{try{old.clear()}catch(_){};toggle('reader',false);});}
 return Promise.resolve();
}
let libPromise=null;
function library(){if(window.Html5Qrcode)return Promise.resolve();if(libPromise)return libPromise;libPromise=new Promise((resolve,reject)=>{
 const s=document.createElement('script');s.src='https://cdnjs.cloudflare.com/ajax/libs/html5-qrcode/2.3.8/html5-qrcode.min.js';s.crossOrigin='anonymous';s.referrerPolicy='no-referrer';s.onload=resolve;s.onerror=()=>reject(Error('No se cargó el lector de códigos. Revisa la conexión.'));document.head.appendChild(s);
}).catch(e=>{libPromise=null;throw e});return libPromise;}
function startPayload(type,data,blob=null){
 if(pending||ended)return;
 pending={type,seq:++seq,data,blob};esperaAgotada=false;
 if(blob)showBackup(blob);
 state(type==='photo'?'Entregando fotografía al formulario…':'Validando delivery en BITACORA…');
 sendPending();buttons();
}
function sendPending(){
 if(!pending||ended)return;
 const q=pending;esperaAgotada=false;send(q.type,{seq:q.seq,...q.data});
 clearTimeout(retryTimer);retryTimer=setTimeout(()=>{
  if(!pending)return;
  esperaAgotada=true;state('Esperando confirmación de NAOS. Si el teléfono dejó la pestaña original en pausa, vuelve a ella sin cerrarla y regresa aquí. Puedes reintentar sin duplicar.','warn');
  buttons();
 },4500);
}
function configureZoom(){
 const track=stream&&stream.getVideoTracks()[0];if(!track||!track.getCapabilities)return;
 try{const cap=track.getCapabilities().zoom;if(!cap||!Number.isFinite(cap.min)||!Number.isFinite(cap.max)||cap.max<=cap.min)return;
  const z=$('zoom');z.min=cap.min;z.max=cap.max;z.step=cap.step||0.1;z.value=track.getSettings().zoom??cap.min;$('zoomValor').textContent=Number(z.value).toFixed(1)+'×';toggle('zoomBox',true);
  z.oninput=async()=>{try{await track.applyConstraints({advanced:[{zoom:Number(z.value)}]});$('zoomValor').textContent=Number(z.value).toFixed(1)+'×';}catch(_){state('Este dispositivo no admitió ese acercamiento.','warn');}};
 }catch(_){}
}
async function startCamera(){
 if(!connected||ended||starting||capturing||pending||exception||accepted>=limit||stream||scannerStarted)return;
 starting=true;buttons();state('Activando cámara…');toggle('visor',true);
 try{
  if(mode==='scan'){
   await library();if(ended)return;toggle('reader',true);
   scanner=new Html5Qrcode('reader');
   await scanner.start({facingMode:'environment'},{fps:12,qrbox:(w,h)=>({width:Math.max(50,Math.floor(w*.8)),height:Math.max(50,Math.floor(Math.min(h*.7,w*.43)))})},async text=>{
    if(!connected||ended||!scannerStarted)return;
    const d=String(text).trim(),now=Date.now(),repeat=d===lastRead&&now-lastSeen<1500;
    // No reenviar el mismo código mientras permanezca frente a la cámara.
    if(d===lastRead){lastSeen=now;if(repeat)return;}
    if(pending||capturing||exception||backupNeeded||accepted>=limit)return;
    lastRead=d;lastSeen=now;
    if(!/^(?=.{4,25}$)[0-9#]+$/.test(d)){state('Código leído, pero no coincide con el formato de delivery.','warn');return;}
    startPayload('scan',{delivery:d});
   },()=>{});
   scannerStarted=true;
   if(ended){await stopMedia();return;}
   state('Apunta al código QR o de barras. La cámara seguirá abierta mientras registras los deliveries.');
  }else{
   if(!navigator.mediaDevices?.getUserMedia)throw Error('El navegador no permite cámara en este contexto.');
   let media;try{media=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:3840},height:{ideal:2160}}});}
   catch(e){if(e.name!=='OverconstrainedError')throw e;media=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'}}});}
   if(ended){media.getTracks().forEach(t=>t.stop());return;}
   stream=media;$('video').srcObject=media;toggle('video',true);await $('video').play();configureZoom();
   state(sealSelected?'Enfoca el layout firmado y sellado.':'Enfoca la mercancía o documento y captura.');
  }
 }catch(e){await stopMedia();if(!ended)state('No se pudo abrir la cámara: '+(e.message||String(e))+'. Revisa permisos de este sitio o vuelve a NAOS para la selección desde el teléfono.','warn');}
 finally{starting=false;buttons();}
}
async function take(){
 if(!connected||ended||pending||capturing||!stream||!photoAvailable())return;
 const video=$('video'),active=stream;if(video.readyState<2){state('Espera a que aparezca la imagen de la cámara.','warn');return;}
 capturing=true;buttons();let bitmap=null;
 try{
  let source=video;if(typeof ImageCapture==='function')try{const original=await new ImageCapture(active.getVideoTracks()[0]).takePhoto();bitmap=await createImageBitmap(original);source=bitmap;}catch(_){}
  if(ended||stream!==active)return;
  const w=bitmap?bitmap.width:video.videoWidth,h=bitmap?bitmap.height:video.videoHeight;if(!w||!h)throw Error('No hay imagen disponible.');
  const hd=sealSelected||docMode,k=Math.min(1,(hd?2560:1920)/Math.max(w,h));
  const c=document.createElement('canvas');c.width=Math.round(w*k);c.height=Math.round(h*k);c.getContext('2d',{alpha:false}).drawImage(source,0,0,c.width,c.height);
  const blob=await new Promise((r,j)=>c.toBlob(b=>b?r(b):j(Error('No se pudo capturar la foto.')),'image/jpeg',hd?.95:.90));
  if(ended||stream!==active)return;
  if(!blob.size||blob.size>10000000)throw Error('La fotografía no debe exceder 10 MB.');
  startPayload('photo',{blob,hd,seal:sealSelected,width:c.width,height:c.height},blob);
 }catch(e){state(e.message||String(e),'warn');}
 finally{bitmap?.close();capturing=false;buttons();}
}
async function scanFile(){
 const input=$('inputArchivo'),f=input.files&&input.files[0];input.value='';if(!f||pending||capturing||starting||ended||exception||backupNeeded||accepted>=limit||scannerStarted)return;
 if(f.size>10000000||!f.type.startsWith('image/')){state('Selecciona una imagen válida de hasta 10 MB.','warn');return;}
 capturing=true;buttons();let reader;
 try{await library();toggle('visor',true);toggle('reader',true);reader=new Html5Qrcode('reader');const d=String(await reader.scanFile(f,true)).trim();if(!/^(?=.{4,25}$)[0-9#]+$/.test(d))throw Error('El código leído no tiene formato de delivery.');startPayload('scan',{delivery:d});}
 catch(e){state('No se pudo leer el código de la foto: '+(e.message||String(e)),'warn');}
 finally{try{reader?.clear()}catch(_){};toggle('reader',false);capturing=false;buttons();}
}
async function finish(notify=true){
 if(ended)return;ended=true;clearInterval(helloTimer);clearTimeout(retryTimer);
 if(notify)send('finish');await stopMedia();clearBackup();buttons();
 state('Listo. Regresa a la pestaña de NAOS si el navegador no vuelve automáticamente.','ok');
 try{parent?.focus();window.close();}catch(_){}
}
window.addEventListener('message',e=>{
 if(e.origin!==parentOrigin||e.source!==parent)return;
 const d=e.data;if(!d||d.channel!==CH||d.nonce!==nonce)return;
 if(d.type==='init'&&!connected){
  if(d.mode!==requested||!['scan','photo','seal'].includes(d.mode)||!Number.isInteger(d.limit)||d.limit<1||!Number.isInteger(d.total)||d.total<0||d.total+d.limit>(d.mode==='scan'?40:10))return;
  mode=d.mode;limit=d.limit;total=d.total;canSeal=mode!=='scan'&&d.canSeal===true;sealSelected=mode==='seal'&&canSeal;connected=true;clearInterval(helloTimer);
  $('titulo').textContent=mode==='scan'?'Escaneo continuo de deliveries':'Evidencias fotográficas';
  $('volver').textContent=mode==='scan'?'Terminar escaneo y volver':'Terminar fotos y volver';
  buttons();state('Cámara lista para iniciar.');startCamera();return;
 }
 if(d.type==='cancel'){finish(false);return;}
 if(d.type!=='ack'||!pending||d.seq!==pending.seq||typeof d.ok!=='boolean')return;
 clearTimeout(retryTimer);
 const q=pending;pending=null;esperaAgotada=false;
 if(!d.ok){exception=null;backupNeeded=!!q.blob||d.stop===true;state(String(d.message||'NAOS rechazó el resultado. Revisa la carga.')+' '+(q.blob?'Descarga el respaldo antes de volver.':d.stop?'Vuelve a NAOS para revisar.':'Puedes continuar con otro delivery.'),'warn');if(!q.blob)clearBackup();if(backupNeeded)stopMedia().then(buttons);else buttons();return;}
 if(q.type!=='photo'&&d.needsConfirmation===true){
  exception=String(d.delivery||q.data.delivery);$('excepcionTexto').textContent=exception+' · '+String(d.message||'Fuera de programación');
  state('⚠ Delivery fuera de programación. Confirma u omite para continuar.','warn');buttons();return;
 }
 exception=null;
 if(q.type!=='photo'&&d.skipped===true){state('Delivery omitido. Apunta al siguiente código.','warn');buttons();return;}
 accepted++;if(Number.isInteger(d.total))total=d.total;
 if(d.persisted===false){backupNeeded=true;state(q.blob?'La foto llegó al formulario, pero no se confirmó el respaldo local. Descárgala antes de regresar.':'Delivery registrado, pero el respaldo local no está confirmado. Vuelve a NAOS sin cerrarlo.','warn');stopMedia().then(buttons);return;}
 clearBackup();signal();
 if(q.type!=='photo')state('✓ '+String(d.message||d.delivery||'Delivery registrado')+(accepted>=limit?' · Límite alcanzado.':' · Escanea el siguiente.'),'ok');
 else{
  canSeal=d.canSeal===true;if(d.sealed===true){sealSelected=false;docMode=false;}
  state('✓ '+(d.sealed?'Layout sellado registrado.':'Fotografía recibida en el borrador.')+(accepted>=limit?' Límite alcanzado.':canSeal&&total>=9?' Reserva la última foto para el layout sellado.':' Puedes tomar otra foto.'),'ok');
 }
 // Al llegar al máximo se libera la cámara, no se cierra la pantalla automáticamente.
 if(accepted>=limit)stopMedia().then(buttons);else buttons();
});
$('activar').onclick=startCamera;
$('capturar').onclick=take;
$('archivo').onclick=()=>$('inputArchivo').click();$('inputArchivo').onchange=scanFile;
$('modo').onclick=()=>{if(mode!=='scan'&&!pending&&!capturing&&!sealSelected){docMode=!docMode;buttons();}};
$('sello').onclick=()=>{if(mode==='scan'||!canSeal||pending||capturing)return;sealSelected=!sealSelected;state(sealSelected?'La próxima captura será el layout firmado y sellado en HD.':'Modo de evidencias normales.');buttons();};
function decide(confirmar){if(!exception||pending||ended)return;const delivery=exception;startPayload('decision',{delivery,confirm:confirmar});}
$('confirmarEx').onclick=()=>decide(true);$('omitirEx').onclick=()=>decide(false);
$('reintentar').onclick=()=>{sendPending();buttons();};
function confirmarSalida(mensaje){
 return new Promise(resolve=>{
  const d=$('naosConfirm');$('naosConfirmMessage').textContent=mensaje;
  const finish=v=>{d.close();d.oncancel=null;$('naosConfirmNo').onclick=null;$('naosConfirmYes').onclick=null;resolve(v);};
  $('naosConfirmNo').onclick=()=>finish(false);$('naosConfirmYes').onclick=()=>finish(true);
  d.oncancel=e=>{e.preventDefault();finish(false);};d.showModal();$('naosConfirmNo').focus();
 });
}
$('sinConfirmar').onclick=async()=>{if(!pending||!esperaAgotada)return;if(!await confirmarSalida('Puede que NAOS haya recibido el resultado aunque no se confirmó. Si es una foto, descarga el respaldo antes de salir. Verifica en NAOS antes de repetir.'))return;pending=null;finish();};
$('volver').onclick=async()=>{if(pending)return;if(backupNeeded&&!await confirmarSalida('Comprueba el respaldo y el registro recibido antes de salir.'))return;finish();};
window.addEventListener('pagehide',()=>{if(stream)stream.getTracks().forEach(t=>t.stop());if(scanner&&scannerStarted)try{scanner.stop().catch(()=>{});}catch(_){};});
if(window.top!==window.self||!parent||!trustworthyOrigin(parentOrigin)||!(/^[a-f0-9]{32}$/.test(nonce))||!['scan','photo','seal'].includes(requested)){
 state('Abre este módulo pulsando Cámara desde el formulario NAOS. No es una aplicación de registro independiente.','warn');$('volver').onclick=()=>window.close();
}else{
 send('hello');helloTimer=setInterval(()=>{if(!connected){send('hello');state('Esperando a NAOS. Mantén abierta la pestaña original.','warn');}},2500);
}
