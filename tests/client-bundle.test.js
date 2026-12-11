import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Source-pack check: build artifacts are generated on the member and not tracked.
const SOURCE = new URL('../src/client/index.jsx', import.meta.url)

// 把源码里所有「CSS 常量 = 反引号模板」切出来。名字里带 CSS 的都算：这是模板
// 被提前闭合的高危区（CSS 注释是自由文本，手滑写个反引号就闭合了字符串）。
// 不写完整 JS 词法器，只走「找声明 → 找闭合反引号」两步，够用且不会误判。
function cssTemplates() {
  const src = readFileSync(SOURCE, 'utf8')
  const out = []
  const decl = /const\s+([A-Za-z0-9_$]*CSS[A-Za-z0-9_$]*)\s*=\s*`/g
  let m
  while ((m = decl.exec(src))) {
    const from = decl.lastIndex
    let i = from
    while (i < src.length) {
      if (src[i] === '\\') { i += 2; continue }
      if (src[i] === '`') break
      i++
    }
    const line = src.slice(0, m.index).split('\n').length
    out.push({ name: m[1], line, body: src.slice(from, i), after: src.slice(i + 1, i + 4) })
  }
  return out
}

test('every CSS template in the source is still one intact string', () => {
  const tpl = cssTemplates()
  assert.ok(tpl.length >= 2, '至少 CSS 与 SIDEBAR_AUG_CSS 两段')
  for (const t of tpl) {
    const brace = t.body.split('{').length - 1
    const close = t.body.split('}').length - 1
    // 模板被提前闭合时，剩下的 CSS 会碎成 JS，通常连带花括号失衡。
    assert.equal(brace, close, `${t.name}（第 ${t.line} 行）花括号不平衡：裁断了？`)
    // 收尾必须是「反引号后面接正常语句」；接 . 或 - 说明字符串成了某个表达式的
    // 左值，正是 issue #33 的形态（`.dsm` 属性 + `sub` 相减）。
    assert.equal(t.after.trimStart()[0] === '.', false, `${t.name} 后面紧跟属性访问，模板已被截断`)
    assert.equal(t.after.trimStart()[0] === '-', false, `${t.name} 后面紧跟减号，模板已被截断`)
    // CSS 里写 ${ 会被当插值求值，而不是文本。
    assert.equal(t.body.includes('${'), false, `${t.name} 里有 \${，会被插值`)
  }
})

test('SIDEBAR_AUG_CSS keeps no backtick inside its template', () => {
  const css = cssTemplates().find((t) => t.name === 'SIDEBAR_AUG_CSS')
  assert.ok(css, '找不到 SIDEBAR_AUG_CSS')
  assert.equal(css.body.includes('`'), false, '模板内出现反引号 → 字符串会被提前闭合')
  // 尾部规则必须在：它是「模板真的走完」的最短证据。
  assert.ok(css.body.includes('.dsm-sub-row .dsm-sub-name{flex:0 1 auto}'))
  assert.ok(css.body.includes('prefers-reduced-motion'))
})

test('SIDEBAR_AUG_CSS keeps .dsm-tag hover/focus-only and unifies tag radius to 9px', () => {
  const sidebarCss = cssTemplates().find((t) => t.name === 'SIDEBAR_AUG_CSS')
  const panelCss = cssTemplates().find((t) => t.name === 'CSS')
  assert.ok(sidebarCss && panelCss)
  assert.equal(sidebarCss.body.includes('.dsm-row-active>.dsm-tag'), false, '选中行不应常驻 .dsm-tag')
  assert.ok(sidebarCss.body.includes('.dsm-tag{display:inline-flex;align-items:center;margin-left:auto;padding:1px 7px;border-radius:9px'))
  assert.ok(sidebarCss.body.includes('.dsm-kids-badge{appearance:none;display:inline-flex;align-items:center;gap:4px;margin-left:auto;padding:1px 7px;border:none;border-radius:9px'))
  assert.ok(panelCss.body.includes('.archv-stamp{') && panelCss.body.includes('border-radius:var(--dsm-radius-tag)'))
  assert.ok(panelCss.body.includes('.sess-fbtn{') && !panelCss.body.includes('.sess-fbtn{appearance:none;min-height:30px;padding:0 12px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);border-radius:999px'))
})
