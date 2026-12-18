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
