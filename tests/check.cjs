// Run from the project directory after a Release build. Uses an isolated database.
const {spawn,execFileSync}=require('node:child_process'), fs=require('node:fs'), assert=require('node:assert/strict')
const portable=process.argv.includes('--portable')
const dot=portable?'./NetworkMap.exe':process.env.MAP_DOTNET||'dotnet'
const args=portable?[]:['bin/Release/net8.0/NetworkMap.dll']
const base='http://127.0.0.1:5189'
const file='data/test-'+Date.now()+'.db'
const env={...process.env,Classroom:'false',ConnectionStrings__Postgres:process.env.MAP_TEST_POSTGRES||'',ConnectionStrings__Sqlite:'Data Source='+file+';Foreign Keys=True',MAP_DEMO_PASSWORD:crypto.randomUUID(),MAP_STUDENT_PASSWORD:crypto.randomUUID()}
execFileSync(dot,[...args,'--seed'],{env,stdio:'inherit'})
const proc=spawn(dot,[...args,'--urls',base],{env,stdio:'inherit'})
const sleep=n=>new Promise(r=>setTimeout(r,n))
function client(){
 const cookies=new Map()
 let token=''
 return async (path,method='GET',body,status=200,csrf=true)=>{
  const res=await fetch(base+'/api/'+path,{method,headers:{'Content-Type':'application/json','Cookie':[...cookies.values()].join('; '),'X-CSRF':csrf?token:''},body:JSON.stringify(body)})
  for(const cookie of res.headers.getSetCookie())cookies.set(cookie.split('=')[0],cookie.split(';')[0])
  const text=await res.text()
  assert.equal(res.status,status,method+' '+path+' '+res.status+' '+text.slice(0,200))
  const value=text?JSON.parse(text):null
  if(path==='session')token=value.token
  return value
 }
}
async function auth(user){
 const api=client()
 await api('session')
 await api('login','POST',{login:user,password:env['MAP_'+user.toUpperCase()+'_PASSWORD']},204)
 assert.equal((await api('session')).login,user)
 return api
}
async function test(){
 for(let n=0;n<100;n++){try{await fetch(base+'/api/session');break}catch{await sleep(100)}}
 await client()('maps','GET',undefined,401)
 const api=await auth('demo'), other=await auth('student')
 const list=await api('maps')
 const big=await api('maps/'+list.find(x=>x.count===100).id)
 assert.equal(big.nodes.length,100);assert.equal(big.links.length,150)
 await api('maps','POST',{name:'X'},403,false)
 const m=async name=>'maps/'+(await api('maps','POST',{name})).id
 const a=await m('A'), b=await m('B')
 await api(a,'PUT',{name:'  Офис  ',description:'Тест'})
 assert.equal((await api(a)).name,'Офис')
 const d={name:'PC',ip:'2001:db8::1',kind:'pc',x:-10,y:15}
 const node=async (url,kind)=>api(url+'/nodes','POST',{...d,kind})
 const p=await node(a,'pc'), q=await node(a,'router'), r=await node(a,'switch'), s=await node(b,'server')
 assert.equal((await api(b)).nodes.length,1)
 assert.equal((await api(a)).nodes.length,3)
 console.log('1 OK')
 const np=a+'/nodes/'+p.id
 await api(np,'PUT',{...d,kind:'other',description:'<b>text</b>',name:'PC 2'})
 assert.equal((await api(a)).nodes.find(x=>x.id===p.id).kind,'other')
 for(const fields of [{ip:'127.1'},{ip:'256.1.1.1'},{ip:'[::1]'},{name:'  '},{name:'a'.repeat(101)},{description:'x'.repeat(2001)},{x:null},{kind:'bad'}])
  await api(np,'PUT',{...d,...fields},400)
 console.log('2 OK')
 const path=a+'/links'
 const edge={a:p.id,b:q.id,kind:'wifi',label:'Wi-Fi'}
 const l=await api(path,'POST',edge)
 const lp=path+'/'+l.id
 await api(lp,'PUT',{...edge,a:r.id,b:p.id,kind:'wired',label:'LAN'})
 assert.equal((await api(a)).links[0].label,'LAN')
 await api(lp,'DELETE',undefined,204)
 assert.equal((await api(a)).nodes.length,3)
 assert.equal((await api(a)).links.length,0)
 console.log('3 OK')
 const cable=await api(path,'POST',edge)
 for(const change of [{},{a:q.id,b:p.id},{a:q.id},{b:s.id},{b:'missing'},{label:'x'.repeat(101)}])
  await api(path,'POST',{...edge,...change},400)
 console.log('4 OK')
 await api(np+'/position','PUT',{x:-332.5,y:0})
 assert.equal((await api(a)).nodes.find(x=>x.id===p.id).x,-332.5)
 console.log('6 API OK')
 for(const [path,method,data] of [[a,'GET'],[a,'PUT',{name:'x'}],[a,'DELETE'],[np,'PUT',d],[np,'DELETE'],[np+'/position','PUT',{x:0,y:0}],[a+'/nodes','POST',d],[a+'/links','POST',edge],[a+'/links/'+cable.id,'PUT',edge],[a+'/links/'+cable.id,'DELETE']])
  await other(path,method,data,404)
 assert(!(await other('maps')).some(x=>'maps/'+x.id===a))
 await api(b+'/nodes/'+p.id,'DELETE',undefined,404)
 console.log('9 OK')
 await api(path,'POST',{...edge,a:r.id})
 await api(np,'DELETE',undefined,204)
 const remaining=await api(a)
 assert.equal(remaining.nodes.length,2);assert.equal(remaining.links.length,1)
 await api(a,'DELETE',undefined,204)
 await api(a,'GET',undefined,404);assert.equal((await api(b)).nodes.length,1)
 await api(b,'DELETE',undefined,204)
 console.log('8 OK')
 await api('logout','POST',undefined,204)
 await api('maps','GET',undefined,401)
 if(process.argv.includes('--ui'))await require('./ui.cjs')(base,env.MAP_DEMO_PASSWORD,big.id)
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{
 proc.kill()
 await sleep(500)
 for(const suffix of ['','-wal','-shm'])fs.rmSync(file+suffix,{force:true})
})
