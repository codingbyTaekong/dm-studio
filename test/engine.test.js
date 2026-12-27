import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../src/engine.js';
import { parseJSON, events, day, deleteRequest } from '../src/rules.js';
import { GraphError } from '../src/instagram.js';

const config = { account:'1234', subscribed:true };
const rule = { type:'post', media:'55', title:'사진', word:'확인', prompt:'계정 팔로우', final:'사진 링크', enabled:true, keywords:[] };
function fixture(t) {
  let clock = 1798239600000;
  const out = [];
  const graph = {
    value:true,
    posted:[],
    async replyToComment(id,text) { this.posted.push({id,text}); },
    async follows() { return this.value; },
    async send(recipient,text) {
      out.push({ recipient, text });
      return { id:'out' + out.length };
    }
  };
  const engine = new Engine(':memory:',config,graph,()=>clock);
  t.after(()=>engine.db.close());
  const saved = engine.save(rule);
  const wrap = entry => ({object:'instagram',entry:[{id:config.account,time:Math.floor(clock/1000),...entry}]});
  const comment = (id = '11', media = '55', text = '안녕하세요', user='9') => wrap({
    changes:[{field:'comments',value:{from:{id:user},id,media:{id:media},text}}]
  });
  const reply = (mid='m1', text='확인', user='9', extra={}) => wrap({
    messaging:[{timestamp:clock, sender:{id:user},recipient:{id:config.account},message:{mid,text,...extra}}]
  });
  async function run(...payloads) {
    for (const p of payloads) engine.enqueue(p);
    await engine.drain();
  }
  return { engine,saved,graph,comment,reply,run,out,advance:ms=>clock+=ms };
}

test('verified follower receives one private reply, even on concurrent duplicate deliveries',async t=>{
  const {run,comment,out,advance}=fixture(t);
  await Promise.all([run(comment()),run(comment()),run(comment('22'))]);
  assert.deepEqual(out,[{recipient:{comment_id:'11'},text:'사진 링크'}]);
  advance(day + 5000);
  await run(comment('33'));
  assert.equal(out.length,2);
});

test('public replies are opt-in per media, validated, and never expose private text',async t=>{
  const {engine,graph,run,comment,out,saved}=fixture(t);
  assert.equal(saved.publicReplyEnabled,false);
  const on={...rule,type:'reel',media:'66',keywords:['자료'],publicReplyEnabled:true};
  for (const lines of [[],['   '],['one\ntwo'],['a'.repeat(201)],Array(11).fill('x'),'hi',[{}]]) {
    assert.throws(()=>engine.save({...on,publicReplies:lines}),/대댓글/);
  }
  const r=engine.save({...on,publicReplies:[' A ','B','A']});
  assert.deepEqual(r.publicReplies,['A','B']);
  const id='17895678901234567';
  await run(comment(),comment('15','66','인사'),comment(id,'66','자료'));
  await run(comment(id,'66','자료'),comment('16','66','자료'));
  assert.equal(out.length,2);
  assert.equal(graph.posted.length,1);
  assert.equal(graph.posted[0].id,id);
  assert.ok(r.publicReplies.includes(graph.posted[0].text));
  assert.deepEqual(engine.history().map(h=>h.action),['public_sent','final','final']);
});

test('initial prompt gets one public reply after DM success, never again on reminders or unlock',async t=>{
  const {engine,graph,run,comment,reply,saved,out}=fixture(t);
  engine.save({...saved,publicReplyEnabled:true,publicReplies:['안내 완료']});
  graph.value=false;
  graph.replyToComment=async(id,text)=>{
    assert.equal(out.length,1);
    assert.equal(engine.history()[0].action,'prompt');
    graph.posted.push({id,text});
  };
  await Promise.all([run(comment()),run(comment()),run(comment('12'))]);
  await run(reply());
  graph.value=true;
  await run(reply('yes'));
  assert.deepEqual(graph.posted,[{id:'11',text:'안내 완료'}]);
  assert.deepEqual(engine.history().map(h=>h.action),['final','reminder','public_sent','prompt']);
});

test('no public post after failed/uncertain DM, erasure, or opt-out during send',async t=>{
  const {engine,graph,run,comment,reply,saved}=fixture(t);
  const active=engine.save({...saved,publicReplyEnabled:true});
  graph.send=async()=>{throw new GraphError(400,10,false)};
  await run(comment());
  graph.send=async()=>{throw new GraphError(0,0,true)};
  await run(comment('12','55','hi','8'));
  graph.send=async()=>{engine.enqueue(reply('erase',deleteRequest));return {id:'sent'}};
  await run(comment('13'));
  graph.send=async()=>{engine.save({...active,publicReplyEnabled:false});return {id:'sent'}};
  await run(comment('14','55','hi','7'));
  assert.deepEqual(graph.posted,[]);
  // Erasing the in-flight request must not recreate it in the history.
  assert.deepEqual(engine.history().map(h=>h.action),['final','uncertain','error']);
});

test('public post failures and interrupted public sends preserve DM results and pending replies',async t=>{
  const {engine,graph,run,comment,reply,saved,out}=fixture(t);
  engine.save({...saved,publicReplyEnabled:true});
  graph.value=null;
  let posts=0;
  graph.replyToComment=async()=>{posts++;throw new GraphError(403,10,false)};
  await run(comment());
  assert.equal(engine.history()[0].action,'public_error');
  graph.replyToComment=async()=>{posts++;throw new GraphError(0,0,true)};
  await run(comment('12','55','hi','8'));
  assert.equal(engine.history()[0].action,'public_uncertain');
  engine.run("UPDATE jobs SET state='sending' WHERE key='p:11'");
  engine.recover();
  assert.equal(engine.history()[0].action,'public_uncertain');
  assert.equal(engine.get('SELECT count(*) AS n FROM pending').n,2);
  graph.value=true;
  await run(comment(),reply(),reply('m2','확인','8'));
  assert.equal(out.length,4);
  assert.equal(posts,2);
  assert.equal(engine.get('SELECT count(*) AS n FROM pending').n,0);
});

test('no retroactive posts, own comment loops or nested public replies',async t=>{
  const {engine,graph,run,comment,saved,out}=fixture(t);
  engine.enqueue(comment());
  engine.save({...saved,publicReplyEnabled:true});
  engine.config={...config,username:'owner'};
  const own=comment('12','55','hi','7'), nested=comment('13','55','hi','8');
  own.entry[0].changes[0].value.from.username='Owner';
  nested.entry[0].changes[0].value.parent_id='11';
  await run(own,nested,comment('14','55','hi',config.account));
  assert.equal(out.length,2);
  assert.deepEqual(graph.posted,[]);
});

test('consent is unknown, only a matching answer from the right account rechecks and unlocks',async t=>{
  const {run,graph,comment,reply,out,engine}=fixture(t);
  graph.value=null;
  await run(comment());
  assert.equal(out.length,1);
  assert.match(out[0].text,/계정 팔로우.*확인/s);
  assert.ok(!out[0].text.includes('링크'));
  await run(reply('a','확인','8'),reply('b','일상 대화'),reply('c','확인','9',{is_echo:true}),reply('d'));
  assert.equal(out.length,1);
  graph.value='true';
  await run(reply('f'));
  assert.equal(out.length,1);
  graph.value=true;
  await run(reply('e',' 확인 '),reply('e'),reply('g'),comment());
  assert.deepEqual(out[1],{recipient:{id:'9'},text:rule.final});
  assert.equal(out.length,2);
  assert.equal(engine.get('SELECT count(*) AS n FROM pending').n,0);
});

test('non-followers receive one reminder at most and can retry after following',async t=>{
  const {run,graph,comment,reply,out}=fixture(t);
  graph.value=false;
  await run(comment(),comment('15'));
  await run(reply(),reply('m2'),reply('m3'));
  assert.equal(out.length,2);
  assert.equal(out[1].text,out[0].text);
  graph.value=true;
  await run(reply('m4'));
  assert.equal(out[2].text,rule.final);
});

test('reel and post use independent templates and disambiguate simultaneous requests',async t=>{
  const {engine,run,graph,comment,reply,out}=fixture(t);
  graph.value=false;
  engine.save({...rule,media:'66',title:'릴스',type:'reel',prompt:'릴스 안내',final:'영상 링크',keywords:['여행','Jeju']});
  await run(comment('8','66','제주'),comment('9','77'),comment(),comment('12','66','JEJU!'));
  assert.equal(out.length,2);
  assert.match(out[1].text,/릴스 안내.*확인 2/s);
  graph.value=true;
  await run(reply('x','확인','9',{reply_to:{mid:'out2'}}));
  assert.equal(out.length,2);
  await run(reply('y','확인 2'),reply('z'));
  assert.deepEqual(out.slice(2).map(m=>m.text),['영상 링크','사진 링크']);
});

test('expired events, wrong accounts, missing signatures of intent and own comments are ignored',async t=>{
  const {engine,graph,run,comment,reply,advance,out}=fixture(t);
  const c = comment();
  const foreign = comment('13');
  foreign.entry[0].id = '999';
  advance(7*day);
  await run(c,foreign,comment('14','55','mine',config.account),reply());
  assert.equal(out.length,0);
  graph.value=null;
  await run(comment('19'));
  const m = reply();
  advance(day);
  graph.value=true;
  await run(m);
  assert.equal(out.length,1);
  advance(6*day+1);
  engine.cleanup();
  await run(reply('new'));
  assert.equal(out.length,1);
});

test('stopping, deleting and conflicting media are handled',async t=>{
  const {engine,saved,comment,reply,graph,run,out}=fixture(t);
  assert.throws(()=>engine.save(rule),/이미/);
  assert.throws(()=>engine.save({...rule,media:''}),/게시물/);
  graph.value=false;
  await run(comment());
  engine.save({...saved,enabled:false});
  graph.value=true;
  await run(comment('13'),reply());
  engine.save(saved);
  await run(reply('after'));
  engine.remove(saved.id);
  await run(comment('15'));
  assert.equal(out.length,1);
});

test('a stop during an in-flight profile lookup prevents sending',async t=>{
  const {engine,saved,comment,graph,run,out}=fixture(t);
  graph.follows=async()=>{engine.save({...saved,enabled:false});return true;};
  await run(comment());
  assert.deepEqual(out,[]);
});

test('only safe profile reads retry and uncertain sends are not automatically replayed',async t=>{
  const {engine,comment,graph,run,advance,out}=fixture(t);
  graph.follows=async()=>{ throw new GraphError(429,4,true); };
  await run(comment());
  assert.equal(out.length,0);
  advance(11000);
  graph.follows=async()=>true;
  let sends=0;
  graph.send=async()=>{sends++;throw new GraphError(0,0,true);};
  await run(comment());
  await run(comment());
  assert.equal(sends,1);
  assert.equal(engine.history()[0].action,'uncertain');
});

test('restart resumes queued work but does not resend a job interrupted during delivery',async t=>{
  const {engine,comment,run,out}=fixture(t);
  engine.enqueue(comment());
  engine.run("UPDATE jobs SET state='sending'");
  engine.enqueue(comment('12','55','hello','7'));
  engine.recover();
  await run();
  assert.deepEqual(out,[{recipient:{comment_id:'12'},text:rule.final}]);
  assert.equal(engine.history()[1].action,'uncertain');
});

test('64-bit IDs and direct field format from Instagram webhook examples are supported',()=>{
  const payload = parseJSON('[{"object":"instagram","entry":[{"id":1234,"time":1798239600,"field":"comments","value":{"id":17895678901234567,"from":{"id":"333"},"media":{"id":"88"}}}]}]');
  assert.equal(events(payload,config.account,1798239601000)[0].id,'17895678901234567');
});

test('private reply bursts stay queued until the rolling hour has capacity',async t=>{
  const {engine,comment,advance,out,run}=fixture(t);
  engine.transaction(()=>{
    for(let i=0;i<750;i++) engine.run('INSERT INTO private_attempts VALUES (?)',engine.now());
  });
  await run(comment());
  assert.equal(out.length,0);
  advance(3600001);
  await run();
  assert.equal(out.length,1);
});

test('a signed sender can erase only their own pending replies and jobs without sending a DM', async t=>{
  const {engine,graph,comment,reply,run,out}=fixture(t);
  const erase='DM Studio 데이터 삭제';
  assert.throws(()=>engine.save({...rule,media:'61',word:erase}),/삭제/);
  graph.value=false;
  await run(comment(), comment('22','55','댓글','8'));
  assert.equal(out.length,2);
  await run(reply('a',erase,'9',{is_echo:true}),reply('b',erase+' 8','9'));
  assert.equal(engine.get('SELECT count(*) AS n FROM pending').n,2);
  await run(reply('c',erase), reply('d',erase));
  assert.deepEqual(engine.all('SELECT uid FROM jobs').map(j=>j.uid),['8']);
  assert.deepEqual(engine.all('SELECT uid FROM pending').map(p=>p.uid),['8']);
  graph.value=true;
  await run(reply('e'),reply('f','확인','8'));
  assert.equal(out.length,3);
  assert.equal(out.at(-1).recipient.id,'8');
});

test('erasure during a profile lookup cancels the job and during delivery prevents recreating it', async t=>{
  const {engine,graph,comment,reply,run,out}=fixture(t);
  const erase=()=>engine.enqueue(reply('r','DM Studio 데이터 삭제'));
  graph.follows=async()=>{erase();return true};
  await run(comment());
  assert.equal(out.length,0);
  graph.follows=async()=>false;
  graph.send=async()=>{erase();return {id:'sent'}};
  await run(comment('12'));
  assert.equal(engine.get('SELECT count(*) AS n FROM jobs').n,0);
  assert.equal(engine.get('SELECT count(*) AS n FROM pending').n,0);
});
