// 清冰箱 FridgeRescue 介面冒烟测试：node tests/dom-smoke.mjs
// 用最小 DOM 桩跑 index.html 里的两段脚本，走一遍真实使用流程：
// 初始渲染 → 搜寻过滤 → 点选食材 → 标记临期 → 结果分组出现 →
// 点开菜谱看步骤 → 复制缺料清单 → 清空。
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);

function makeEl(tag, id) {
  const el = {
    tag, id: id || '', _html: '', _text: '', value: '', children: [],
    className: '', style: {}, onclick: null, title: '',
    _listeners: {},
    addEventListener(ev, fn) { (this._listeners[ev] = this._listeners[ev] || []).push(fn); },
    appendChild(c) { this.children.push(c); return c; },
    removeChild(c) { this.children = this.children.filter((x) => x !== c); return c; },
    scrollIntoView() {},
    select() {},
    click() { if (this.onclick) this.onclick(); },
    setAttribute() {},
  };
  Object.defineProperty(el, 'innerHTML', {
    get() { return el._html; },
    set(v) { el._html = String(v); el.children = []; },
  });
  Object.defineProperty(el, 'textContent', {
    get() { return el._text; },
    set(v) { el._text = String(v); },
  });
  return el;
}

const registry = {};
const copied = [];
const store = {};
const sandbox = {
  console,
  module: { exports: {} },
  navigator: {
    clipboard: {
      writeText(text) { copied.push(text); return Promise.resolve(); },
    },
  },
  localStorage: {
    getItem(k) { return k in store ? store[k] : null; },
    setItem(k, v) { store[k] = String(v); },
    removeItem(k) { delete store[k]; },
  },
  document: {
    getElementById(id) {
      if (!registry[id]) registry[id] = makeEl('div', id);
      return registry[id];
    },
    createElement(tag) { return makeEl(tag); },
    body: makeEl('body'),
    execCommand() { return true; },
  },
};
vm.createContext(sandbox);
for (const code of scripts) vm.runInContext(code, sandbox);
const FR = sandbox.FR;
if (!FR) throw new Error('介面层没有挂出 FR');

let pass = 0, fail = 0;
const failures = [];
function t(name, fn) {
  try {
    const r = fn();
    if (r && typeof r.then === 'function') return r.then(() => { pass++; }, (e) => { fail++; failures.push(name + ' → ' + e.message); });
    pass++;
  } catch (e) { fail++; failures.push(name + ' → ' + e.message); }
}
function ok(cond, msg) { if (!cond) throw new Error(msg); }
function eq(a, b, msg) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(msg + '：期望 ' + JSON.stringify(b) + '，实际 ' + JSON.stringify(a));
}
function countButtons(node) {
  let n = 0;
  (function walk(e) {
    if (e.tag === 'button') n++;
    (e.children || []).forEach(walk);
  })(node);
  return n;
}
const grid = () => sandbox.document.getElementById('ingGrid');
const results = () => sandbox.document.getElementById('results');
function htmlOf(node) {
  let s = node.innerHTML || '';
  (node.children || []).forEach((c) => { s += htmlOf(c); });
  return s;
}
const resultsHtml = () => htmlOf(results());
const status = () => sandbox.document.getElementById('copyStatus');

const steps = [];
steps.push(t('初始渲染：41 个食材按钮', () => {
  eq(countButtons(grid()), 41, '食材按钮数不对');
}));
steps.push(t('搜寻「西红柿」：只剩 1 个食材按钮', () => {
  const q = sandbox.document.getElementById('q');
  q.value = '西红柿';
  q._listeners.input.forEach((fn) => fn({ target: q }));
  eq(countButtons(grid()), 1, '过滤后应剩 1 个按钮');
  q.value = '';
  q._listeners.input.forEach((fn) => fn({ target: q }));
  eq(countButtons(grid()), 41, '清空搜寻应回到 41 个');
}));
steps.push(t('点选食材：选 4 样，齐全组出现西红柿炒鸡蛋', () => {
  FR.toggleSelect('tomato');
  FR.toggleSelect('egg');
  FR.toggleSelect('potato');
  FR.toggleSelect('pepper');
  eq(FR.state.selected.length, 4, '应选 4 样');
  ok(resultsHtml().includes('西红柿炒鸡蛋'), '齐全组应有西红柿炒鸡蛋');
  ok(resultsHtml().includes('食材齐全'), '应有齐全分组标题');
  ok(resultsHtml().includes('只差 1 样'), '应有只差 1 样分组标题');
  ok(resultsHtml().includes('只差 2 样'), '应有只差 2 样分组标题');
  ok(resultsHtml().includes('土豆丝炒肉'), '只差 1 样组应有土豆丝炒肉');
}));
steps.push(t('标记临期：青椒土豆丝排到齐全组最前面', () => {
  FR.toggleUrgent('potato');
  eq(FR.state.urgent.length, 1, '应标 1 样临期');
  const h = resultsHtml();
  ok(h.indexOf('青椒土豆丝') !== -1 && h.indexOf('青椒土豆丝') < h.indexOf('西红柿炒鸡蛋'), '用了临期土豆的菜应排前面');
  ok(h.includes('用了临期食材'), '应标出用了临期食材');
}));
steps.push(t('点开菜谱：看到用料和做法步骤', () => {
  FR.toggleRecipe('r01');
  const h = resultsHtml();
  ok(h.includes('鸡蛋打散'), '应看到做法步骤');
  ok(h.includes('西红柿 2个'), '应看到用料和用量');
}));
steps.push(t('复制缺料清单：剪贴板拿到清单，状态显示已复制', async () => {
  const done = await FR.copyShoppingList();
  ok(done, '复制应成功');
  eq(copied.length, 1, '应复制 1 次');
  ok(copied[0].includes('猪肉'), '清单应含缺的猪肉');
  ok(copied[0].includes('150克'), '清单应含用量');
  ok(status().textContent.includes('已复制'), '状态应显示已复制');
}));
steps.push(t('localStorage：已选食材存下来了', () => {
  ok(store['fridge-rescue-v1'], '应写入 localStorage');
  const saved = JSON.parse(store['fridge-rescue-v1']);
  eq(saved.selected.length, 4, '存的已选应为 4 样');
  eq(saved.urgent, ['potato'], '存的临期应为土豆');
}));
steps.push(t('清空：选取消零、结果回到引导', () => {
  FR.clearAll();
  eq(FR.state.selected.length, 0, '选曲应清空');
  eq(FR.state.urgent.length, 0, '临期应清空');
  ok(resultsHtml().includes('先选'), '结果区应回到引导');
}));

await Promise.all(steps);
console.log(`\n介面冒烟：${pass} 通过，${fail} 失败（共 ${pass + fail} 项）`);
if (fail) { console.log(failures.join('\n')); process.exit(1); }
