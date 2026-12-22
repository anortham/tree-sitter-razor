import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const Parser = require("tree-sitter");
const Razor = require("../../bindings/node");

function parse(source) {
  const parser = new Parser();
  parser.setLanguage(Razor);
  return parser.parse(source);
}

function findNamedNode(node, type) {
  if (node.type === type) return node;
  for (const child of node.namedChildren) {
    const match = findNamedNode(child, type);
    if (match) return match;
  }
  return undefined;
}

test("component value mixes literal text and an explicit expression", () => {
  const tree = parse('<ParameterChild Title="Set by @(panelData.Title)" />');
  const value = findNamedNode(tree.rootNode, "component_attribute_value");
  const expression = findNamedNode(value, "razor_explicit_expression");

  assert.equal(tree.rootNode.hasError, false);
  assert.equal(expression?.text, "@(panelData.Title)");
});

test("arrow expression clause returns a Razor template", () => {
  const tree = parse(
    "@code { private RenderFragment Fragment() => @<text>Hello</text>; }",
  );
  const clause = findNamedNode(tree.rootNode, "arrow_expression_clause");
  const template = findNamedNode(clause, "razor_template");

  assert.equal(tree.rootNode.hasError, false);
  assert.equal(template?.text, "@<text>Hello</text>");
});

test("attribute suffixes preserve the full implicit C# expression", () => {
  for (const expression of [
    '@date.AddDays(-5).ToString("yyyy-MM-dd")',
    '@context.FieldCssClass(() => UserName)',
    '@Html.IdFor(m => m.Employee.Name)',
    '@items[index].Name',
    '@model?.Title',
  ]) {
    const tree = parse(`<a title="prefix ${expression} suffix"></a>`);
    assert.equal(tree.rootNode.hasError, false, expression);
    assert.equal(findNamedNode(tree.rootNode, "razor_implicit_expression")?.text, expression);
  }
});

test("generic inheritance keeps nested type checks inside the conditional", () => {
  const tree = parse(`@inherits Base<TItem>
@if (visible) {
    var label = item is Column<TItem> ? "col" : item is Row<TItem> ? "row" : "other";
    <span>@label</span>
}`);
  assert.equal(tree.rootNode.hasError, false);
  assert.equal(findNamedNode(tree.rootNode, "generic_name")?.text, "Base<TItem>");
  const conditional = findNamedNode(tree.rootNode, "conditional_expression");
  assert.equal(conditional?.childForFieldName("alternative")?.type, "conditional_expression");
});

test("markup immediately after an implicit expression stays a child element", () => {
  const tree = parse('<button>@Label<span class="icon"></span></button>');
  assert.equal(tree.rootNode.hasError, false);
  const button = tree.rootNode.firstNamedChild;
  assert.equal(button.namedChild(0).text, "@Label");
  assert.equal(button.namedChild(1).type, "element");
});

test("literal email attributes and multiline styles preserve later bindings", () => {
  const tree = parse(`<Avatar Email="info@example.org" />
<div style="width: 50%;
            height: @(height)px;"></div>`);
  assert.equal(tree.rootNode.hasError, false);
  assert.equal(findNamedNode(tree.rootNode, "razor_implicit_expression"), undefined);
  assert.equal(findNamedNode(tree.rootNode, "razor_explicit_expression")?.text, "@(height)");
});

test("generic base names retain nested qualifiers and type arguments", () => {
  for (const name of ["Base<T>.Nested", "Components.Base<T>", "Base<string, List<int>>"]) {
    const tree = parse(`@inherits ${name}\n`);
    assert.equal(tree.rootNode.hasError, false, name);
    assert.equal(tree.rootNode.firstNamedChild.childForFieldName("name")?.text, name);
  }
});

test("URL segments after an implicit call remain literal text", () => {
  const tree = parse('<button hx-get="/workspaces/@Esc(Id)/tests/start">Start</button>');
  assert.equal(tree.rootNode.hasError, false);
  assert.equal(findNamedNode(tree.rootNode, "razor_implicit_expression")?.text, "@Esc(Id)");
});

test("implicit expressions stop before sentence punctuation and query strings", () => {
  for (const [source, expected] of [
    ["@Model.id.\n", "@Model.id"],
    ["<p>@ViewBag.Message. (Region @ViewBag.Region)</p>", "@ViewBag.Message"],
    ['<a href="/people/@FirstName?l=1&l=2">Profile</a>', "@FirstName"],
    ['<a href="/people/@person?.Name">Profile</a>', "@person?.Name"],
  ]) {
    const tree = parse(source);
    assert.equal(tree.rootNode.hasError, false, source);
    assert.equal(findNamedNode(tree.rootNode, "razor_implicit_expression")?.text, expected);
  }
});

test("component names preserve non-ASCII characters when matching tags", () => {
  assert.equal(parse("<MûltibyteÇharacterCompoñent />").rootNode.hasError, false);
  assert.equal(parse("<項目>@name</項目>").rootNode.hasError, false);
  assert.equal(parse("<AĀ></AȀ>").rootNode.hasError, true);
});

test("nested model declarations retain members inside preprocessor regions", () => {
  const tree = parse(`@code {
    class Model {
        #region Events
        public event Action Changed;
        #endregion
    }
}`);
  assert.equal(tree.rootNode.hasError, false);
  assert.equal(findNamedNode(tree.rootNode, "event_field_declaration")?.text, "public event Action Changed;");
});

test("a block closing brace inside markup does not close the Razor block", () => {
  assert.equal(parse("@{\n    <span>\n}\n</span>").rootNode.hasError, true);
});

test("code is a variable in markup and a directive before a block", () => {
  const tree = parse(`@foreach (var code in Model.Codes) { <text>@code</text> }
@code { int count; }`);
  assert.equal(tree.rootNode.hasError, false);
  assert.equal(findNamedNode(tree.rootNode, "razor_implicit_expression")?.text, "@code");
  assert.equal(findNamedNode(tree.rootNode, "razor_block")?.text, "@code { int count; }");
});

test("table sections may end at the parent table closing tag", () => {
  const tree = parse("<table><tbody><tr><td>@value</td></tr>\n</table><p>Done</p>");
  assert.equal(tree.rootNode.hasError, false);
  assert.equal(tree.rootNode.namedChild(1)?.text, "<p>Done</p>");
  assert.equal(parse("<table><tbody /></table>").rootNode.hasError, false);
  assert.equal(parse("<table><tbody><div></table>").rootNode.hasError, true);
  assert.equal(parse("<div><tbody></div>").rootNode.hasError, true);
});

test("literal HTML attributes retain neighbouring Razor bindings", () => {
  for (const value of [
    "https://cdn.example.org/lib@5.3.3/dist/lib.js",
    "&lt;the title>",
    "(IEnumerable<SelectListItem>)ViewBag.Items",
    "<html><body><p id='inner'>Text</p></body></html>",
  ]) {
    const tree = parse(`<iframe srcdoc="${value}" title="@Title"></iframe>`);
    assert.equal(tree.rootNode.hasError, false, value);
    assert.equal(findNamedNode(tree.rootNode, "razor_implicit_expression")?.text, "@Title");
  }
});

test("unquoted attribute suffixes preserve adjacent directive attributes", () => {
  const tree = parse('<button id=increment-@IdSuffix @onclick="Increment">Go</button>');
  assert.equal(tree.rootNode.hasError, false);
  assert.equal(findNamedNode(tree.rootNode, "razor_implicit_expression")?.text, "@IdSuffix");
  assert.equal(findNamedNode(tree.rootNode, "razor_attribute_name")?.text, "@onclick");
});

test("form names are literal unless explicitly bound", () => {
  const tree = parse('<form @formname="disable-2fa" @onsubmit="Submit"></form>');
  assert.equal(tree.rootNode.hasError, false);
  assert.equal(findNamedNode(tree.rootNode, "razor_attribute_text")?.text, "disable-2fa");
  const dynamic = parse('<form @formname="@Model.Name" />');
  assert.equal(dynamic.rootNode.hasError, false);
  assert.equal(findNamedNode(dynamic.rootNode, "razor_implicit_expression")?.text, "@Model.Name");
});

test("section prose preserves its embedded model reference", () => {
  const tree = parse("@section Details { Value is @Model.MyValue\n}");
  assert.equal(tree.rootNode.hasError, false);
  const section = findNamedNode(tree.rootNode, "razor_section");
  assert.ok(section);
  assert.equal(findNamedNode(section, "razor_implicit_expression")?.text, "@Model.MyValue");
});

test("preprocessor guarded initializers retain the invocation", () => {
  const tree = parse("@{ string value =\n#if A || B\n Helper.Get();\n#endif\n}\n@value");
  assert.equal(tree.rootNode.hasError, false);
  assert.equal(findNamedNode(tree.rootNode, "invocation_expression")?.text, "Helper.Get()");
});

test("custom event names accept Razor event modifiers", () => {
  const tree = parse(`<div
    @onkeydown.testvariant="@HandleCustomKeyDown"
    @onkeydown.testvariant:preventDefault="@PreventDefault"
    @onkeydown.testvariant:stopPropagation="@StopPropagation"
  />`);
  assert.equal(tree.rootNode.hasError, false);
  assert.equal(findNamedNode(tree.rootNode, "razor_attribute_name")?.text, "@onkeydown.testvariant");
});

test("underscored HTML attributes retain their Razor expressions", () => {
  const tree = parse(`<p __internal_preventDefault_onclick="@ancestorPreventDefault">
    <a __internal_preventDefault_onclick="@targetPreventDefault">Go</a>
  </p>`);
  assert.equal(tree.rootNode.hasError, false);
  assert.equal(findNamedNode(tree.rootNode, "razor_implicit_expression")?.text, "@ancestorPreventDefault");
});

test("Razor control flow is accepted inside quoted attributes", () => {
  const tree = parse(`<input checked=" @if (trueVar) { <text>True</text> } else { await DoSomething(); <text>False</text> } " />`);
  assert.equal(tree.rootNode.hasError, false);
  assert.equal(findNamedNode(tree.rootNode, "razor_if")?.text.startsWith("@if"), true);
});

test("dynamic type parameters keep adjacent components separate", () => {
  const tree = parse(`<Grid TItem="@rowType" />
<Grid TItem="@(typeof(OrderRow))" />
<Grid TItem="ResolveType()" />`);
  assert.equal(tree.rootNode.hasError, false);
  assert.deepEqual(tree.rootNode.namedChildren.map(child => child.type), ["element", "element", "element"]);
});

test("a predefined bound type stops before the next component parameter", () => {
  const tree = parse('<Grid TValue="@object" Value="@item" />');
  assert.equal(tree.rootNode.hasError, false);
  const grid = tree.rootNode.firstNamedChild;
  assert.equal(grid.namedChild(0).text, 'TValue="@object"');
  assert.equal(grid.namedChild(1).text, 'Value="@item"');
});

test("a nested C# switch can render elements in each section", () => {
  const tree = parse(`@if (visible) {
    switch (level) {
      case 2: <h2>@item.Title</h2> break;
      default: <h3>@item.Title</h3> break;
    }
  }`);
  assert.equal(tree.rootNode.hasError, false);
  const body = findNamedNode(tree.rootNode, "switch_body");
  assert.deepEqual(body.namedChildren.map(arm => findNamedNode(arm, "element").text),
    ["<h2>@item.Title</h2>", "<h3>@item.Title</h3>"]);
});

test("a fragment lambda keeps Razor directives inside switch sections", () => {
  const tree = parse(`@code {
    RenderFragment Panel => builder => {
      switch (state) {
        case State.Loading: <Spinner /> break;
        default: @if (show) { <p>@message</p> } break;
      }
    };
    void Refresh() { }
  }`);
  assert.equal(tree.rootNode.hasError, false);
  const body = findNamedNode(tree.rootNode, "switch_body");
  assert.equal(findNamedNode(body.lastNamedChild, "razor_if").text, "@if (show) { <p>@message</p> }");
  assert.equal(findNamedNode(tree.rootNode, "method_declaration").text, "void Refresh() { }");
});

test("a property pattern colon stays inside a Razor switch label", () => {
  const tree = parse(`@switch (item) {
    case { Value: { } value } selection:
      <Widget Item="value" />
      break;
    default: <Empty /> break;
  }`);
  assert.equal(tree.rootNode.hasError, false);
  assert.equal(findNamedNode(tree.rootNode, "razor_case_condition").text.trim(), "{ Value: { } value } selection");
  assert.equal(findNamedNode(tree.rootNode, "element").text, '<Widget Item="value" />');
});

test("either arm of a conditional can be a Razor template", () => {
  for (const [condition, field] of [
    ["ok ? @<p>@text</p> : null", "consequence"],
    ["text is null ? null : @<p>@text</p>", "alternative"],
  ]) {
    const tree = parse(`@code { RenderFragment? Message() => ${condition}; }`);
    assert.equal(tree.rootNode.hasError, false, condition);
    const arm = findNamedNode(tree.rootNode, "conditional_expression").childForFieldName(field);
    assert.equal(arm.type, "razor_template");
    assert.equal(arm.text, "@<p>@text</p>");
  }
});

test("question punctuation ends implicit expressions and preserves conditional access", () => {
  for (const [input, expected] of [
    ["@Title?", "@Title"],
    ["@Title? Yes", "@Title"],
    ["@item?.Title", "@item?.Title"],
    ["@items?[0]", "@items?[0]"],
    ["@(ok ? a : b)", undefined],
  ]) {
    const tree = parse(`<span>Delete ${input}</span>`);
    assert.equal(tree.rootNode.hasError, false, input);
    assert.equal(findNamedNode(tree.rootNode, "razor_implicit_expression")?.text, expected);
  }
});

test("section is a loop variable in expressions and a directive before a section name", () => {
  const tree = parse(`@foreach (var section in sections) {
    <h2>@section.Title</h2>
  }
  @section Scripts { <script src="test.js"></script> }`);
  assert.equal(tree.rootNode.hasError, false);
  const expression = findNamedNode(tree.rootNode, "razor_implicit_expression");
  assert.equal(expression?.text, "@section.Title");
  assert.equal(findNamedNode(expression, "member_access_expression")?.text, "section.Title");
  assert.equal(findNamedNode(tree.rootNode, "razor_section")?.firstNamedChild.text, "Scripts");
});
