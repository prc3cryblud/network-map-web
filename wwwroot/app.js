'use strict'
const $ = s=>document.querySelector(s), by=id=>document.getElementById(id)
const shapes={
 pc:'M3 4H21V17H3ZM12 17V21M8 21H16',
 server:'M3 3H21V10H3ZM3 14H21V21H3ZM7 6.5H8M7 17.5H8M16 6.5H17M16 17.5H17',
 switch:'M2 9H22V19H2ZM6 14H7M11 14H12M16 14H18M5 5H19',
 router:'M3 14H21V21H3ZM7 17.5H8M12 17.5H13M12 14V11M8.8 8A4.6 4.6 0 0 1 15.2 8M5.5 5A9 9 0 0 1 18.5 5',
 other:'M12 2 21 7V17L12 22 3 17V7ZM3 7 12 12 21 7M12 12V22',
 maps:'M3 3H10V10H3ZM14 3H21V10H14ZM3 14H10V21H3ZM14 14H21V21H14Z',
 search:'M18 10.5A7.5 7.5 0 1 1 3 10.5A7.5 7.5 0 1 1 18 10.5M16 16L21 21',
 filter:'M3 7H8M12 7H21M3 17H13M17 17H21M8 4V10M17 14V20',
 down:'M6 9L12 15 18 9',next:'M9 6L15 12 9 18',right:'M4 12H20M14 6L20 12 14 18',
 plus:'M4 12H20M12 4V20',minus:'M4 12H20',close:'M5 5L19 19M5 19L19 5',
 check:'M21 12A9 9 0 1 1 3 12A9 9 0 1 1 21 12M8 12L11 15 16 9',
 exit:'M10 3H4V21H10M9 12H21M16 7L21 12 16 17',
 pen:'M4 16L17 3 21 7 8 20 3 21ZM14 6L18 10',
 trash:'M3 6H21M9 6V3H15V6M5 6L6 21H18L19 6M10 10V17M14 10V17',
 link:'M10 14L14 10M8 11L5 14A4 4 0 0 0 11 20L14 17M10 7L13 4A4 4 0 0 1 19 10L16 13',
 fit:'M4 9V4H9M15 4H20V9M20 15V20H15M9 20H4V15'
}
const devices={pc:'Компьютер',server:'Сервер',router:'Маршрутизатор',switch:'Коммутатор',other:'Другое'}
const kinds={wired:'Проводное',wifi:'Беспроводное',other:'Другое'}
function icon(k){
 return '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+shapes[k]+'"/></svg>'
}
const glyph=k=>'<span class="glyph '+k+'">'+icon(k)+'</span>'
const esc=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'","&#39;")
const options=(o,v)=>Object.entries(o).map(([k,t])=>'<option value="'+esc(k)+'" '+(k===v?'selected':'')+'>'+esc(t)+'</option>').join('')
document.querySelectorAll('i[data-icon]').forEach(i=>i.outerHTML=icon(i.dataset.icon))
const board=by('board'), filter=by('filter'), query=by('query'), form=by('form'), modal=by('modal')
let token, map, selected, mode='', first, drag, pending, saving=false, toastTimer
let scale=1, tx=0, ty=0
let visible=[], lines=[], lookup=new Map()
const endpoint=()=>'/maps/'+map.id
function toast(text){
 clearTimeout(toastTimer)
 by('toast').textContent=text
 by('toast').hidden=false
 toastTimer=setTimeout(()=>by('toast').hidden=true,5000)
}
async function api(path,method='GET',body){
 const res=await fetch('/api'+path,{method,headers:{'Content-Type':'application/json','X-CSRF':token||''},body:JSON.stringify(body)})
 if(res.status===401){location.replace(location.pathname);throw Error('Войдите заново.')}
 if(res.status===204)return
 const value=await res.json().catch(()=>null)
 if(!res.ok)throw Error(value?.error || (res.status===404?'Объект не найден. Обновите карту.':'Проверьте данные и повторите попытку.'))
 return value
}
window.addEventListener('unhandledrejection',e=>toast(e.reason.message))
function status(text='',bad=false){
 by('status').classList.toggle('bad',bad)
 by('status').innerHTML=(!text&&map?icon('check')+'Сохранено':esc(text))
 by('retry').hidden=!bad
}
async function start(){
 const session=await api('/session')
 token=session.token
 by('guest').hidden=by('guestNote').hidden=!session.classroom
 by('auth').hidden=!!session.login
 $('main').hidden=!session.login
 if(!session.login){cover();return}
 by('user').textContent=session.login
 $('.avatar').textContent=session.login[0]
 await route()
}
by('guest').onclick=async()=>{
 by('guest').disabled=true
 try{await api('/guest','POST');await start()}
 catch(err){$('#login .error').textContent=err.message}
 finally{by('guest').disabled=false}
}
by('login').onsubmit=async e=>{
 e.preventDefault()
 try{
  await api('/login','POST',Object.fromEntries(new FormData(e.target)))
  e.target.reset()
  await start()
 }catch(err){$('#login .error').textContent=err.message}
}
function canLeave(){
 if(!pending)return true
 toast(saving?'Дождитесь сохранения позиции.':'Сначала повторите сохранение позиции.')
 return false
}
by('logout').onclick=async()=>{
 if(!canLeave())return
 await api('/logout','POST')
 location.replace(location.pathname)
}
window.onbeforeunload=e=>{if(pending){e.preventDefault();e.returnValue=''}}
by('back').onclick=()=>{if(canLeave()) location.hash=''}
window.onhashchange=()=>{if($('main').hidden)return;if(!canLeave()){history.replaceState(null,'','#'+map.id);return}route()}
async function route(){
 const id=location.hash.slice(1)
 if(modal.open)modal.close()
 if(id && /^[a-f0-9]{32}$/.test(id)){
  try{
   const next=await api('/maps/'+id)
   if(location.hash!=='#'+id)return
   map=next
   by('editor').hidden=by('crumb').hidden=false
   by('library').hidden=true
   by('mapname').textContent=map.name
   by('mapname').title=map.description
   query.value=filter.value=''
   by('results').hidden=by('clear').hidden=true
   resetMode();status();render();fit()
   return
  }catch(err){toast(err.message);history.replaceState(null,'',location.pathname)}
 }
 map=null
 by('editor').hidden=by('crumb').hidden=true
 by('library').hidden=false
 status()
 const maps=await api('/maps')
 const cards=by('cards')
 cards.innerHTML=maps.length?'':'<p>Здесь появятся ваши схемы. Создайте первую карту.</p>'
 for(const m of maps){
  const card=document.createElement('article')
  card.className='card';card.tabIndex=0
  card.innerHTML='<div class="row">'+glyph('maps').replace('glyph maps','glyph router')+'<span class="space"></span><button aria-label="Изменить" title="Изменить">'+icon('pen')+'</button><button aria-label="Удалить" title="Удалить">'+icon('trash')+'</button></div><h2>'+esc(m.name)+'</h2><p>'+esc(m.description)+'</p><footer class="row">Узлов: '+m.count+'<span class="space"></span>'+new Date(m.updated).toLocaleString('ru',{dateStyle:'short',timeStyle:'short'})+'</footer>'
  card.onclick=e=>{if(!e.target.closest('button'))location.hash=m.id}
  card.onkeydown=e=>{if(e.key==='Enter'&&e.target===card)location.hash=m.id}
  const [edit,remove]=card.querySelectorAll('button')
  edit.onclick=()=>editMap(m)
  remove.onclick=()=>confirmRemove('map',m)
  cards.append(card)
 }
}
function dialog(title,fields,onSave,onRemove,button='Сохранить'){
 if(!canLeave())return
 $('#form h2').textContent=title
 by('fields').innerHTML=fields
 $('#form .error').textContent=''
 by('remove').hidden=!onRemove
 by('remove').onclick=onRemove||null
 by('save').textContent=button
 by('save').classList.toggle('red',button==='Удалить')
 form.onsubmit=async e=>{
  e.preventDefault()
  const data=Object.fromEntries(new FormData(form))
  by('save').disabled=true
  try{
   await onSave(data)
   modal.close()
  }catch(err){$('#form .error').textContent=err.message}
  finally{by('save').disabled=false}
 }
 if(!modal.open)modal.showModal()
}
document.querySelectorAll('.cancel').forEach(el=>el.onclick=()=>modal.close())
const nameField=o=>'<label>Название<input name="name" required maxlength="100" value="'+esc(o.name)+'"></label>'
const desc=o=>'<label>Описание<textarea name="description" rows="3" maxlength="2000">'+esc(o.description)+'</textarea></label>'
const select=(key,title,o,v)=>'<label>'+title+'<select name="'+key+'" required>'+options(o,v)+'</select></label>'
function editMap(m={}){
 dialog(m.id?'Свойства карты':'Новая карта',nameField(m)+desc(m),async data=>{
  const saved=await api('/maps'+(m.id?'/'+m.id:''),m.id?'PUT':'POST',data)
  if(!m.id)location.hash=saved.id
  else if(map){map.name=saved.name;map.description=saved.description;by('mapname').textContent=map.name;by('mapname').title=map.description}
  else await route()
 },m.id?()=>confirmRemove('map',m):null)
}
function update(type,item){
 const idx=map[type].findIndex(x=>x.id===item.id)
 if(idx===-1)map[type].push(item)
 else map[type][idx]=item
 if(type==='nodes'&&filter.value&&item.kind!==filter.value)filter.value=''
 resetMode();selected=item.id;render();status()
}
function editNode(n){
 const coord=key=>'<label>'+key.toUpperCase()+'<input type="number" step="any" name="'+key+'" required value="'+n[key]+'"></label>'
 dialog(n.id?'Свойства узла':'Новый узел',nameField(n)+select('kind','Тип устройства',devices,n.kind||filter.value)+'<label>IP-адрес<input name="ip" placeholder="IPv4 или IPv6" value="'+esc(n.ip)+'"></label><div class="row">'+coord('x')+coord('y')+'</div>'+desc(n),async data=>{
  data.x=Number(data.x);data.y=Number(data.y)
  const saved=await api(endpoint()+'/nodes'+(n.id?'/'+n.id:''),n.id?'PUT':'POST',data)
  update('nodes',saved)
  if(!onScreen(saved))focusNode(saved)
 },n.id?()=>confirmRemove('nodes',n):null)
}
function editLink(l){
 const choices=Object.fromEntries(map.nodes.map((n,i)=>[n.id,(i+1)+'. '+n.name+(n.ip?' · '+n.ip:'')]))
 dialog(l.id?'Свойства связи':'Новая связь',select('a','Первый узел',choices,l.a)+select('b','Второй узел',choices,l.b)+select('kind','Тип соединения',kinds,l.kind)+'<label>Подпись<input name="label" maxlength="100" value="'+esc(l.label)+'"></label>'+desc(l),async data=>{
  update('links',await api(endpoint()+'/links'+(l.id?'/'+l.id:''),l.id?'PUT':'POST',data))
 },l.id?()=>confirmRemove('links',l):null)
}
function confirmRemove(type,item){
 const isMap=type==='map', isNode=type==='nodes'
 const title=isMap?'Удалить карту?':isNode?'Удалить узел?':'Удалить связь?'
 const msg=isMap?'Вместе с картой «'+esc(item.name)+'» удалятся все её узлы и связи.':isNode?'Будет удалён узел «'+esc(item.name)+'». Связей, которые удалятся вместе с ним: '+map.links.filter(l=>[l.a,l.b].includes(item.id)).length+'.':'Узлы останутся на карте.'
 dialog(title,'<p>'+msg+'</p>',async()=>{
  await api(isMap?'/maps/'+item.id:endpoint()+'/'+type+'/'+item.id,'DELETE')
  if(isMap){if(map)location.hash='';else await route();return}
  if(isNode)map.nodes=map.nodes.filter(n=>n.id!==item.id)
  map.links=map.links.filter(l=>isNode?l.a!==item.id&&l.b!==item.id:l.id!==item.id)
  resetMode();render();status()
 },null,'Удалить')
}
by('create').onclick=()=>editMap()
by('editmap').onclick=()=>editMap(map)

function nodeHTML(n){
 return '<div class="node '+(selected===n.id?'selected':'')+'" data-id="'+n.id+'" style="left:'+n.x+'px;top:'+n.y+'px" title="'+esc(n.name)+' · '+esc(n.ip||devices[n.kind])+'">'+glyph(n.kind)+'<div><b>'+esc(n.name)+'</b><small>'+esc(n.ip||devices[n.kind])+'</small></div></div>'
}
function wire(g,l,dict){
 const a=dict.get(l.a), b=dict.get(l.b)
 const dx=b.x-a.x,dy=b.y-a.y
 let cx=a.x+dx/2,cy=a.y+dy/2
 let d='M'+a.x+' '+a.y+' L'+b.x+' '+b.y
 if(Math.abs(dx)>224 && Math.abs(dy)>104){
  // Rounded dogleg between rows, with tangents at each end.
  const rx=Math.sign(dx)*14, ry=Math.sign(dy)*14
  d='M'+a.x+' '+a.y+' V'+(cy-ry)+' q0 '+ry+' '+rx+' '+ry+' H'+(b.x-rx)+' q'+rx+' 0 '+rx+' '+ry+' V'+b.y
 }
 g.querySelectorAll('path').forEach(p=>p.setAttribute('d',d))
 if(l.label)g.querySelector('g').setAttribute('transform','translate('+cx+' '+cy+')')
}
function edgeHTML(l){
 const label=l.label||''
 const t=label.length>14?label.slice(0,13)+'…':label,w=t.length*8+18
 return '<g class="edge '+l.kind+(selected===l.id?' selected':'')+'" data-id="'+l.id+'"><title>'+esc(l.label||kinds[l.kind])+'</title><path stroke="transparent" stroke-width="18" fill="none"/><path class="wire"/>'+(t?'<g><rect x="'+(-w/2)+'" y="-12" width="'+w+'" height="24" rx="8"/><text text-anchor="middle" y="4">'+esc(t)+'</text></g>':'')+'</g>'
}
function draw(svg,links,dict){
 svg.innerHTML=links.map(edgeHTML).join('')
 links.forEach((l,i)=>wire(svg.children[i],l,dict))
}
function render(){
 visible=map.nodes.filter(n=>!filter.value||n.kind===filter.value)
 lookup=new Map(visible.map(n=>[n.id,n]))
 lines=map.links.filter(l=>lookup.has(l.a)&&lookup.has(l.b))
 by('nodes').innerHTML=visible.map(nodeHTML).join('')
 draw(by('edges'),lines,lookup)
 by('counts').textContent='Узлов: '+visible.length+'　·　Связей: '+lines.length
 by('empty').hidden=!!visible.length||!!mode
 if(!visible.length){
  by('empty').innerHTML=icon('maps')+(map.nodes.length?'<h2>Нет подходящих узлов</h2><button class="box">Сбросить фильтр</button>':'<h2>Добавьте первый узел</h2><p>Задайте тип устройства, название и координаты.</p><button class="primary">Добавить узел</button>')
  $('#empty button').onclick=()=>{if(map.nodes.length){filter.value='';filter.onchange()}else editNode(center())}
 }
 by('connect').disabled=visible.length<2
}
function transform(){
 by('world').style.transform='translate('+tx+'px,'+ty+'px) scale('+scale+')'
 let step=22*scale
 while(step<14)step*=2
 while(step>35)step/=2
 board.style.backgroundSize=step+'px '+step+'px'
 board.style.backgroundPosition=(tx-step/2)+'px '+(ty-step/2)+'px'
 by('percent').textContent=+(scale*100).toFixed(1)+'%'
}
function point(x,y){return {x:Math.round((x-tx)/scale),y:Math.round((y-ty)/scale)}}
function center(){return point(board.clientWidth/2,board.clientHeight/2)}
function onScreen(n){
 const x=n.x*scale+tx,y=n.y*scale+ty
 return x>110*scale && x<board.clientWidth-110*scale && y>90+38*scale && y<board.clientHeight-85-38*scale
}
function fit(){
 const xs=visible.map(n=>n.x),ys=visible.map(n=>n.y)
 const l=visible.length?Math.min(...xs):0,r=visible.length?Math.max(...xs):0
 const t=visible.length?Math.min(...ys):0,b=visible.length?Math.max(...ys):0
 const w=board.clientWidth,h=board.clientHeight
 const left=by('keys').hidden?30:222
 const room=w-2*left
 scale=Math.min(1.1,room/(r-l+230),(h-188)/(b-t+100))
 if(!Number.isFinite(scale)||scale<=0)scale=.1
 tx=w/2-(l/2+r/2)*scale;ty=h/2+6-(t/2+b/2)*scale
 transform()
}
function zoom(next,x=board.clientWidth/2,y=board.clientHeight/2){
 next=Math.min(5,Math.max(Math.min(scale,.025),next))
 tx=x-(x-tx)*next/scale;ty=y-(y-ty)*next/scale;scale=next
 transform()
}
by('fit').onclick=fit
by('in').onclick=()=>zoom(scale*1.25)
by('out').onclick=()=>zoom(scale/1.25)
by('percent').onclick=()=>zoom(1)
board.onwheel=e=>{
 e.preventDefault()
 if(drag)return
 const r=board.getBoundingClientRect()
 zoom(scale*Math.exp(-Math.max(-200,Math.min(200,e.deltaY))*.0018),e.clientX-r.left,e.clientY-r.top)
}
function focusNode(n){
 selected=n.id
 scale=Math.max(1,scale)
 tx=board.clientWidth/2-n.x*scale;ty=board.clientHeight/2-n.y*scale
 render();transform()
}
function resetMode(){
 mode='';first=selected=null;by('hint').hidden=true
 board.classList.remove('placing')
}
function hint(text){
 by('hint').hidden=false
 by('hint').innerHTML=text+'<button>Отмена</button>'
 $('#hint button').onclick=()=>{resetMode();render()}
}
by('addnode').onclick=()=>{
 if(!canLeave())return
 resetMode();mode='place';render();board.classList.add('placing')
 hint('Нажмите на свободное место для нового узла')
}
by('connect').onclick=()=>{
 if(!canLeave())return
 resetMode();mode='link';render();hint('Выберите первый узел')
}
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'&&map&&!modal.open){resetMode();render();by('results').hidden=true}
})
function chooseNode(n){
 if(mode==='link'){
  if(!first){first=selected=n.id;hint('Выберите второй узел');render();return}
  if(first===n.id){toast('Выберите другой узел.');return}
  const link={a:first,b:n.id}
  resetMode();render();editLink(link);return
 }
 selected=n.id;render();editNode(n)
}
board.onpointerdown=e=>{
 if(e.button!==0||drag)return
 const el=e.target.closest('.node'), edge=e.target.closest('.edge')
 const n=el&&lookup.get(el.dataset.id)
 if(n&&!canLeave())return
 board.setPointerCapture(e.pointerId)
 drag={x:e.clientX,y:e.clientY,tx,ty,n,el,edge,ox:n?.x,oy:n?.y,pointer:e.pointerId}
}
function moveNode(d,x,y){
 d.n.x=x;d.n.y=y
 d.el.style.left=x+'px';d.el.style.top=y+'px'
 lines.forEach((l,i)=>{if(l.a===d.n.id||l.b===d.n.id)wire(by('edges').children[i],l,lookup)})
}
board.onpointermove=e=>{
 const d=drag
 if(!d||d.pointer!==e.pointerId)return
 const dx=e.clientX-d.x,dy=e.clientY-d.y
 if(!d.moved&&Math.hypot(dx,dy)<4)return
 d.moved=true
 if(d.n){
  if(mode)return
  d.el.classList.add('moving')
  moveNode(d,Math.round(d.ox+dx/scale),Math.round(d.oy+dy/scale))
  status('Позиция изменена')
 }else{board.classList.add('drag');tx=d.tx+dx;ty=d.ty+dy;transform()}
}
board.onpointercancel=()=>{
 const d=drag;drag=null
 board.classList.remove('drag')
 if(d?.n){moveNode(d,d.ox,d.oy);render();status()}
}
board.onpointerup=e=>{
 const d=drag
 if(!d||d.pointer!==e.pointerId)return
 drag=null
 board.classList.remove('drag')
 if(d.moved){
  if(d.n&&!mode){d.el.classList.remove('moving');pending=d.n;persist()}
  return
 }
 if(!canLeave())return
 if(mode==='place'){
  if(d.n)return
  const rect=board.getBoundingClientRect()
  resetMode();render();editNode(point(e.clientX-rect.left,e.clientY-rect.top));return
 }
 if(d.n){chooseNode(d.n);return}
 if(mode)return
 selected=d.edge?.dataset.id;render()
 if(selected)editLink(lines.find(l=>l.id===selected))
}
async function persist(){
 if(saving||!pending)return
 saving=true;status('Сохранение…')
 try{
  const {id,x,y}=pending
  await api(endpoint()+'/nodes/'+id+'/position','PUT',{x,y})
  pending=null;status()
 }catch(err){status('Не сохранено',true);toast(err.message)}
 finally{saving=false}
}
by('retry').onclick=persist
filter.innerHTML=options({'':'Все устройства',...devices},'')
filter.onchange=()=>{resetMode();render();fit();by('results').hidden=true}
function search(){
 const term=query.value.trim().toLowerCase(),results=by('results')
 by('clear').hidden=!query.value
 results.hidden=!term
 if(!term)return
 const hits=map.nodes.filter(n=>[n.name,n.ip].some(v=>v.toLowerCase().includes(term)))
 results.innerHTML=hits.length?'':'<div class="hit">Ничего не найдено</div>'
 hits.forEach(n=>{
  const button=document.createElement('button')
  button.className='hit'
  button.innerHTML=glyph(n.kind)+'<div><b>'+esc(n.name)+'</b><small>'+esc(n.ip||devices[n.kind])+'</small></div>'
  button.onclick=()=>{
   resetMode();results.hidden=true
   if(filter.value!==n.kind)filter.value=''
   focusNode(n)
  }
  results.append(button)
 })
}
query.oninput=query.onfocus=search
query.onkeydown=e=>{if(e.key==='Enter')$('#results button')?.click()}
by('clear').onclick=()=>{query.value='';search();query.focus()}
document.addEventListener('pointerdown',e=>{if(!e.target.closest('.left'))by('results').hidden=true})
by('keys').innerHTML=Object.entries(devices).map(([k,v])=>'<div class="key">'+glyph(k)+v+'</div>').join('')+'<hr>'+Object.entries(kinds).map(([k,v])=>'<div class="key"><span class="line '+k+'"></span>'+v+'</div>').join('')
by('toggle').onclick=()=>{
 by('keys').hidden=!by('keys').hidden
 $('#toggle svg').style.transform=by('keys').hidden?'rotate(180deg)':''
}
function cover(){
 const ns=[['router','Шлюз',0,-165],['server','Сервер',-154,0],['switch','Коммутатор',154,0],['pc','Рабочая станция',0,165]].map(([kind,name,x,y],i)=>({id:i,kind,name,x,y,ip:'10.0.1.'+(i+1)}))
 by('sample').innerHTML='<svg width="1" height="1" overflow="visible"></svg>'+ns.map(nodeHTML).join('')
 draw($('#sample svg'),[{a:0,b:1,kind:'wired'},{a:0,b:2,kind:'wired'},{a:2,b:3,kind:'wifi',label:'Wi-Fi'}],new Map(ns.map(n=>[n.id,n])))
 by('sample').style.transform='scale('+Math.min(1.15,innerWidth/1050,innerHeight/535)+')'
}
window.onresize=()=>{if(map)fit();else if(!by('auth').hidden)cover()}
start()
