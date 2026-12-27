import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createApp } from '../src/server.js';
import { publicOrigin, unifiedLogin } from '../src/oauth.js';

const origin = 'https://dm.example.org';
const fields = {appId:'111',configId:'222',username:'@demo',secret:'a'.repeat(32)};
const token = 'fake-for-this-test-only';
const mock = () => {
  const state = { account:'456', failSubscribe:false, calls:[] };
  state.request = async (url, options) => {
    assert.equal(url.origin,'https://graph.facebook.com');
    assert.equal(options.redirect,'error');
    const path=url.pathname.slice('/v27.0'.length);
    state.calls.push(path);
    if (path==='/oauth/access_token') {
      assert.equal(url.searchParams.get('redirect_uri'),origin+'/auth/callback');
      assert.equal(url.searchParams.get('client_secret'),fields.secret);
      return Response.json({access_token:token});
    }
    assert.equal(options.headers.Authorization,'Bearer '+token);
    if (path==='/me/assigned_instagram_accounts') return Response.json({data:[{id:state.account,username:'demo'}]});
    if (path==='/me') return Response.json({client_business_id:'777'});
    if (path==='/456/subscribed_apps') {
      assert.equal(options.method,'POST');
      assert.equal(url.searchParams.get('subscribed_fields'),'comments,messages');
      return Response.json({success:!state.failSubscribe});
    }
    throw new Error('unexpected remote operation');
  };
  return state;
};

test('local start, secure redirect, single-use callback, automatic subscription and no browser-side token',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'dm-setup-'));
  const remote=mock();
  const app=createApp(dir,remote.request,{publicUrl:origin});
  async function listen(s){
    s.listen(0,'127.0.0.1');
    await once(s,'listening');
    return 'http://127.0.0.1:'+s.address().port;
  }
  const admin=await listen(app.admin), hook=await listen(app.hook);
  t.after(async()=>{
    await Promise.all([app.admin,app.hook].map(s=>new Promise(resolve=>s.close(resolve))));
    app.engine.db.close();
    rmSync(dir,{recursive:true,force:true});
  });
  const post=(base,path,body={})=>fetch(base+'/api/'+path,{method:'POST',headers:{'x-dm-local':'1','content-type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await post(hook,'oauth/start',fields)).status,404);
  assert.equal((await fetch(hook+'/privacy')).status,404);
  const {url}=await (await post(admin,'oauth/start',fields)).json();
  const redirect = new URL(url);
  assert.equal(redirect.origin,'https://www.facebook.com');
  assert.equal(redirect.searchParams.get('config_id'),'222');
  assert.equal(redirect.searchParams.get('redirect_uri'),origin+'/auth/callback');
  assert.ok(!url.includes(fields.secret));
  const state=redirect.searchParams.get('state');
  const callback=key=>fetch(hook+'/auth/callback?code=example&state='+key,{redirect:'manual'});
  assert.equal((await callback('bad')).status,403);
  assert.deepEqual(remote.calls,[]);
  const r=await callback(state);
  assert.equal(r.status,303);
  assert.equal(r.headers.get('location'),'/auth/done');
  assert.equal((await callback(state)).status,403);
  const status=await (await post(admin,'status')).json();
  assert.equal(status.username,'demo');
  assert.equal(status.subscribed,true);
  assert.equal(status.rules.length,0);
  assert.equal(status.oauth.pending,false);
  assert.ok(!JSON.stringify(status).includes(token));
  assert.ok(!JSON.stringify(status).includes(fields.secret));
  const stored=JSON.parse(readFileSync(join(dir,'settings.json'),'utf8'));
  assert.equal(stored.businessId,'777');
  assert.equal(stored.token,token);
  remote.account='999';
  const again=new URL((await (await post(admin,'oauth/start')).json()).url);
  assert.equal((await callback(again.searchParams.get('state'))).headers.get('location'),'/auth/failed');
  assert.equal((await (await post(admin,'status')).json()).account,'456');
  assert.equal(remote.calls.filter(c=>c.endsWith('/subscribed_apps')).length,1);
});

test('expired, replaced, cancelled and failed logins never overwrite credentials',async()=>{
  let now=0;
  const remote=mock();
  const saved=[];
  const flow=unifiedLogin({config:{},request:remote.request,origin:()=>origin,now:()=>now,save:r=>saved.push(r)});
  const start=()=>new URL(flow.start(fields).url).searchParams.get('state');
  const finish=(state,params={code:'example'})=>flow.complete(new URLSearchParams({state,...params}));
  const old=start(), current=start();
  assert.equal(await finish(old),403);
  now+=600001;
  assert.equal(await finish(current),403);
  assert.equal(await finish(start(),{error:'access_denied'}),400);
  assert.deepEqual(remote.calls,[]);
  remote.failSubscribe=true;
  assert.equal(await finish(start()),400);
  assert.equal(flow.status().pending,false);
  assert.deepEqual(saved,[]);
  for(const url of ['http://dm.example.org','https://test:pass@example.org','https://example.org/cb']){
    assert.throws(()=>publicOrigin(url));
  }
});
