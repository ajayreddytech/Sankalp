import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown } from '../js/markdown.js';

test('headings, bold, italic, strike and code render', () => {
  assert.equal(renderMarkdown('# Plan'), '<h1>Plan</h1>');
  assert.equal(renderMarkdown('## Sub'), '<h2>Sub</h2>');
  assert.equal(renderMarkdown('**bold** and *it* and _it2_ and ~~gone~~ and `x*y`'),
    '<p><strong>bold</strong> and <em>it</em> and <em>it2</em> and <del>gone</del> and <code>x*y</code></p>');
});

test('lists and quotes render, and paragraphs break on blank lines', () => {
  assert.equal(renderMarkdown('- a\n- b\n\n1. one\n2. two'), '<ul><li>a</li><li>b</li></ul><ol><li>one</li><li>two</li></ol>');
  assert.equal(renderMarkdown('> quoted'), '<blockquote><p>quoted</p></blockquote>');
  assert.equal(renderMarkdown('line one\nline two\n\nnext'), '<p>line one<br>line two</p><p>next</p>');
});

test('links are live, open in a new tab, and bare web addresses link too', () => {
  assert.equal(renderMarkdown('[Docs](https://example.com/a?b=1&c=2)'),
    '<p><a href="https://example.com/a?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">Docs</a></p>');
  assert.equal(renderMarkdown('see https://example.com.'),
    '<p>see <a href="https://example.com" target="_blank" rel="noopener noreferrer">https://example.com</a>.</p>');
  assert.equal(renderMarkdown('www.example.org'),
    '<p><a href="https://www.example.org" target="_blank" rel="noopener noreferrer">www.example.org</a></p>');
  assert.equal(renderMarkdown('mail [me](mailto:a@b.co)'),
    '<p>mail <a href="mailto:a@b.co" target="_blank" rel="noopener noreferrer">me</a></p>');
});

test('setext and ATX headings, rules, and nested quotes', () => {
  assert.equal(renderMarkdown('Title\n====='), '<h1>Title</h1>');
  assert.equal(renderMarkdown('Sub\n---'), '<h2>Sub</h2>');
  assert.equal(renderMarkdown('#### Deep'), '<h4>Deep</h4>');
  assert.equal(renderMarkdown('***'), '<hr>');
  assert.equal(renderMarkdown('> outer\n>> inner'), '<blockquote><p>outer</p><blockquote><p>inner</p></blockquote></blockquote>');
});

test('fenced and indented code are shown exactly, never formatted', () => {
  assert.equal(renderMarkdown('```js\nx *y* <b>\n```'), '<pre><code class="language-js">x *y* &lt;b&gt;</code></pre>');
  assert.equal(renderMarkdown('    code *here*'), '<pre><code>code *here*</code></pre>');
  assert.equal(renderMarkdown('`` a ` b ``'), '<p><code>a ` b</code></p>');
});

test('nested and task lists, loose and tight', () => {
  assert.equal(renderMarkdown('- a\n  - b\n- c'),
    '<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul>');
  assert.equal(renderMarkdown('- [ ] todo\n- [x] done'),
    '<ul><li class="task"><input type="checkbox" disabled> todo</li><li class="task"><input type="checkbox" disabled checked> done</li></ul>');
  assert.equal(renderMarkdown('- a\n\n- b'), '<ul><li><p>a</p></li><li><p>b</p></li></ul>');
  assert.equal(renderMarkdown('3. three\n4. four'), '<ol start="3"><li>three</li><li>four</li></ol>');
});

test('emphasis combinations follow the CommonMark rules', () => {
  assert.equal(renderMarkdown('***both***'), '<p><em><strong>both</strong></em></p>');
  assert.equal(renderMarkdown('**a *b* c**'), '<p><strong>a <em>b</em> c</strong></p>');
  assert.equal(renderMarkdown('snake_case_name'), '<p>snake_case_name</p>');
  assert.equal(renderMarkdown('2 * 3 * 4'), '<p>2 * 3 * 4</p>');
});

test('tables with alignment', () => {
  assert.equal(renderMarkdown('| a | b |\n|:--|--:|\n| 1 | 2 |'),
    '<table><thead><tr><th style="text-align:left">a</th><th style="text-align:right">b</th></tr></thead>'
    + '<tbody><tr><td style="text-align:left">1</td><td style="text-align:right">2</td></tr></tbody></table>');
});

test('escapes, entities, images, reference links, and hard breaks', () => {
  assert.equal(renderMarkdown('\\*not em\\*'), '<p>*not em*</p>');
  assert.equal(renderMarkdown('&copy; &amp;'), '<p>© &amp;</p>');
  assert.equal(renderMarkdown('![pic](https://a.com/x.png "t")'),
    '<p><img src="https://a.com/x.png" alt="pic" title="t" loading="lazy"></p>');
  assert.equal(renderMarkdown('[Go][g]\n\n[g]: https://a.com'),
    '<p><a href="https://a.com" target="_blank" rel="noopener noreferrer">Go</a></p>');
  assert.equal(renderMarkdown('a\\\nb'), '<p>a<br>b</p>');
  assert.equal(renderMarkdown('<img src=x onerror=alert(1)>'), '<p>&lt;img src=x onerror=alert(1)&gt;</p>');
});

test('typed HTML and unsafe links never become markup', () => {
  assert.equal(renderMarkdown('<script>alert(1)</script>'), '<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>');
  assert.equal(renderMarkdown('[bad](javascript:alert(1))'), '<p>[bad](javascript:alert(1))</p>');
  const attack = renderMarkdown('[x](https://a.com"onmouseover="y)');   // quotes can never close the href
  assert.ok(!/onmouseover="/.test(attack) && !/href="[^"]*"[^>]*onmouseover/.test(attack), attack);
  assert.equal(renderMarkdown(''), '');
});

test('reference links and images: full, collapsed and shortcut forms', () => {
  const defs = '\n\n[docs]: https://a.com/docs\n[pic]: https://a.com/p.png "Logo"';
  assert.equal(renderMarkdown('[Read the docs][docs]' + defs),
    '<p><a href="https://a.com/docs" target="_blank" rel="noopener noreferrer">Read the docs</a></p>');
  assert.equal(renderMarkdown('[docs][]' + defs),
    '<p><a href="https://a.com/docs" target="_blank" rel="noopener noreferrer">docs</a></p>');
  assert.equal(renderMarkdown('[docs]' + defs),
    '<p><a href="https://a.com/docs" target="_blank" rel="noopener noreferrer">docs</a></p>');
  assert.equal(renderMarkdown('![Logo alt][pic]' + defs),
    '<p><img src="https://a.com/p.png" alt="Logo alt" title="Logo" loading="lazy"></p>');
});

test('footnotes: numbered in the order they are used, with a list at the end', () => {
  assert.equal(renderMarkdown('Text[^1] and more[^note-a].\n\n[^1]: First note.\n[^note-a]: Second *note*.'),
    '<p>Text<sup class="fn-ref"><a href="#fn-1" data-fn="fn-1" id="fnref-1">1</a></sup> and more'
    + '<sup class="fn-ref"><a href="#fn-note-a" data-fn="fn-note-a" id="fnref-note-a">2</a></sup>.</p>'
    + '<section class="footnotes"><ol>'
    + '<li id="fn-1">First note. <a href="#fnref-1" data-fn="fnref-1" class="fn-back" aria-label="Back to the text">↩</a></li>'
    + '<li id="fn-note-a">Second <em>note</em>. <a href="#fnref-note-a" data-fn="fnref-note-a" class="fn-back" aria-label="Back to the text">↩</a></li>'
    + '</ol></section>');
  // a note that is never used is not shown, and an unknown label stays as typed
  assert.equal(renderMarkdown('[^missing] text'), '<p>[^missing] text</p>');
});

test('allowed inline HTML passes through; other tags stay as text and are never executable', () => {
  assert.equal(renderMarkdown('Press <kbd>Ctrl</kbd> + <kbd>S</kbd>'),
    '<p>Press <kbd>Ctrl</kbd> + <kbd>S</kbd></p>');
  assert.equal(renderMarkdown('<mark>hot</mark> x<sup>2</sup> H<sub>2</sub>O <ins>new</ins>'),
    '<p><mark>hot</mark> x<sup>2</sup> H<sub>2</sub>O <ins>new</ins></p>');
  assert.equal(renderMarkdown('<abbr title="Hyper Text">HTML</abbr>'),
    '<p><abbr title="Hyper Text">HTML</abbr></p>');
  assert.equal(renderMarkdown('<kbd onclick="x()">a</kbd>'), '<p><kbd>a</kbd></p>');
  assert.equal(renderMarkdown('<img src=x onerror=alert(1)>'), '<p>&lt;img src=x onerror=alert(1)&gt;</p>');
  assert.equal(renderMarkdown('<script>x</script> <kbd>open'), '<p>&lt;script&gt;x&lt;/script&gt; <kbd>open</kbd></p>');
});
