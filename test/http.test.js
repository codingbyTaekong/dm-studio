import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { once, EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { createApp } from '../src/server.js';
import { NgrokTunnel } from '../src/tunnel.js';

async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(),'dm-studio-'));
  const account = '17800000123456789', igsid='90000000000000001', media='17900000123456789';
  let follows = null;
  const calls = [];
  const app = createApp(dir,async (url,opts)=>{
    const result = (obj,status=200)=>new Response(JSON.stringify(obj),{status});
    calls.push({url,opts});
    if (url.pathname.endsWith('/me')) return result({data:[{user_id:account,username:'my_account',id:'333'}]});
    if (url.pathname.endsWith('/subscribed_apps')) return result({success:true});
    if (url.pathname.endsWith('/media')) return result({data:[{id:media,caption:'테스트',media_product_type:'REELS'}]});
    if (url.pathname.endsWith('/'+igsid)) return follows===null ?
      result({error:{code:100,message:'User consent is required to access user profile.'}},400) :
      result({is_user_follow_business:follows});
    if (url.pathname.endsWith('/messages')) return result({recipient_id:igsid,message_id:'sent-' + calls.length});
    if (url.pathname.endsWith('/replies')) return result({id:'17890000000000123'});
    throw Error('unexpected request');
  },{contact:'demo_support',noticeDate:'2026-01-01'});
  const listen = async s => {
    s.listen(0,'127.0.0.1');
    await once(s,'listening');
    return 'http://127.0.0.1:' + s.address().port;
  };
  const admin=await listen(app.admin), hook=await listen(app.hook);
  t.after(async ()=>{
    await Promise.all([app.hook,app.admin].map(s=>new Promise(r=>s.close(r))));
    app.engine.db.close();
    rmSync(dir,{recursive:true,force:true});
  });
  const api = async (path,data={})=>{
    const res=await fetch(admin+'/api/'+path,{method:'POST',headers:{'content-type':'application/json','x-dm-local':'1',origin:admin},body:JSON.stringify(data)});
    assert.equal(res.status,200);
    return res.json();
  };
  const post = async (payload, secret='mysecret')=>{
    const body = JSON.stringify(payload);
    const signature = 'sha256='+createHmac('sha256',secret).update(body).digest('hex');
    return fetch(hook+'/webhook',{method:'POST',body,headers:{'x-hub-signature-256':signature}});
  };
  return {app,admin,hook,account,igsid,media,api,post,calls,follow(){follows=true;}};
}

test('admin and webhook ports are isolated and the challenge requires the right token',async t=>{
  const {admin,hook,api}=await fixture(t);
  assert.equal((await fetch(hook+'/')).status,404);
  assert.equal((await fetch(hook+'/api/verify-token',{method:'POST'})).status,404);
  assert.equal((await fetch(admin+'/webhook')).status,403);
  assert.equal((await fetch(admin+'/api/status',{method:'POST',headers:{origin:'https://other.example','content-type':'application/json','x-dm-local':'1'}})).status,403);
  assert.equal((await fetch(admin+'/',{headers:{'X-Forwarded-For':'1.2.3.4'}})).status,403);
  const verify=hook+'/webhook?hub.mode=subscribe&hub.challenge=343&hub.verify_token=';
  assert.equal((await fetch(verify+'bad')).status,403);
  const {token} = await api('verify-token');
  assert.equal(await (await fetch(verify+token)).text(),'343');
  assert.ok((await api('status')).verifiedAt);
});

test('signed comment → successful DM → one public Graph reply through the comment edge',async t=>{
  const {account,igsid,media,api,post,calls}=await fixture(t);
  await api('connect',{token:'test-token',secret:'mysecret'});
  await api('subscribe');
  await api('save',{title:'안내',media,type:'reel',enabled:true,word:'확인',keywords:[],
    prompt:'팔로우',final:'비공개 자료',publicReplyEnabled:true,publicReplies:['💌 DM 확인!']});
  const comment={object:'instagram',entry:[{id:account,time:Math.floor(Date.now()/1000),changes:[
    {field:'comments',value:{from:{id:igsid},media:{id:media},text:'❤️',id:'17898765432101234'}}
  ]}]};
  assert.equal((await post(comment,'invalid')).status,403);
  assert.equal((await post(comment)).status,200);
  await post(comment);
  for(let i=0;i<50 && (await api('history')).length<2;i++) await wait(10);
  assert.deepEqual((await api('history')).map(h=>h.action),['public_sent','prompt']);
  const posts=calls.filter(c=>c.opts.method==='POST'&&!c.url.pathname.endsWith('/subscribed_apps'));
  assert.deepEqual(posts.map(c=>c.url.pathname),['/v27.0/'+account+'/messages','/v27.0/17898765432101234/replies']);
  assert.deepEqual(JSON.parse(posts[1].opts.body),{message:'💌 DM 확인!'});
  assert.equal(posts[1].url.search,'');
  assert.equal((await api('status')).waiting,1);
});

test('signed HTTP webhook → Graph contract → consent fallback → fresh profile recheck → protected DM',async t=>{
  const {account,igsid,media,api,post,calls,follow}=await fixture(t);
  const connected=await api('connect',{token:'test-token',secret:'mysecret'});
  assert.equal(connected.account,account);
  assert.doesNotMatch(JSON.stringify(connected),/test-token|mysecret/);
  await api('subscribe');
  assert.equal(calls[1].url.searchParams.get('subscribed_fields'),'comments,messages');
  assert.equal(calls[1].opts.method,'POST');
  const [item]=(await api('media')).items;
  assert.equal(item.type,'reel');
  await api('save',{...item,enabled:true,word:'받기',keywords:[],prompt:'안내입니다.',final:'릴스 링크'});
  const comment={object:'instagram',entry:[{id:account,time:Math.floor(Date.now()/1000),changes:[
    {field:'comments',value:{from:{id:igsid},media:{id:media,media_product_type:'REELS'},text:'댓글',id:'4444'}}
  ]}]};
  assert.equal((await post(comment,'invalid')).status,403);
  assert.deepEqual(await api('history'),[]);
  await post({object:'instagram',entry:[{...comment.entry[0],id:'123'}]});
  const sample=await api('status');
  assert.ok(sample.lastEvent);
  assert.equal(sample.lastComment,undefined);
  assert.equal((await post(comment)).status,200);
  assert.ok((await api('status')).lastComment);
  await post(comment);
  async function expectAction(action){
    for(let i=0;i<40;i++){
      const history=await api('history');
      if(history[0]?.action===action) return;
      await wait(10);
    }
    assert.fail('missing '+action);
  }
  await expectAction('prompt');
  follow();
  const message={object:'instagram',entry:[{id:account,messaging:[{sender:{id:igsid},recipient:{id:account},timestamp:Date.now(),message:{mid:'m2',text:'받기'}}]}]};
  await post(message);
  assert.ok((await api('status')).lastReply);
  await expectAction('final');
  assert.ok(calls.every(c=>c.opts.headers.Authorization==='Bearer test-token' && c.url.origin==='https://graph.instagram.com'));
  const sends=calls.filter(c=>c.url.pathname.endsWith('/'+account+'/messages')).map(c=>JSON.parse(c.opts.body));
  assert.equal(sends.length,2);
  assert.deepEqual(sends[0].recipient,{comment_id:'4444'});
  assert.match(sends[0].message.text,/안내입니다/);
  assert.deepEqual(sends[1],{recipient:{id:igsid},message:{text:'릴스 링크'}});
});

test('Unified Login uses the assigned Instagram account and the Facebook graph host',async ()=>{
  const {Instagram} = await import('../src/instagram.js');
  const calls=[];
  const api=new Instagram('test-token',null,async (url,options)=>{
    assert.equal(url.origin,'https://graph.facebook.com');
    calls.push([url.pathname,url.searchParams.get('subscribed_fields'),options.method]);
    if(url.pathname.endsWith('assigned_instagram_accounts')) return Response.json({data:[{username:'one',id:'321'},{username:'two',id:'123'}]});
    if(url.pathname.endsWith('subscribed_apps')) return Response.json({success:true});
    return Response.json({is_user_follow_business:true});
  },'unified');
  await assert.rejects(api.me(),/여러 개/);
  await assert.rejects(api.me('other'),/할당/);
  const me=await api.me('TWO');
  assert.deepEqual(me,{username:'two',account:'123'});
  api.account=me.account;
  await api.subscribe();
  assert.deepEqual(calls.at(-1),['/v27.0/123/subscribed_apps','comments,messages','POST']);
  assert.equal(await api.follows('456'),true);
});

test('ngrok pins the selected domain, disables inspection and only forwards the webhook listener',async ()=>{

  const child=new EventEmitter();
  child.stdout=new EventEmitter();
  child.stderr=new EventEmitter();
  child.kill=()=>{};
  let args;
  const origin='https://sample-one.ngrok-free.app';
  const tunnel=new NgrokTunnel(null,(_exe,passed)=>{args=passed;return child;},'ngrok');
  for (const value of ['http://localhost','https://one.ngrok-free.app@other.org','https://one.ngrok-free.app/test','--url=x']) {
    assert.throws(()=>tunnel.start(4311,value),/HTTPS/);
  }
  tunnel.start(4311,origin);
  assert.equal(args[1],'http://127.0.0.1:4311');
  assert.ok(args.includes('--inspect=false'));
  assert.equal(args[args.indexOf('--url')+1],origin);
  child.stdout.emit('data','{"msg":"started tunnel",');
  child.stdout.emit('data','"url":"'+origin+'"}\n');
  assert.equal(tunnel.state().url,origin);
  child.emit('exit',1);
  assert.equal(tunnel.state().url,'');
  assert.equal(tunnel.state().running,true);
  tunnel.stop();
  assert.equal(tunnel.state().running,false);
});

test('two public notices support GET and HEAD while private files and API routes stay isolated',async t=>{
  const {hook}=await fixture(t);
  for(const path of ['/privacy','/data-deletion','/notices.css']){
    const response=await fetch(hook+path);
    assert.equal(response.status,200);
    assert.equal(response.headers.get('set-cookie'),null);
    const content=await response.text();
    assert.doesNotMatch(content,/settings\.json|\/api\/|<script|<form|127\.0\.0\.1|@gmail/i);
    if(path!=='/notices.css'){
      assert.match(content,/DM Studio/);
      assert.match(content,/@demo_support/);
      assert.match(content,path==='/privacy'?/개인정보처리방침/:/DM Studio 데이터 삭제/);
    }
    const heads=await fetch(hook+path,{method:'HEAD'});
    assert.equal(heads.status,200);
    assert.equal(await heads.text(),'');
    assert.equal((await fetch(hook+path,{method:'POST'})).status,405);
  }
  for(const path of ['/','/index.html','/app.js','/api/status','/.local/settings.json','/privacy/../api/status']){
    assert.equal((await fetch(hook+path)).status,404);
  }
});

test('forged deletion requests do not modify the sender records',async t=>{
  const {app,account,igsid,post,api}=await fixture(t);
  await api('connect',{token:'test-token',secret:'mysecret'});
  await api('subscribe');
  app.engine.run('INSERT INTO pending(uid,rule,word,mid,since) VALUES(?,?,?,?,?)',igsid,'a','확인','m',Date.now());
  const request={object:'instagram',entry:[{id:account,messaging:[{sender:{id:igsid},recipient:{id:account},timestamp:Date.now(),message:{mid:'m2',text:'DM Studio 데이터 삭제'}}]}]};
  assert.equal((await post(request,'wrong-secret')).status,403);
  assert.equal((await api('status')).lastReply,undefined);
  assert.equal((await api('status')).waiting,1);
  assert.equal((await post(request)).status,200);
  assert.ok((await api('status')).lastReply);
  assert.equal((await api('status')).waiting,0);
});

test('media covers use still images, filter off-site URLs and preserve pagination',async()=>{
  const {Instagram}=await import('../src/instagram.js');
  const host='https://scontent.xx.cdninstagram.com';
  const still='https://scontent.xx.fbcdn.net/shot.jpg?expires=12345';
  const data=[
    {media_product_type:'REELS',media_type:'VIDEO',media_url:host+'/clip.mp4',thumbnail_url:still},
    {media_type:'IMAGE',media_url:host+'/picture.jpg'},
    {media_type:'CAROUSEL_ALBUM',media_url:host+'/movie.mp4',children:{data:[{media_type:'VIDEO',thumbnail_url:still}]}},
    {media_type:'VIDEO',media_url:host+'/video.mp4'},
    {media_type:'IMAGE',media_url:'https://cdninstagram.com.example.com/img.jpg'},
    {media_type:'IMAGE',media_url:'http://i.fbcdn.net/a.jpg'},
    {media_product_type:'STORY',media_type:'IMAGE'}
  ].map((m,i)=>({id:String(i+10),media_product_type:'FEED',...m}));
  const ig=new Instagram('test','123',async url=>{
    if(url.pathname.endsWith('/media')){
      assert.equal(url.searchParams.get('after'),'page-2');
      assert.match(url.searchParams.get('fields'),/thumbnail_url/);
      return Response.json({data,paging:{next:'next',cursors:{after:'page-3'}}});
    }
    return Response.json({...data[0],owner:{id:'123'}});
  });
  const page=await ig.media('page-2');
  assert.equal(page.after,'page-3');
  assert.deepEqual(page.items.map(m=>m.thumbnail),[still,host+'/picture.jpg',still,'','','']);
  assert.equal(page.items[2].carousel,true);
  assert.deepEqual(await ig.cover('10'),{thumbnail:still});
  ig.account='456';
  assert.deepEqual(await ig.cover('10'),{thumbnail:''});
});

test('saved automations never persist expiring image URLs or expose the admin picker publicly',async t=>{
  const {admin,hook,media,api}=await fixture(t);
  const r=await api('save',{media,type:'post',title:'예시',keywords:[],word:'확인',prompt:'안내',final:'내용',thumbnail:'https://scontent.cdninstagram.com/signed.jpg'});
  assert.equal(r.thumbnail,undefined);
  assert.ok(!(JSON.stringify(await api('status'))).includes('signed.jpg'));
  assert.equal((await fetch(hook+'/api/media/cover')).status,404);
  assert.match((await fetch(admin)).headers.get('content-security-policy'),/img-src 'self' https:\/\/\*\.cdninstagram\.com/);
});
