// Run from the repository root with a dedicated test database.
const {chromium}=require('playwright')
const {spawn}=require('node:child_process')
const fs=require('node:fs'), assert=require('node:assert/strict')
const base='http://127.0.0.1:5190'
const file='data/guest-'+Date.now()+'.db'
const env={...process.env,Classroom:'true',ConnectionStrings__Postgres:process.env.MAP_TEST_POSTGRES||'',
 ConnectionStrings__Sqlite:'Data Source='+file+';Foreign Keys=True',
 MAP_DEMO_PASSWORD:crypto.randomUUID(),MAP_STUDENT_PASSWORD:crypto.randomUUID()}
async function test(){
 const browser=await chromium.launch({channel:'chrome',headless:true})
 const page=await browser.newPage()
 const peer=await browser.newPage()
 const guest=async p=>{
   await p.goto(base)
   await p.click('#guest',{timeout:5000})
   await p.waitForSelector('.card',{timeout:5000})
 }
 try{
  for(const round of [1,2]){
   const proc=spawn(process.env.MAP_DOTNET||'dotnet',['bin/Release/net8.0/NetworkMap.dll','--urls',base],{env,stdio:'inherit'})
   try{
    for(let i=0;i<100;i++){
     try{if((await fetch(base+'/health')).ok)break}catch{}
     await new Promise(r=>setTimeout(r,150))
    }
    const health=await (await fetch(base+'/health')).json()
    assert.equal(health.database,env.ConnectionStrings__Postgres?'PostgreSQL':'SQLite')
    if(round===1){
     await guest(page)
     await page.click('#create')
     await page.fill('#fields [name=name]','Гостевая карта')
     await page.click('#save')
     await page.waitForSelector('#empty button')
     await guest(peer)
     assert.equal(await peer.locator('.card').count(),2)
     await page.click('#logout')
     await page.waitForSelector('#login')
    }else{
     await guest(page)
     assert.equal(await page.locator('.card').count(),3)
     assert.equal(await page.getByText('Гостевая карта').count(),1)
     console.log('Guest isolation and persistence after restart: PASS',health)
    }
   }finally{
    proc.kill()
    if(proc.exitCode===null&&proc.signalCode===null)await new Promise(r=>proc.once('exit',r))
   }
  }
 }finally{
  await browser.close()
  for(const suffix of ['','-wal','-shm'])fs.rmSync(file+suffix,{force:true})
 }
}
test().catch(err=>{console.error(err);process.exitCode=1})
