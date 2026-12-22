import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const Parser = require("tree-sitter");
const Razor = require("../../bindings/node");

function parse(source) {
  const parser = new Parser();
  parser.setLanguage(Razor);
  return parser.parse(source).rootNode;
}

function textsOf(root, type) {
  return root.descendantsOfType(type).map((node) => node.text);
}

function assertImplicitExpressions(cases) {
  for (const [source, ...expected] of cases) {
    const root = parse(source);
    assert.equal(root.hasError, false, `${source}\n${root}`);
    assert.deepEqual(textsOf(root, "razor_implicit_expression"), expected, source);
  }
}

test("operators in content end an implicit expression", () => {
  assertImplicitExpressions([
    ["<p>@a.B/@c.D</p>", "@a.B", "@c.D"],
    ["<p>@a-@b</p>", "@a", "@b"],
    ["<p>@a=@b</p>", "@a", "@b"],
    ["<p>@a*@b</p>", "@a", "@b"],
    ["<p>@x/12</p>", "@x"],
    ["<p>@Major.@Minor</p>", "@Major", "@Minor"],
    ["<p>@a.b().@c.d</p>", "@a.b()", "@c.d"],
    ["<p>@a?.b=@c</p>", "@a?.b", "@c"],
    ["<p>@a?.b=</p>", "@a?.b"],
  ]);
});

test("operators in quoted attributes end an implicit expression", () => {
  assertImplicitExpressions([
    ['<a id="@a-@b">x</a>', "@a", "@b"],
    ['<a href="/x/@a/@b">x</a>', "@a", "@b"],
    ['<img class="@a.@b"/>', "@a", "@b"],
    ['<a t="@m.N (@m.Id)">x</a>', "@m.N", "@m.Id"],
    ['<a t="@m.N (@m.Id">x</a>', "@m.N", "@m.Id"],
    ['<p title="@a.b -@x">x</p>', "@a.b", "@x"],
    ['<label title="@b *">x</label>', "@b"],
    ['<div style="width:@w%">x</div>', "@w"],
    ['<a href="/x/@b/">x</a>', "@b"],
    ['<a href="/@Model.Name/css">x</a>', "@Model.Name"],
    ['<a title="@a {x}">x</a>', "@a"],
    ['<a title="@a//x">x</a>', "@a"],
  ]);
});

test("text after an attribute expression keeps the next attribute", () => {
  for (const source of [
    '<a title="@b *" class="c">x</a>',
    '<div style="width:@w%" class="c">x</div>',
    '<a href="/x/@b/" class="c">x</a>',
  ]) {
    const root = parse(source);
    assert.equal(root.hasError, false, source);
    assert.deepEqual(textsOf(root, "string_literal"), [], source);
    assert.deepEqual(textsOf(root, "binary_expression"), [], source);
  }
});

test("sentence punctuation stays outside an implicit expression", () => {
  assertImplicitExpressions([
    ["<p>Hello, @user.Identity?.Name!</p>", "@user.Identity?.Name"],
    ["<p>@a.N!.Length</p>", "@a.N!.Length"],
    ["<p>@a![0]</p>", "@a![0]"],
    ['<p title="Delete @x?"></p>', "@x"],
    ['<p title="Delete @x."></p>', "@x"],
    ['<p title="Delete @x!"></p>', "@x"],
  ]);
});

test("implicit expressions keep calls, indexes, generics and await", () => {
  assertImplicitExpressions([
    ["<p>@a.b(c + d, e => e.f)[0]?.g</p>", "@a.b(c + d, e => e.f)[0]?.g"],
    ["<p>@await Html.PartialAsync(\"x\")</p>", '@await Html.PartialAsync("x")'],
    ["<p>@Get<int>(x)</p>", "@Get<int>(x)"],
    ["<p>@string.Format(\"{0}\", x)</p>", '@string.Format("{0}", x)'],
    ["<p>@this.Name @base.Name</p>", "@this.Name", "@base.Name"],
    ['<Foo Bar="@true" Baz="@null" />', "@true", "@null"],
  ]);
});

test("single-quoted attributes keep the full implicit expression", () => {
  assertImplicitExpressions([
    [`<div data-x='@Html.Raw(b.c("x"))'></div>`, `@Html.Raw(b.c("x"))`],
    [`<a href='@Url.Action("a", "b")'>x</a>`, `@Url.Action("a", "b")`],
    ["<p id='@a.b'>x</p>", "@a.b"],
    ["<p id='x @a[0] y-@b'>x</p>", "@a[0]", "@b"],
    ["<Foo Bar='@a.b'/>", "@a.b"],
  ]);
});

test("component attributes mix text and implicit expressions", () => {
  assertImplicitExpressions([
    ['<div Class="btn @a active">x</div>', "@a"],
    ['<Foo Style="width: @w px; height: @h px"/>', "@w", "@h"],
    ['<Foo Style="@a b"/>', "@a"],
    ['<Foo Href="@a/@b"/>', "@a", "@b"],
    ['<div ID="row-@item.Id">x</div>', "@item.Id"],
    ['<Foo Bar="item-@item.Name.Foo"/>', "@item.Name.Foo"],
    ['<Foo Email="user.name@example.com"/>'],
  ]);
});

test("component attributes keep single-quoted lambdas and whole names", () => {
  for (const [source, count] of [
    [`<Foo OnClick='() => Run("x")'>y</Foo>`, 1],
    ['<Foo A_b="1">y</Foo>', 1],
    ['<Foo TItem_x="int">y</Foo>', 1],
    ["<Foo Bar=5px />", 1],
    ["<Foo Bar=5 />", 1],
  ]) {
    const root = parse(source);
    assert.equal(root.hasError, false, source);
    assert.equal(root.descendantsOfType("component_attribute").length, count, source);
    assert.equal(
      root.descendantsOfType("component_attribute")[0].text,
      source.slice(5, source.search(/( \/)?>(y|$)/)),
    );
  }
});

test("a variable named code is an ordinary expression", () => {
  assertImplicitExpressions([
    ["<li>@code.Name</li>", "@code.Name"],
    ['<li value="@code.Id">@code</li>', "@code.Id", "@code"],
    ["<li>@code[0]</li>", "@code[0]"],
  ]);
  assert.equal(textsOf(parse("@code { int x; }"), "razor_block").length, 1);
});

test("the section keyword excludes trailing whitespace", () => {
  const root = parse("@section Scripts {\n  <p>hi</p>\n}");
  assert.equal(root.hasError, false);
  assert.equal(root.descendantsOfType("razor_section")[0].child(1).text, "section");
});

test("comments end at the first closing delimiter with extra dashes", () => {
  for (const dashes of ["--", "---", "----", "-----", "------"]) {
    const root = parse(`<!-- a ${dashes}><p>x</p><!-- b -->`);
    assert.equal(root.hasError, false, dashes);
    assert.deepEqual(
      root.namedChildren.map((node) => node.type),
      ["html_comment", "element", "html_comment"],
    );
  }
  for (const source of ["<!--- Header ---><p>x</p>", "<!-- a -- b - c --><p>x</p>", "<!----><p>x</p>"]) {
    const root = parse(source);
    assert.equal(root.hasError, false, source);
    assert.equal(textsOf(root, "html_comment").length, 1);
  }
});

test("slashes in markup text do not start a comment", () => {
  for (const source of ["<p>@a // x</p>", "<p>...//@(c)</p>"]) {
    const root = parse(source);
    assert.equal(root.hasError, false, source);
    assert.deepEqual(textsOf(root, "comment"), [], source);
  }
  assertImplicitExpressions([
    ["<p>@a // @b</p>", "@a", "@b"],
    ["<div>\n @a // c @b\n</div>", "@a", "@b"],
  ]);
});

test("a comment after an expression in a code body stays a comment", () => {
  for (const comment of ["// note", "// if count < 3", "// Dictionary<string, int>", "// <b>@y.Old</b>"]) {
    const root = parse(`@if (x) {\n  @Foo() ${comment}\n  <p>y</p>\n}`);
    assert.equal(root.hasError, false, comment);
    assert.deepEqual(textsOf(root, "comment"), [comment]);
    assert.deepEqual(textsOf(root, "razor_implicit_expression"), ["@Foo()"]);
  }
});

test("an implicit table section ends after an adjacent expression", () => {
  assertImplicitExpressions([
    ["<table><tbody>@Rows</table>", "@Rows"],
    ["<table><tbody>@RenderBody()</table>", "@RenderBody()"],
  ]);
});

test("an empty control body keeps its following branch", () => {
  const root = parse("@if (x) { } else { <i>c</i> }");
  assert.equal(root.hasError, false);
  assert.equal(textsOf(root, "razor_else").length, 1);
  for (const source of [
    "@foreach (var q in y) { }\n<p>z</p>",
    "@while (x) { }\n<p>z</p>",
    "@switch (x) { case 1: break; default: }",
  ]) {
    assert.equal(parse(source).hasError, false, source);
  }
});

test("script framework attributes keep dotted names, escapes and comparisons", () => {
  assertImplicitExpressions([
    ['<a x-on:click.prevent="reset()" x-on:keydown.escape.window="close()">x</a>'],
    ['<input placeholder="email@@example.org or name" class="c" />'],
    [`<b x-bind:class="{ 'a': step === @i, 'b': step > @j }" class="c">x</b>`, "@i", "@j"],
  ]);
});

test("reserved words in component attributes stay text", () => {
  for (const word of ["delegate", "new", "string", "object", "static", "await"]) {
    const root = parse(`<Foo Action="${word}" Id="x" />`);
    assert.equal(root.hasError, false, word);
    assert.equal(root.descendantsOfType("component_attribute").length, 2, word);
  }
});

test("await accepts a parenthesized operand", () => {
  assertImplicitExpressions([
    ["<p>@await (a.b())</p>", "@await (a.b())"],
    ["<p>@await (a ?? b).c()</p>", "@await (a ?? b).c()"],
    ["<p>@await(a)</p>", "@await(a)"],
    ['<Foo Bar="@await (a)" />', "@await (a)"],
    ["<p>@sizeof(int)</p>", "@sizeof(int)"],
  ]);
  assert.equal(textsOf(parse("<p>@(a).b</p>"), "razor_explicit_expression")[0], "@(a)");
});

test("section text starts with punctuation after an expression", () => {
  for (const suffix of ["!", ".", "?", " (x)", " and (x)"]) {
    const root = parse(`@section Title { Hello @Model.Name${suffix} }\n<p>x</p>`);
    assert.equal(root.hasError, false, suffix);
    assert.deepEqual(textsOf(root, "razor_implicit_expression"), ["@Model.Name"]);
    assert.deepEqual(root.namedChildren.map((node) => node.type), ["razor_section", "element"]);
  }
});

test("attribute text accepts slashes and comment markers", () => {
  assertImplicitExpressions([
    ['<a href="//x.com/@id" class="c">x</a>', "@id"],
    ['<a href="//@host">x</a>', "@host"],
    ['<div data-x="/* @b */" z="1">t</div>', "@b"],
    ["<a href='//x.com/@id' class='c'>x</a>", "@id"],
    ['<Foo Href="//x.com/@id" Id="c">x</Foo>', "@id"],
    ['<a title="@a // b" class="c">x</a>', "@a"],
    ['<a title="@a // @b" class="c">x</a>', "@a", "@b"],
    ['<Foo X="@a //c" z="1">t</Foo>', "@a"],
  ]);
  const root = parse('<script src="//cdn.@(host)/a.js" async></script>');
  assert.equal(root.hasError, false);
  assert.deepEqual(textsOf(root, "razor_explicit_expression"), ["@(host)"]);
});

test("an at sign inside a word or before a digit is text", () => {
  assertImplicitExpressions([
    ['<script src="https://x.com/swiper@11/a.js" async></script>'],
    ['<script src="https://x.com/chart.js@4"></script>'],
    ['<img src="logo@2x.png" />'],
    ['<img srcset="a.png 1x, a@2x.png 2x, a@3x.png 3x" />'],
    ["<script src='https://x.com/leaflet@1.9.4/dist/leaflet.js'></script>"],
    ['<Foo Src="https://x.com/chart@4" />'],
    ['<script src="/npm/@@scope/pkg@2/@file"></script>', "@file"],
    ['<a href="mailto:user@example.com">x</a>'],
    ["<p>chart@4</p>"],
  ]);
});

test("attribute text beside an expression keeps separators and angle brackets", () => {
  assertImplicitExpressions([
    ['<div ID="row_@item.Id" z="1">t</div>', "@item.Id"],
    ['<div ID="row_@id" z="1">t</div>', "@id"],
    ['<div t="@a<b" id="z">t</div>', "@a"],
    ['<div t="@a<" id="z">t</div>', "@a"],
    ['<div title="@a <br/> @b">t</div>', "@a", "@b"],
    ['<Foo Bar="@Get<int>(x)" />', "@Get<int>(x)"],
  ]);
  const root = parse('<div t=/a/@(a).y id="z">t</div>');
  assert.equal(root.hasError, false);
  assert.deepEqual(textsOf(root, "razor_explicit_expression"), ["@(a)"]);
});

test("an incomplete attribute keeps the following elements", () => {
  for (const source of [
    '<button @onclick="">a</button>\n<p>x</p>\n<i>@u</i>',
    "<button @onclick=''>a</button>\n<p>x</p>\n<i>@u</i>",
    '<button class="a id="b">a</button>\n<p class="k">@p.q</p>\n<i>@u</i>\n<b>z</b>',
  ]) {
    const root = parse(source);
    assert.ok(textsOf(root, "element").includes("<i>@u</i>"), `${source}\n${root}`);
    assert.ok(textsOf(root, "razor_implicit_expression").includes("@u"), source);
  }
});
