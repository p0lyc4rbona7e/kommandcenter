import { test } from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {workspace} from './workspace.js'
import {appFor} from './server.js'

function fixture(t){
 const root=mkdtempSync(join(tmpdir(),'kc-project-'))
 const db=workspace(root)
 t.after(()=>{db.close();rmSync(root,{recursive:true,force:true})})
 const run=(key,args={})=>db.run(key,{project:'a',...args})
 run('create_project')
 return {db,run}
}
test('chat and cards embed only local, project-scoped raster images',async t=>{
 const {db,run}=fixture(t)
 const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII='
 run('save',{category:'file',encoding:'base64',path:'a.png',content:png})
 run('save',{category:'file',encoding:'base64',path:'a.html',content:'PGgxPjwv aDE+'})
 run('message',{from:'dev',to:'all',text:'Preview',images:['a.png']})
 run('publish_card',{id:'img',title:'Preview',content:'Test',images:['a.png']})
 assert.throws(()=>run('message',{from:'dev',to:'all',text:'bad',images:['a.html']}))
 assert.deepEqual(run('board').cards[0].images,['a.png'])
 assert.deepEqual(run('board').events[0].images,['a.png'])
 const s=appFor(db).listen(0,'127.0.0.1')
 t.after(()=>{s.close();s.closeAllConnections()})
 await once(s,'listening')
 const url='http://127.0.0.1:'+s.address().port+'/image?'
 const r=await fetch(url+'project=a&path=a.png')
 assert.equal(r.headers.get('content-type'),'image/png')
 assert.equal(Buffer.from(await r.arrayBuffer()).toString('base64'),png)
 assert.equal((await fetch(url+'project=b&path=a.png')).status,404)
 assert.equal((await fetch(url+'project=a&path=a.html')).status,404)
})
test('new human requests reopen completed dashboards and require manager triage',t=>{
 const {run}=fixture(t)
 run('join_team',{agent:'lead',name:'Jo'})
 run('progress',{progress:100})
 run('message',{from:'human',to:'all',text:'Check mobile'})
 const {requests,progress}=run('board')
 assert.equal(progress.progress,undefined)
 const request={seq:requests[0].seq,action:'handled',detail:'Discussed'}
 assert.throws(()=>run('triage',{...request,agent:'stranger'}),/manager/)
 run('triage',{...request,agent:'lead'})
 assert.equal(run('board').progress.progress,100)
})
test('selective routing permits routine completion but protects requested reviews',t=>{
 const {run}=fixture(t)
 run('configure',{values:{reviewMode:'self'}})
 const task={id:'A',owner:'dev',title:'Check docs'}
 run('task',{...task,status:'done'})
 run('task',{...task,status:'active'})
 run('review',{task:'A',from:'dev',to:'auto',decision:'request',text:'Checks performed'})
 assert.throws(()=>run('task',{...task,status:'done'}),/outstanding/)
 run('review',{task:'A',from:'dev',to:'dev',decision:'approve',text:'Verified'})
 run('task',{...task,status:'done'})
})
