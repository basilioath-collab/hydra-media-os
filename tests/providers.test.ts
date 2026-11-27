import assert from 'node:assert/strict';
import { test } from 'node:test';
import { YouTube, ProviderError } from '../packages/integrations/youtube';
import { OpenAIText,textRequest } from '../packages/integrations/openai';
import { assessment, importedTopics, score } from '../packages/domain/editorial';
import { validateArtifact } from '../packages/domain/production';
import { dossier,narrative,storyboard } from '../fixtures/editorial';

const fetchWith=(fn:(url:URL,options?:RequestInit)=>Response|Promise<Response>):typeof fetch =>
  async (input,options)=>fn(new URL(input instanceof Request?input.url:String(input)),options);
const errorCode=(code:string,retryable?:boolean,uncertain?:boolean)=>(error:unknown)=>
  error instanceof ProviderError&&error.code===code&&(retryable===undefined||retryable===error.retryable)&&
  (uncertain===undefined||uncertain===error.uncertain);
const id='UCaaaaaaaaaaaaaaaaaaaaaa';
test('weighted editorial rubric and CSV reject missing rationale, duplicate or foreign columns',()=>{
  const manual_scores={demand:10,opportunity:9,longevity:8,sources:7,visual:6,commercial:5,originality:4};
  const justifications=Object.fromEntries(Object.keys(manual_scores).map(k=>[k,'Independent editorial judgment']));
  const input=assessment.parse({manual_scores,justifications});
  assert.equal(score(input.manual_scores),78.5);
  assert.throws(()=>assessment.parse({...input,justifications:{demand:''}}));
  const channel='00000000-0000-4000-8000-000000000002';
  assert.equal(importedTopics('code,title,priority\nA-1,"A, title",7',channel)[0].priority,7);
  assert.throws(()=>importedTopics('code,title\nA-1,x\nA-1,y',channel));
  assert.throws(()=>importedTopics('code,title,state\nA-1,x,approved_for_pilot',channel));
});
test('editorial bindings, word count, license and contiguous timing',()=>{
  assert.doesNotThrow(()=>validateArtifact('research',dossier));
  assert.throws(()=>validateArtifact('research',{...dossier,claims:[{...dossier.claims[0],source_keys:['bad']}]}));
  assert.throws(()=>validateArtifact('research',{...dossier,sources:[{...dossier.sources[0],url:'https://example.com/?token=redacted'}]}));
  assert.equal((validateArtifact('script',narrative) as {word_count:number}).word_count,10);
  assert.doesNotThrow(()=>validateArtifact('storyboard',storyboard));
  assert.throws(()=>validateArtifact('storyboard',{...storyboard,estimated_duration:45}));
  assert.throws(()=>validateArtifact('storyboard',{...storyboard,scenes:[{...storyboard.scenes[0],license_status:'verified'}]}));
});
test('YouTube official endpoints use fixed host, header key, paging, hidden count and nulls',async()=>{
  const calls:string[]=[];
  const youtube=new YouTube('fixture-key',fetchWith((url,options)=>{
    assert.equal(url.hostname,'www.googleapis.com');
    assert.equal(url.searchParams.has('key'),false);
    assert.equal(new Headers(options?.headers).get('x-goog-api-key'),'fixture-key');
    assert.equal(options?.redirect,'error');
    const name=url.pathname.split('/').at(-1)!;
    calls.push(name);
    if(name==='search') return Response.json({nextPageToken:'next',items:[{id:{channelId:id},snippet:{title:'Fixture'}}]});
    if(name==='channels') {
      assert.equal(url.searchParams.get('forHandle'),'@fixture');
      return Response.json({items:[{id,snippet:{title:'Fixture'},statistics:{hiddenSubscriberCount:true,subscriberCount:'12',viewCount:'0'}}]});
    }
    if(name==='playlistItems') return Response.json({items:[{contentDetails:{videoId:'aaaaaaaaaaa'}}]});
    assert.equal(url.searchParams.get('id'),'aaaaaaaaaaa');
    return Response.json({items:[{id:'aaaaaaaaaaa',snippet:{title:'Fixture upload'}}]});
  }));
  const found=await youtube.search({q:'fixture',regionCode:'US',pageToken:'old'});
  assert.equal(found.nextPageToken,'next');
  assert.equal(found.items[0].id,id);
  const channel=await youtube.resolve('@fixture');
  assert.equal(channel.subscribers,null);
  assert.equal(channel.views,'0');
  assert.equal(channel.videos,null);
  const uploads=await youtube.uploads('fixture-playlist',async()=>{calls.push('quota');});
  assert.equal(uploads[0].views,null);
  assert.equal(uploads[0].format,'unknown');
  assert.deepEqual(calls,['search','channels','playlistItems','quota','videos']);
});
test('YouTube 403, 429, 5xx, timeout and invalid data are classified',async()=>{
  for(const [status,code,retry] of [[403,'youtube_forbidden_or_quota',false],[429,'youtube_429',true],[503,'youtube_503',true]] as const) {
    const client=new YouTube('fixture',fetchWith(()=>new Response(null,{status})));
    await assert.rejects(client.search({q:'fixture'}),errorCode(code,retry));
  }
  const timeout=new YouTube('fixture',fetchWith(()=>{throw new DOMException('Timeout','TimeoutError');}));
  await assert.rejects(timeout.search({q:'fixture'}),errorCode('youtube_network',true));
  const invalid=new YouTube('fixture',fetchWith(()=>Response.json({items:[{}]})));
  await assert.rejects(invalid.search({q:'fixture'}),errorCode('youtube_invalid_response'));
});
const response=(content:unknown,status='completed',usage:unknown={input_tokens:20,output_tokens:5})=>Response.json({
  id:'resp_fixture',status,usage,output:[{type:'message',role:'assistant',content:[content]}],
},{headers:{'x-request-id':'fixture-request'}});
test('OpenAI strict structured output uses no tools and settles even when output is rejected',async()=>{
  const request=textRequest('openai_check','Output {ok:true}.',{text:'Untrusted sample'});
  assert.match(request.instructions,/untrusted data/);
  const results:unknown[][]=[];
  const settle=async(...values:unknown[])=>{results.push(values);};
  const client=new OpenAIText('fixture',fetchWith((_url,options)=>{
    const body=JSON.parse(String(options?.body));
    assert.equal(body.text.format.strict,true);
    assert.equal(body.store,false);
    assert.equal(body.tools,undefined);
    return response({type:'output_text',text:'{"ok":true}'});
  }));
  assert.deepEqual(await client.execute('openai_check','fixture',request,settle),{ok:true});
  for(const [content,code] of [[{type:'refusal',refusal:'fixture'},'openai_refused'],[{type:'output_text',text:'{'},'openai_invalid_output']] as const) {
    const mock=new OpenAIText('fixture',fetchWith(()=>response(content)));
    await assert.rejects(mock.execute('openai_check','fixture',request,settle),errorCode(code));
  }
  assert.equal(results.length,3);
  assert.deepEqual(results[0],[20,5,'fixture-request']);
});
test('OpenAI recovers quota failures and preserves uncertainty for timeout, missing usage and 5xx',async()=>{
  const request=textRequest('openai_check','Return ok.',{sample:true});
  const costs:unknown[][]=[];
  const settle=async(...values:unknown[])=>{costs.push(values);};
  const client=new OpenAIText('fixture',fetchWith(()=>Response.json({error:{message:'limit'}},{status:429})));
  await assert.rejects(client.execute('openai_check','fixture',request,settle),errorCode('openai_429',true));
  const server=new OpenAIText('fixture',fetchWith(()=>new Response(null,{status:503})));
  await assert.rejects(server.execute('openai_check','fixture',request,settle),errorCode('openai_uncertain',false,true));
  const timeout=new OpenAIText('fixture',fetchWith(()=>{throw new DOMException('Timeout','TimeoutError');}));
  await assert.rejects(timeout.execute('openai_check','fixture',request,settle),errorCode('openai_uncertain',false,true));
  const missing=new OpenAIText('fixture',fetchWith(()=>response({type:'output_text',text:'{"ok":true}'},'completed',null)));
  await assert.rejects(missing.execute('openai_check','fixture',request,settle),errorCode('openai_missing_usage',false,true));
  assert.equal(costs.length,1);
});
test('all text agent contracts serialize through the official SDK and validate fixture outputs',async()=>{
  const fixtures={strategy:{angle:'Fixture angle',audience_question:'Fixture question',novelty:'Fixture novelty',
    outline:['One'],risks:[],missing_inputs:[]},research:dossier,script:narrative,
    fact_check:{findings:[],overall_verdict:'uncertain',gaps:['Fixture gap']},storyboard} as const;
  for(const kind of Object.keys(fixtures) as (keyof typeof fixtures)[]) {
    const request=textRequest(kind,'Fixture prompt',{brief:'Synthetic fixture'});
    const client=new OpenAIText('fixture',fetchWith((_url,options)=>{
      const body=JSON.parse(String(options?.body));
      assert.equal(body.text.format.strict,true);
      assert.equal(body.text.format.schema.additionalProperties,false);
      return response({type:'output_text',text:JSON.stringify(fixtures[kind])});
    }));
    await assert.doesNotReject(client.execute(kind,'fixture',request,async()=>{}));
  }
});
