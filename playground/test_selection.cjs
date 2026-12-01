const {test, before, after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {JSDOM, VirtualConsole} = require('jsdom');
const {Script} = require('node:vm');
const initSqlJs = require('sql.js');
const {ResearchDatabase} = require('./static/database.js');
let database, service;
const source = name => fs.readFileSync(path.join(__dirname, 'static', name), 'utf8');
before(async () => {
  const SQL = await initSqlJs();
  database = new SQL.Database(fs.readFileSync(path.join(__dirname, '../data/sustech_synthetic.sqlite')));
  service = new ResearchDatabase(database);
});
after(() => database.close());

async function until(predicate) {
  for (let i=0; i<100; i++) {
    if (predicate()) return;
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.fail('Expected UI state was not reached');
}
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return {promise, resolve};
}
async function app(t, intercept = () => null, waitForGraph = true) {
  const errors = [];
  const console = new VirtualConsole();
  console.on('jsdomError', error => errors.push(error));
  const dom = new JSDOM(source('index.html'), {url:'http://localhost/',runScripts:'outside-only',virtualConsole:console});
  const {window} = dom, document = window.document;
  const $ = selector => document.querySelector(selector);
  const arcs = [];
  // Canvas drawing and layout are browser concerns; retain emitted node positions
  // so pointer tests exercise the real hit testing and selection handlers.
  const context = {clearRect(){arcs.length=0;}, setTransform(){}, beginPath(){}, moveTo(){}, lineTo(){}, stroke(){}, fill(){}, fillRect(){}, strokeRect(){}, fillText(){}, arc(x,y,r){arcs.push({x,y,r});}, measureText(text){return {width:text.length*7};}};
  window.HTMLCanvasElement.prototype.getContext = () => context;
  window.HTMLCanvasElement.prototype.getBoundingClientRect = () => ({width:700,height:500,left:0,top:0});
  window.HTMLElement.prototype.setPointerCapture = () => {};
  window.HTMLElement.prototype.releasePointerCapture = () => {};
  window.HTMLElement.prototype.scrollIntoView = () => {};
  window.matchMedia = () => ({matches:false});
  window.ResizeObserver = class {observe(){}};
  window.requestAnimationFrame = callback => {queueMicrotask(callback);return 1;};
  window.researchData = {request: async url => {const hold=intercept(url);if(hold) await hold;return service.request(url);}};
  t.after(() => {dom.window.close();assert.deepEqual(errors, [], 'No uncaught UI errors');});
  new Script(source('app.js')).runInContext(dom.getInternalVMContext());
  new Script(source('network.js')).runInContext(dom.getInternalVMContext());
  await until(() => $('#results button[data-person]'));
  if(waitForGraph) await until(() => $('#network-loading').hidden);
  const choose = id => {$('#network-person').value=String(id);$('#network-person').dispatchEvent(new window.Event('change',{bubbles:true}));};
  const loaded = id => until(() => $('#profile-title')?.textContent === service.request('/api/researchers/'+id).full_name && $('#profile-connections')?.querySelector('button'));
  return {$,window,document,arcs,choose,loaded};
}

test('directory selection focuses the same person in the network and shows actual shared-project collaborators', async t => {
  const {$,document,loaded} = await app(t);
  $('#results button[data-person="401"]').closest('.result-row').querySelector('.result-excerpt').click();
  await loaded(401);
  assert.equal($('#network-person').value,'401');
  assert.match($('#network-title').textContent,/Ada Amato/);
  assert.equal($('#profile-view').hidden,false);
  assert.equal($('#directory-view').hidden,true);
  assert.equal(document.activeElement.id,'profile-title');
  const graph=service.request('/api/network');
  const expected=graph.links.filter(e=>e.source===401||e.target===401).map(e=>e.source===401?e.target:e.source).sort((a,b)=>a-b);
  const actual=[...$('#profile-connections').querySelectorAll('[data-person]')].map(b=>Number(b.dataset.person)).sort((a,b)=>a-b);
  assert.deepEqual(actual,expected);
});

test('network selector and canvas clicks open the inline profile', async t => {
  const {$,window,arcs,choose,loaded} = await app(t);
  choose(115);await loaded(115);
  assert.equal($('#profile-title').textContent,'Ada Ferreira');
  $('#close-profile').click();
  await until(()=>arcs.length===service.request('/api/network').nodes.length);
  const point=arcs[0], canvas=$('#network-canvas');
  for(const type of ['pointerdown','pointerup']) canvas.dispatchEvent(new window.MouseEvent(type,{bubbles:true,button:0,clientX:point.x,clientY:point.y}));
  await until(()=>!$('#profile-view').hidden && $('#profile-title')?.textContent!=='Loading profile…');
  const id=Number($('#network-person').value);
  assert.ok(id>0);
  assert.equal($('#profile-title').textContent,service.request('/api/researchers/'+id).full_name);
});

test('following collaborators and projects and returning to previous profiles updates both views', async t => {
  const {$,choose,loaded} = await app(t);
  choose(401);await loaded(401);
  const colleague=$('#profile-connections [data-person]');
  const id=Number(colleague.dataset.person);colleague.click();await loaded(id);
  assert.equal($('#network-person').value,String(id));
  $('#profile-back').click();await loaded(401);
  assert.equal($('#network-person').value,'401');
  $('#profile-content [data-project]').click();
  await until(()=>$('#profile-network').hidden && $('#profile-title')?.textContent!=='Loading profile…');
  assert.equal($('#network-person').value,'');
  $('#profile-back').click();await loaded(401);
  assert.equal($('#network-person').value,'401');
  $('#network-reset').click();
  assert.equal($('#network-person').value,'401');
  assert.equal($('#profile-view').hidden,false);
});

test('returning to results preserves query, filters, pagination and scroll position', async t => {
  const {$,window,loaded} = await app(t);
  $('#search-input').value='carbon';
  $('#area-filter').value='1';
  $('#search-form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  await until(()=>$('#result-count').textContent.includes('found'));
  $('#next-page').click();await until(()=>$('#page-info').textContent.startsWith('16–'));
  const results=$('#results').innerHTML;
  $('#results-panel').scrollTop=180;
  const person=$('#results button[data-person]');person.focus();person.click();await loaded(Number(person.dataset.person));
  $('#close-profile').click();
  assert.equal($('#search-input').value,'carbon');assert.equal($('#area-filter').value,'1');
  assert.equal($('#results').innerHTML,results);assert.equal($('#results-panel').scrollTop,180);
  assert.equal($('#network-person').value,'');assert.equal($('#directory-view').hidden,false);
  assert.equal(window.document.activeElement,person);
});

test('a late profile response cannot overwrite a newer selection or reopen closed results', async t => {
  const first=deferred(), second=deferred();
  const {$,choose,loaded} = await app(t,url=>url==='/api/researchers/401'?first.promise:url==='/api/researchers/142'?second.promise:null);
  choose(401);choose(115);await loaded(115);first.resolve();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal($('#network-person').value,'115');assert.equal($('#profile-title').textContent,'Ada Ferreira');
  choose(142);$('#close-profile').click();second.resolve();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal($('#profile-view').hidden,true);assert.equal($('#network-person').value,'');
});

test('selection before the network finishes loading is applied once it is ready', async t => {
  const graph=deferred();
  const {$,loaded}=await app(t,url=>url==='/api/network'?graph.promise:null,false);
  $('#results button[data-person="401"]').click();
  await until(()=>$('#profile-title')?.textContent==='Ada Amato');
  graph.resolve();await loaded(401);
  assert.equal($('#network-person').value,'401');assert.match($('#network-title').textContent,/Ada Amato/);
});
