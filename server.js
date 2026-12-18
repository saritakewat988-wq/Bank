// Khel server: sirf nakli paisa
const http=require('http'),fs=require('fs'),crypto=require('crypto'),path=require('path');
const at=f=>path.join(__dirname,f),items=require('./stamps.json');
const SB=process.env.SUPABASE_URL,SK=process.env.SUPABASE_KEY;
const sh={apikey:SK,'Content-Type':'application/json'};if((SK||'').startsWith('eyJ'))sh.Authorization='Bearer '+SK;
let db={users:{},tx:[]},q=Promise.resolve();
const save=()=>{const body=JSON.stringify([{id:'main',data:db}]);
  q=q.then(()=>fetch(SB+'/rest/v1/kv',{method:'POST',headers:{...sh,Prefer:'resolution=merge-duplicates'},body}).then(r=>{if(!r.ok)console.log('SAVE FAIL',r.status)})).catch(e=>console.log('SAVE FAIL',e.message))};
async function init(){const r=await fetch(SB+'/rest/v1/kv?id=eq.main&select=data',{headers:sh});
  if(!r.ok)throw new Error('Database load nahi hua: '+r.status);const j=await r.json();if(j[0])db=j[0].data}
const hash=(pin,salt)=>crypto.scryptSync(pin,salt,32).toString('hex');
const sessions={},fails={};
function checkPin(acct,pin){
  const u=db.users[acct],f=fails[acct]||(fails[acct]={n:0,t:0});
  if(Date.now()<f.t)throw 'Bahut galat koshish. 1 minute rukiye.';
  if(!u||hash(String(pin),u.salt)!==u.pin){if(++f.n>=5){f.n=0;f.t=Date.now()+60000}throw 'Account number ya PIN galat hai.'}
  f.n=0;
}
const bal=a=>db.tx.reduce((n,x)=>n+(x.to===a?x.amt:0)-(x.from===a?x.amt:0),8080);
const login=a=>{const t=crypto.randomBytes(24).toString('hex');sessions[t]=a;return{token:t}};
const otps={};
const {BREVO_KEY,MAIL_FROM}=process.env;
async function sendMail(to,code){
  if(!BREVO_KEY)return console.log('TEST MODE OTP '+to+': '+code);
  const r=await fetch((process.env.BREVO_URL||'https://api.brevo.com')+'/v3/smtp/email',{method:'POST',headers:{'api-key':BREVO_KEY,'content-type':'application/json'},
    body:JSON.stringify({sender:{email:MAIL_FROM,name:'Anime Post Bank'},to:[{email:to}],subject:'OTP (nakli paisa wala game)',textContent:'Aapka OTP: '+code+' (5 minute tak chalega)'})});
  if(!r.ok){console.log('MAIL FAIL',r.status,await r.text());throw 0}
}
function api(url,b,me){
  if(url==='/api/otp'){
    const email=String(b.email||'').trim().toLowerCase();
    if(!/^[^\s@,;<>]+@[^\s@,;<>]+\.[a-z]{2,}$/.test(email))throw 'Sahi email likhiye.';
    if(otps[email]&&Date.now()-otps[email].at<60000)throw '1 minute baad dobara bhejein.';
    const code=String(crypto.randomInt(100000,1000000));
    otps[email]={code,at:Date.now(),n:0};
    return sendMail(email,code).then(()=>({ok:true}),()=>{delete otps[email];return{error:'Email nahi gaya. Server ki mail setting check karein.'}});
  }
  if(url==='/api/verify'){
    const email=String(b.email||'').trim().toLowerCase(),o=otps[email];
    if(!o||Date.now()-o.at>300000||o.n>=5)throw 'OTP expire ho gaya. Naya mangayein.';
    if(String(b.otp)!==o.code){o.n++;throw 'Galat OTP.'}
    let a=Object.keys(db.users).find(k=>db.users[k].email===email);
    if(!a){
      const name=String(b.name||'').trim().slice(0,30),pin=String(b.pin);
      if(!name||!/^\d{4}$/.test(pin))throw 'Naye account ke liye naam aur 4 ank ka PIN likhiye.';
      do a=String(crypto.randomInt(1e9,1e10));while(db.users[a]);
      const salt=crypto.randomBytes(8).toString('hex');
      db.users[a]={email,name,salt,pin:hash(pin,salt)};save();
    }
    delete otps[email];return login(a);
  }
  if(!me)throw 'Login karein.';
  if(url==='/api/send'){
    const to=String(b.to),amt=Number(b.amt);
    if(to===me||!db.users[to])throw 'Receiver ka account number galat hai.';
    if(!Number.isInteger(amt)||amt<1||amt>bal(me))throw 'Raqam galat hai ya balance kam hai.';
    db.tx.push({from:me,to,amt,t:Date.now()});save();
  }
  if(url==='/api/buy'){
    const i=Number(b.item),x=items[i];checkPin(me,b.pin);
    if(!x||db.tx.some(t=>t.from===me&&t.item===i))throw 'Ye stamp nahi le sakte.';
    if(x.p>bal(me))throw 'Balance kam hai.';
    db.tx.push({from:me,to:'STORE',amt:x.p,item:i,t:Date.now()});save();
  }
  return{acct:me,name:db.users[me].name,bal:bal(me),
    items:items.map((x,i)=>({n:x.n,p:x.p,own:db.tx.some(t=>t.from===me&&t.item===i)})),
    history:db.tx.filter(t=>t.from===me||t.to===me).reverse()};
}
init().then(()=>http.createServer((req,res)=>{
  const send=(c,type,body)=>{res.writeHead(c,{'Content-Type':type});res.end(body)};
  if(req.method==='POST'){
    let s='';req.on('data',d=>{s+=d;if(s.length>2000)req.destroy()});
    req.on('end',async()=>{try{
      send(200,'application/json',JSON.stringify(await api(req.url,JSON.parse(s||'{}'),sessions[req.headers.authorization])));
    }catch(e){send(400,'application/json',JSON.stringify({error:typeof e==='string'?e:'Galat request.'}))}});
    return;
  }
  const m=/^\/img\/stamp(\d{1,2})\.jpg$/.exec(req.url);
  if(m&&items[m[1]-1])return send(200,'image/jpeg',Buffer.from(items[m[1]-1].img,'base64'));
  if(req.url==='/')return fs.readFile(at('index.html'),(e,d)=>e?send(404,'text/plain','Nahi mila'):send(200,'text/html; charset=utf-8',d));
  return send(404,'text/plain','Nahi mila');
}).listen(process.env.PORT||3000,'0.0.0.0',()=>console.log('Server chalu')),e=>{console.log(e.message);process.exit(1)});
