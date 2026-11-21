// 清冰箱 FridgeRescue 自测：node tests/test.mjs
// 做法：读 index.html，把所有 <script> 块放进 vm 里跑（不提供 document，
// 界面层自动跳过），只测纯函数；再做 HTML 结构与零依赖检查。
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
if (scripts.length < 2) throw new Error('index.html 里应有 2 个 script 块（纯函数 + 界面层）');

const sandbox = { console, module: { exports: {} } };
vm.createContext(sandbox);
for (const code of scripts) vm.runInContext(code, sandbox);
const FR = sandbox.module.exports;
for (const fn of ['missingOf', 'matchRecipes', 'shoppingListText', 'searchIngredients', 'findIngredient', 'findRecipe', 'ingredientName', 'catName']) {
  if (typeof FR[fn] !== 'function') throw new Error('缺少导出函数: ' + fn);
}
for (const arr of ['INGREDIENTS', 'RECIPES', 'CATEGORIES']) {
  if (!Array.isArray(FR[arr])) throw new Error('缺少导出数据: ' + arr);
}

let pass = 0, fail = 0;
const failures = [];
function t(name, fn) {
  try { fn(); pass++; }
  catch (e) { fail++; failures.push(name + ' → ' + e.message); }
}
function eq(a, b, msg) {
  if (JSON.stringify(a) !== JSON.stringify(b)) {
    throw new Error(msg + '：期望 ' + JSON.stringify(b) + '，实际 ' + JSON.stringify(a));
  }
}
function ok(cond, msg) { if (!cond) throw new Error(msg); }
const byId = (id) => FR.RECIPES.find((r) => r.id === id);

// ---------- 菜谱与食材数据完整性 ----------
t('菜谱正好 60 道', () => eq(FR.RECIPES.length, 60, '菜谱数不对'));
t('食材正好 41 项（任务清单逐项数过：6+8+5+8+1+7+6）', () => eq(FR.INGREDIENTS.length, 41, '食材数不对'));
t('分类正好 7 个', () => eq(FR.CATEGORIES.length, 7, '分类数不对'));
t('菜谱 id 唯一', () => {
  const ids = FR.RECIPES.map((r) => r.id);
  eq(new Set(ids).size, ids.length, '有重复菜谱 id');
});
t('食材 id 唯一', () => {
  const ids = FR.INGREDIENTS.map((g) => g.id);
  eq(new Set(ids).size, ids.length, '有重复食材 id');
});
t('每道菜的食材 id 都在食材表里', () => {
  const known = new Set(FR.INGREDIENTS.map((g) => g.id));
  for (const r of FR.RECIPES) {
    for (const x of r.ings) {
      if (!known.has(x.id)) throw new Error(r.id + ' ' + r.name + ' 用了不存在的食材: ' + x.id);
    }
  }
});
t('每道菜 ≥1 种食材、步骤 3–5 步、时长是数字、难度合法', () => {
  for (const r of FR.RECIPES) {
    if (r.ings.length < 1) throw new Error(r.id + ' 没有食材');
    if (r.steps.length < 3 || r.steps.length > 5) throw new Error(r.id + ' 步骤数 ' + r.steps.length);
    if (typeof r.time !== 'number' || r.time <= 0) throw new Error(r.id + ' 时长非法：' + r.time);
    if (!['简单', '中等', '稍难'].includes(r.level)) throw new Error(r.id + ' 难度非法：' + r.level);
    for (const x of r.ings) if (!x.amt) throw new Error(r.id + ' 食材 ' + x.id + ' 缺用量');
  }
});
t('每个分类都有食材', () => {
  for (const c of FR.CATEGORIES) ok(FR.INGREDIENTS.some((g) => g.cat === c.id), '分类 ' + c.id + ' 没有食材');
});
t('每类食材数：叶菜6/瓜果8/根茎5/菌菇豆制品8/花菜1/肉蛋海鲜7/主食干货6', () => {
  const n = {};
  for (const g of FR.INGREDIENTS) n[g.cat] = (n[g.cat] || 0) + 1;
  eq(n, { leafy: 6, melon: 8, root: 5, fungi: 8, flower: 1, meat: 7, staple: 6 }, '分类数量不对');
});
t('常备调料表存在且不计入缺料', () => {
  ok(FR.PANTRY.includes('葱姜蒜') || FR.PANTRY.includes('葱'), '常备调料缺葱姜蒜');
  ok(FR.PANTRY.length >= 10, '常备调料太少');
});

// ---------- missingOf ----------
t('missingOf：全有回空数组', () => eq(FR.missingOf(byId('r01'), ['tomato', 'egg']), [], '应为空'));
t('missingOf：缺 1 样', () => eq(FR.missingOf(byId('r02'), ['potato', 'pepper']), ['pork'], '应缺猪肉'));
t('missingOf：缺 2 样按菜谱顺序', () => eq(FR.missingOf(byId('r12'), []), ['eggplant', 'pork'], '顺序应与菜谱一致'));

// ---------- matchRecipes 三组分流 ----------
const sel = ['tomato', 'egg', 'potato', 'pepper'];
t('matchRecipes：齐全组 4 道（西红柿炒鸡蛋/青椒土豆丝/西红柿鸡蛋汤/蒸蛋羹）', () => {
  const m = FR.matchRecipes(sel, []);
  eq(m.full.map((x) => x.recipe.id).sort(), ['r01', 'r03', 'r35', 'r47'], '齐全组不对');
  ok(m.full.every((x) => x.missing.length === 0), '齐全组缺料应为 0');
});
t('matchRecipes：只差 1 样组含土豆丝炒肉（缺猪肉）', () => {
  const m = FR.matchRecipes(sel, []);
  const r02 = m.miss1.find((x) => x.recipe.id === 'r02');
  ok(r02, 'miss1 里应有土豆丝炒肉');
  eq(r02.missing, ['pork'], '土豆丝炒肉应只缺猪肉');
  ok(m.miss1.every((x) => x.missing.length === 1), 'miss1 缺料都应为 1');
});
t('matchRecipes：只差 2 样组含红烧茄子（缺茄子、猪肉）', () => {
  const m = FR.matchRecipes(sel, []);
  const r12 = m.miss2.find((x) => x.recipe.id === 'r12');
  ok(r12, 'miss2 里应有红烧茄子');
  eq(r12.missing, ['eggplant', 'pork'], '红烧茄子应缺茄子和猪肉');
  ok(m.miss2.every((x) => x.missing.length === 2), 'miss2 缺料都应为 2');
});
t('matchRecipes：缺 3 样以上不展示', () => {
  const m = FR.matchRecipes(sel, []);
  const all = [...m.full, ...m.miss1, ...m.miss2].map((x) => x.recipe.id);
  ok(!all.includes('r41'), '扬州炒饭缺 4 样，不应展示');
  ok(!all.includes('r24'), '土豆炖牛肉缺 3 样，不应展示');
});
t('matchRecipes：空选时齐全组为空，只差 1/2 样组为 1~2 种食材的菜', () => {
  const m = FR.matchRecipes([], []);
  eq(m.full.length, 0, '空选齐全组应为空');
  const one = FR.RECIPES.filter((r) => r.ings.length === 1).length;
  const two = FR.RECIPES.filter((r) => r.ings.length === 2).length;
  eq(m.miss1.length, one, '只差 1 样组应为单食材菜数');
  eq(m.miss2.length, two, '只差 2 样组应为双食材菜数');
});
t('matchRecipes：临期命中优先排序', () => {
  const m = FR.matchRecipes(sel, ['potato']);
  eq(m.full[0].recipe.id, 'r03', '标了临期的土豆，青椒土豆丝应排齐全组第一');
  ok(m.full[0].urgentHit, '第一道应命中临期');
  const plain = FR.matchRecipes(sel, []);
  ok(!plain.full[0].urgentHit, '没标临期时不应有 urgentHit');
});
t('matchRecipes：同组内耗时短的排前面', () => {
  const m = FR.matchRecipes(['egg', 'flour', 'potato'], []);
  const times = m.full.map((x) => x.recipe.time);
  eq(times, [...times].sort((a, b) => a - b), '齐全组应按耗时升序');
});
t('matchRecipes：未知食材 id 不影响结果', () => {
  const m = FR.matchRecipes(['tomato', 'egg', '不存在'], []);
  ok(m.full.some((x) => x.recipe.id === 'r01'), '西红柿炒鸡蛋仍应齐全');
});

// ---------- shoppingListText ----------
t('shoppingListText：按菜分组列出缺料与用量', () => {
  const text = FR.shoppingListText([byId('r02')], ['potato', 'pepper']);
  ok(text.includes('土豆丝炒肉'), '应含菜名');
  ok(text.includes('猪肉'), '应含缺料名');
  ok(text.includes('150克'), '应含用量');
});
t('shoppingListText：多道菜合并采购去重', () => {
  const text = FR.shoppingListText([byId('r02'), byId('r12')], ['potato', 'pepper']);
  ok(text.includes('合并采购'), '应有合并采购段');
  const merged = text.split('合并采购：')[1];
  eq((merged.match(/猪肉/g) || []).length, 1, '合并段里猪肉应只出现一次');
  ok(merged.includes('150克') && merged.includes('100克'), '合并段应含两道菜的用量');
});
t('shoppingListText：食材齐全时说不用买菜', () => {
  const text = FR.shoppingListText([byId('r01')], ['tomato', 'egg']);
  ok(text.includes('不用再买菜'), '应提示不用买菜');
});

// ---------- searchIngredients ----------
t('searchIngredients：搜中文名找到西红柿', () => eq(FR.searchIngredients('西红柿').map((g) => g.id), ['tomato'], '应找到 tomato'));
t('searchIngredients：搜拼音首字母 xhs 找到西红柿', () => eq(FR.searchIngredients('xhs').map((g) => g.id), ['tomato'], '应找到 tomato'));
t('searchIngredients：搜「土豆」找到土豆', () => eq(FR.searchIngredients('土豆').map((g) => g.id), ['potato'], '应找到 potato'));
t('searchIngredients：搜「蛋」找到鸡蛋等含蛋食材', () => {
  const ids = FR.searchIngredients('蛋').map((g) => g.id);
  ok(ids.includes('egg'), '应含鸡蛋');
});
t('searchIngredients：空查询回全部 41 项', () => eq(FR.searchIngredients('').length, 41, '空查询数量不对'));
t('searchIngredients：查不到回空数组', () => eq(FR.searchIngredients('不存在的词xyz'), [], '应回空数组'));

// ---------- HTML 结构与零依赖 ----------
t('HTML 含必要元素 id', () => {
  for (const id of ['q', 'ingGrid', 'selected', 'selCount', 'btnCopy', 'btnClear', 'copyStatus', 'listText', 'results']) {
    ok(html.includes('id="' + id + '"'), '缺 id: ' + id);
  }
});
t('HTML 提到常备调料不计入缺料', () => {
  ok(html.includes('常备'), '页面应说明常备调料');
  ok(html.includes('葱姜蒜'), '页面应列出葱姜蒜');
});
t('零外部依赖：无 http 引用、无 CDN', () => {
  ok(!html.includes('http://') && !html.includes('https://'), '不应含外部链接');
  ok(!/<link[^>]+href=/i.test(html), '不应含外部 link');
  ok(!/<script[^>]+src=/i.test(html), '不应含外部 script');
});
t('README 存在且提到用法', () => {
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  ok(readme.includes('清冰箱') || readme.includes('FridgeRescue'), 'README 缺项目名');
  ok(readme.includes('点选') || readme.includes('点一点'), 'README 缺用法');
});
t('LICENSE 存在且是 MIT', () => {
  const lic = fs.readFileSync(path.join(root, 'LICENSE'), 'utf8');
  ok(lic.includes('MIT License'), 'LICENSE 应为 MIT');
});
t('示例文件存在且提到真实菜名', () => {
  const ex = fs.readFileSync(path.join(root, 'examples', '剩料示例.md'), 'utf8');
  ok(ex.includes('西红柿炒鸡蛋'), '示例应含真实菜名');
  ok(ex.includes('西红柿') && ex.includes('土豆'), '示例应含示例食材');
});

console.log(`\n自测结果：${pass} 通过，${fail} 失败（共 ${pass + fail} 项）`);
if (fail) { console.log(failures.join('\n')); process.exit(1); }
